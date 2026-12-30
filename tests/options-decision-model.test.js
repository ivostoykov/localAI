import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const source = read('src/options.js');
const backgroundSource = read('src/background.js');
const versionCode = backgroundSource.match(/function isOllamaVersionSupported\([\s\S]*?\n}\n/)[0];
const filterCode = backgroundSource.match(/function filterDecisionModels\([\s\S]*?\n}\n/)[0];
const backgroundApi = new Function(`${versionCode}\n${filterCode}\nreturn { isOllamaVersionSupported, filterDecisionModels };`)();

function loadOptions(backgroundResponder) {
    const dom = new JSDOM(read('src/options.html'), { runScripts: 'outside-only' });
    const { window } = dom;
    const sendMessage = vi.fn(backgroundResponder || (async () => ({ status: 'unreachable' })));
    window.chrome = {
        runtime: {
            getManifest: () => ({ name: 'Local AI helper', version: '1.29.85' }),
            sendMessage
        },
        storage: { ...fakeBrowser.storage, onChanged: { addListener: vi.fn() } }
    };
    window.Object.defineProperty(window.navigator, 'locks', { value: { request: async (_name, task) => task() } });
    window.eval(`${read('src/jslib/constants.js')}
${read('src/jslib/skill-library.js')}
${read('src/options-skills.js')}
${source}\n;window.__api = { buildFullExport, writeFullImport, loadSettings, getOptions, getDecisionModelDefaults, saveSettings, attachDataListListeners };`);
    return { window, document: window.document, api: window.__api, sendMessage };
}

describe('decision-model options', () => {
    beforeEach(async () => {
        await fakeBrowser.storage.sync.clear();
    });

    it.each([
        ['0.40.5', false],
        ['0.40.6', true],
        ['0.41.0', true],
        ['1.0.0', true]
    ])('accepts Ollama %s: %s', (version, expected) => {
        expect(backgroundApi.isOllamaVersionSupported(version)).toBe(expected);
    });

    it('filters models to the decision capability', () => {
        expect(backgroundApi.filterDecisionModels([
            { name: 'chat', capabilities: ['completion'] },
            { name: 'clef:27b', resolvedModelName: 'clef:27b-cloud', capabilities: ['decision', 'vision'] },
            { name: 'duplicate', resolvedModelName: 'clef:27b-cloud', capabilities: ['DECISION'] }
        ]).map(model => model.name)).toEqual(['clef:27b-cloud']);
    });

    it('uses and persists the contracted defaults', async () => {
        const { document, api } = loadOptions();
        expect(await api.getOptions()).toMatchObject({
            closeOnClickOut: false,
            decisionModelEnabled: false,
            decisionModelUrl: '',
            decisionModel: 'clef:27b-cloud'
        });

        document.getElementById('decisionModelEnabled').checked = true;
        document.getElementById('decisionModelUrl').value = 'http://localhost:11434/v1/systemone';
        document.getElementById('decisionModel').value = 'clef:27b-cloud';
        const form = document.getElementById('laiOptionsForm');
        await api.saveSettings({ preventDefault() {}, target: form });

        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions).toMatchObject({
            decisionModelEnabled: true,
            decisionModelUrl: 'http://localhost:11434/v1/systemone',
            decisionModel: 'clef:27b-cloud'
        });
    });

    it('ignores obsolete close options when loading saved settings', async () => {
        await fakeBrowser.storage.sync.set({ laiOptions: {
            closeOnCopy: true, closeOnSendTo: false, closeOnClickOut: true, loadHistoryOnStart: true
        } });
        const { window, document, api } = loadOptions();
        const error = vi.spyOn(window.console, 'error');

        await api.loadSettings();

        expect(error).not.toHaveBeenCalled();
        expect(document.querySelector('#closeOnCopy, #closeOnSendTo')).toBeNull();
        expect(document.getElementById('closeOnClickOut').checked).toBe(false);
        expect(document.getElementById('loadHistoryOnStart').checked).toBe(true);
    });

    it('preserves legacy link permission until the web access checkbox is changed and saved', async () => {
        await fakeBrowser.storage.sync.set({ laiOptions: { allowNavigation: true } });
        const { window, document, api } = loadOptions();
        const form = document.getElementById('laiOptionsForm');
        const webAccess = document.getElementById('allowNavigation');
        const save = () => api.saveSettings({ preventDefault() {}, target: form });
        const permission = async () => (await fakeBrowser.storage.sync.get('laiOptions')).laiOptions;

        await save();
        expect(await permission()).toMatchObject({ allowNavigation: true, webAccessIncludesSearch: false });

        webAccess.checked = true;
        webAccess.dispatchEvent(new window.Event('change'));
        await save();
        expect(await permission()).toMatchObject({ allowNavigation: true, webAccessIncludesSearch: true });

        webAccess.checked = false;
        webAccess.dispatchEvent(new window.Event('change'));
        await save();
        expect(await permission()).toMatchObject({ allowNavigation: false, webAccessIncludesSearch: false });
    });

    it('attaches decision-model button handlers before availability is known', async () => {
        const { document, api, sendMessage } = loadOptions();
        const reload = document.querySelector('#decisionModelButtons [data-action="reload"]');
        reload.classList.add('disabled');
        await api.attachDataListListeners();
        reload.classList.remove('disabled');
        reload.click();
        await Promise.resolve();
        expect(sendMessage).toHaveBeenCalledWith({ action: 'getModels', forceRefresh: true, endpoint: '' });
    });

    function selectEndpoint(document, value) {
        document.getElementById('aiUrl').value = value;
    }

    const waitForInitialised = sendMessage => vi.waitFor(() => {
        expect(sendMessage.mock.calls.some(([msg]) => msg?.action === 'getDecisionModels')).toBe(true);
    });

    it('reloads models from the selected endpoint without saving it', async () => {
        const unsaved = 'http://unsaved:11434/api/chat';
        const { document, api, sendMessage } = loadOptions(async () => ({ status: 'error', code: 'missing-endpoint', message: 'No API endpoint found!' }));
        await waitForInitialised(sendMessage);
        selectEndpoint(document, unsaved);
        const reload = document.querySelector('#decisionModelButtons [data-action="reload"]');
        reload.classList.add('disabled');
        await api.attachDataListListeners();
        reload.classList.remove('disabled');
        reload.click();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(sendMessage).toHaveBeenCalledWith({ action: 'getModels', forceRefresh: true, endpoint: unsaved });
        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions?.aiUrl).toBeUndefined();
    });

    it('shows the background error message when the selected endpoint is rejected', async () => {
        const message = 'Invalid API endpoint - http://bad:11434/chat! It must include /api/.';
        const { document, api, sendMessage } = loadOptions(async () => ({ status: 'error', code: 'invalid-endpoint', message }));
        await waitForInitialised(sendMessage);
        selectEndpoint(document, 'http://bad:11434/chat');
        const reload = document.querySelector('#decisionModelButtons [data-action="reload"]');
        reload.classList.add('disabled');
        await api.attachDataListListeners();
        reload.classList.remove('disabled');
        reload.click();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(document.getElementById('message').textContent).toBe(`Failed to load models - ${message}`);
    });

    it('checks decision-model availability against the unsaved form values', async () => {
        const unsaved = 'http://unsaved:11434/api/chat';
        const decisionUrl = 'http://unsaved:11434/v1/systemone';
        const { document, api, sendMessage } = loadOptions(async msg => msg.action === 'getModels'
            ? { status: 'success', models: [{ name: 'clef:27b' }], groups: { local: [{ name: 'clef:27b' }], cloud: [] } }
            : { status: 'unreachable' });
        await waitForInitialised(sendMessage);
        selectEndpoint(document, unsaved);
        document.getElementById('decisionModelUrl').value = decisionUrl;
        const reload = document.querySelector('#decisionModelButtons [data-action="reload"]');
        reload.classList.add('disabled');
        await api.attachDataListListeners();
        reload.classList.remove('disabled');
        reload.click();
        await vi.waitFor(() => {
            expect(sendMessage.mock.calls.some(([msg]) => msg?.action === 'getDecisionModels' && msg?.forceRefresh === true)).toBe(true);
        });

        expect(sendMessage).toHaveBeenCalledWith({ action: 'getDecisionModels', forceRefresh: true, endpoint: unsaved, decisionModelUrl: decisionUrl });
        expect(document.getElementById('decisionModelStatus').textContent).toBe('Ollama is unreachable.');
    });
});

describe('pin sidebar option', () => {
    beforeEach(async () => {
        await fakeBrowser.storage.sync.clear();
    });

    it.each([
        [true, false],
        [false, true]
    ])('loads stored closeOnClickOut=%s as checkbox ticked=%s', async (stored, ticked) => {
        await fakeBrowser.storage.sync.set({ laiOptions: { closeOnClickOut: stored } });
        const { document, api } = loadOptions();

        await api.loadSettings();

        const pin = document.getElementById('closeOnClickOut');
        expect(pin.hasAttribute('data-inverted')).toBe(true);
        expect(pin.checked).toBe(ticked);
    });

    it('shows an unset pin checkbox ticked and saves closeOnClickOut false', async () => {
        const { document, api } = loadOptions();

        await api.loadSettings();
        const pin = document.getElementById('closeOnClickOut');
        expect(pin.checked).toBe(true);

        await api.saveSettings({ preventDefault() {}, target: document.getElementById('laiOptionsForm') });

        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions.closeOnClickOut).toBe(false);
    });

    it.each([
        [true, false],
        [false, true]
    ])('saves checkbox ticked=%s as closeOnClickOut=%s', async (ticked, stored) => {
        const { document, api } = loadOptions();
        const pin = document.getElementById('closeOnClickOut');
        pin.checked = ticked;

        await api.saveSettings({ preventDefault() {}, target: document.getElementById('laiOptionsForm') });

        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions.closeOnClickOut).toBe(stored);
    });
});

describe('model settings', () => {
    beforeEach(async () => { await fakeBrowser.storage.sync.clear(); });

    it.each([
        [{ tempInput: 0.5, tempRange: 0.5 }, { temperature: 0.5 }],
        [{ tempInput: 0 }, { temperature: 0 }],
        [{}, {}],
        [{ tempInput: 1, modelOptions: {} }, {}]
    ])('loads older settings %j through Import All', async (laiOptions, expected) => {
        const { api } = loadOptions();
        await api.writeFullImport({ laiOptions }, ['laiOptions']);
        const settings = await api.getOptions();
        expect(settings.modelOptions).toEqual(expected);
        expect(settings).not.toHaveProperty('tempInput');
        expect(settings).not.toHaveProperty('tempRange');
    });

    it('saves only nested fields, including zero, and round trips Export All', async () => {
        const { api, document, window } = loadOptions();
        await fakeBrowser.storage.sync.set({ laiOptions: { modelOptions: { future: 1, temperature: 0.7 } } });
        await api.loadSettings();
        const field = id => document.getElementById(id);
        expect(field('tempInput').value).toBe('0.7');
        field('tempRange').value = '0';
        field('tempRange').dispatchEvent(new window.Event('input'));
        expect(field('tempInput').value).toBe('0');
        field('tempInput').value = '';
        field('tempInput').dispatchEvent(new window.Event('input'));
        expect(field('tempOutput').textContent).toBe('Automatic');
        field('seed').value = '0';
        field('stop').value = 'END';
        field('num_ctx').value = '8192';
        await api.saveSettings({ preventDefault() {}, target: field('laiOptionsForm') });
        const stored = await fakeBrowser.storage.sync.get('laiOptions');
        expect(stored.laiOptions.modelOptions).toEqual({ future: 1, seed: 0, stop: ['END'], num_ctx: 8192 });
        for (const key of ['tempInput', 'tempRange', 'seed', 'stop', 'num_ctx']) expect(stored.laiOptions).not.toHaveProperty(key);
        const exported = api.buildFullExport(stored);
        await fakeBrowser.storage.sync.clear();
        await api.writeFullImport(exported.data, ['laiOptions']);
        await api.loadSettings();
        expect(field('tempInput').value).toBe('');
        expect(field('stop').value).toBe('END');
        expect((await api.getOptions()).modelOptions).toEqual(stored.laiOptions.modelOptions);
    });

    it('updates open settings and reveals invalid advanced fields', async () => {
        const { window, api, document } = loadOptions();
        await api.loadSettings();
        const listener = window.chrome.storage.onChanged.addListener.mock.calls[0][0];
        listener({ laiOptions: { newValue: { modelOptions: { temperature: 0, top_p: 0.4 } } } }, 'sync');
        expect(document.getElementById('tempInput').value).toBe('0');
        const input = document.getElementById('top_p');
        expect(input.value).toBe('0.4');
        await api.saveSettings({ preventDefault() {}, target: document.getElementById('laiOptionsForm') });
        expect((await api.getOptions()).modelOptions).toEqual({ temperature: 0, top_p: 0.4 });
        expect(input.closest('details').open).toBe(false);
        input.value = '2';
        await api.saveSettings({ preventDefault() {}, target: document.getElementById('laiOptionsForm') });
        expect(input.closest('details').open).toBe(true);
        expect(document.activeElement).toBe(input);
    });
});
