import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const OPTIONS_SOURCE = [read('src/jslib/model-catalogue.js'), read('src/options-check.js'), read('src/options.js')].join('\n');
const EXPORTED_API = ['loadSettings', 'saveSettings', 'attachDataListListeners', 'getOptions', 'importAllFromFile', 'buildFullExport'];

async function loadPage(url = 'https://example.org/options.html') {
    const dom = new JSDOM(read('src/options.html'), { runScripts: 'outside-only', url });
    const { window } = dom;
    const sendMessage = vi.fn(async message => message?.action === 'getDecisionModels'
        ? { status: 'success', models: [], groups: { local: [], cloud: [] } }
        : { status: 'unreachable' });
    window.chrome = {
        permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => false) },
        runtime: { getManifest: () => ({ name: 'Local AI helper', version: '1.35.17' }), sendMessage },
        storage: { ...fakeBrowser.storage, onChanged: { addListener: vi.fn() } }
    };
    window.confirm = vi.fn(() => true);
    window.URL.createObjectURL = vi.fn(() => 'blob:local-ai-test');
    window.URL.revokeObjectURL = vi.fn();
    window.Object.defineProperty(window.navigator, 'locks', { value: { request: async (_name, task) => task() } });
    window.Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    window.fetch = vi.fn(async () => ({ ok: true, status: 200 }));
    window.cloudKey = {
        isDirect: value => URL.canParse(value) && new URL(value).origin === 'https://ollama.com',
        has: vi.fn(async () => false),
        save: vi.fn(),
        remove: vi.fn(),
        check: vi.fn(async () => 'ok'),
        request: (...args) => window.fetch(...args)
    };
    window.eval(`${read('src/jslib/constants.js')}
${read('src/jslib/skill-library.js')}
${read('src/jslib/user-scripts.js')}
${read('src/options-skills.js')}
${OPTIONS_SOURCE}\n;window.__api = { ${EXPORTED_API.join(', ')} };`);
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 0));
    return { window, document: window.document, api: window.__api };
}

const makeFile = (window, content, name = 'localAI_full_export_20261229.json') =>
    new window.File([JSON.stringify(content)], name, { type: 'application/json' });

const fullEnvelope = laiOptions => ({
    app: 'localAI',
    type: 'full-export',
    formatVersion: 1,
    extensionVersion: '1.35.17',
    exportedAt: '2026-12-29T09:00:00.000Z',
    data: { laiOptions }
});

const noticeLines = document => document.getElementById('savedUrlNotice').textContent.split('\n').filter(Boolean);

describe('Options endpoint fields', () => {
    beforeEach(async () => {
        await fakeBrowser.storage.sync.clear();
        await fakeBrowser.storage.local.clear();
    });

    it('keeps the active address and lists the other saved addresses in the notice', async () => {
        const stored = {
            aiUrl: 'http://a.example:11434/api/chat',
            embedUrl: 'http://e.example:11434/api/embed',
            urlList: [
                'http://a.example:11434/api/chat',
                'http://b.example:11434/api/chat',
                'http://b.example:11434/api/chat',
                '',
                '   ',
                'http://c.example:11434/api/chat'
            ],
            embedUrlList: [
                'http://e.example:11434/api/embed',
                'http://f.example:11434/api/embed',
                'http://b.example:11434/api/chat',
                ''
            ]
        };
        await fakeBrowser.storage.sync.set({ laiOptions: stored });
        const { document, api } = await loadPage();
        const setSpy = vi.spyOn(fakeBrowser.storage.sync, 'set');
        setSpy.mockClear();

        await api.loadSettings();

        expect(document.getElementById('aiUrl').tagName).toBe('INPUT');
        expect(document.getElementById('aiUrl').type).toBe('url');
        expect(document.getElementById('aiUrl').value).toBe(stored.aiUrl);
        expect(document.getElementById('embedUrl').tagName).toBe('INPUT');
        expect(document.getElementById('embedUrl').type).toBe('url');
        expect(document.getElementById('embedUrl').value).toBe(stored.embedUrl);
        const notice = document.getElementById('savedUrlNotice');
        expect(notice.hidden).toBe(false);
        expect(notice.children).toHaveLength(0);
        expect(notice.form).toBeUndefined();
        expect(notice.getAttribute('role')).toBeNull();
        expect(noticeLines(document)).toEqual([
            'These saved addresses will be removed when you next save. Copy any you want to keep.',
            'Endpoint and Embedding endpoint: http://b.example:11434/api/chat',
            'Endpoint: http://c.example:11434/api/chat',
            'Embedding endpoint: http://f.example:11434/api/embed'
        ]);
        expect(notice.textContent).not.toContain(stored.aiUrl);
        expect(notice.textContent).not.toContain(stored.embedUrl);
        expect(setSpy).not.toHaveBeenCalled();
        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions).toEqual(stored);
    });

    it('drops both lists and hides the notice on Save, but keeps the notice when saving fails', async () => {
        await fakeBrowser.storage.sync.set({ laiOptions: {
            aiUrl: 'http://old.example:11434/api/chat',
            embedUrl: 'http://embed.example:11434/api/embed',
            urlList: ['http://old.example:11434/api/chat', 'http://saved.example:11434/api/chat'],
            embedUrlList: ['http://embed-saved.example:11434/api/embed']
        } });
        const { document, api } = await loadPage();
        await api.loadSettings();
        const notice = document.getElementById('savedUrlNotice');
        const noticeText = notice.textContent;
        expect(notice.hidden).toBe(false);
        const form = document.getElementById('laiOptionsForm');

        const set = fakeBrowser.storage.sync.set;
        fakeBrowser.storage.sync.set = vi.fn().mockRejectedValueOnce(new Error('quota exceeded'));
        await api.saveSettings({ preventDefault() {}, target: form });
        expect(notice.hidden).toBe(false);
        expect(notice.textContent).toBe(noticeText);
        expect(document.querySelector('.message-box').textContent).toContain('Failed to save data');
        fakeBrowser.storage.sync.set = set;

        document.getElementById('aiUrl').value = 'http://new.example:11434/api/chat';
        document.getElementById('embedUrl').value = 'http://new-embed.example:11434/api/embed';
        await api.saveSettings({ preventDefault() {}, target: form });

        const { laiOptions } = await fakeBrowser.storage.sync.get('laiOptions');
        expect(laiOptions.aiUrl).toBe('http://new.example:11434/api/chat');
        expect(laiOptions.embedUrl).toBe('http://new-embed.example:11434/api/embed');
        expect(Object.hasOwn(laiOptions, 'urlList')).toBe(false);
        expect(Object.hasOwn(laiOptions, 'embedUrlList')).toBe(false);
        expect(notice.hidden).toBe(true);
        expect(notice.textContent).toBe('');
    });

    it('shows the default aiUrl only when the key is missing and keeps a stored empty value', async () => {
        const first = await loadPage();
        await first.api.loadSettings();
        expect(first.document.getElementById('aiUrl').value).toBe('http://localhost:11434/api/chat');
        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({});
        expect(first.document.getElementById('savedUrlNotice').hidden).toBe(true);

        await fakeBrowser.storage.sync.set({ laiOptions: { aiUrl: '' } });
        await first.api.loadSettings();
        expect(first.document.getElementById('aiUrl').value).toBe('');
        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions.aiUrl).toBe('');
    });

    it('shows old lists after an import and clears the notice on a later import without them', async () => {
        const { window, document, api } = await loadPage();
        await api.loadSettings();
        expect(document.getElementById('savedUrlNotice').hidden).toBe(true);

        const withLists = fullEnvelope({
            aiUrl: 'http://imported-active.example:11434/api/chat',
            aiModel: 'llama3.2',
            urlList: ['http://imported-active.example:11434/api/chat', 'http://imported-other.example:11434/api/chat'],
            embedUrlList: ['http://imported-embed.example:11434/api/embed']
        });
        await api.importAllFromFile(makeFile(window, withLists));
        expect(document.getElementById('aiUrl').value).toBe('http://imported-active.example:11434/api/chat');
        expect(document.getElementById('savedUrlNotice').hidden).toBe(false);
        expect(document.getElementById('savedUrlNotice').textContent).toContain('Endpoint: http://imported-other.example:11434/api/chat');
        expect(document.getElementById('savedUrlNotice').textContent).toContain('Embedding endpoint: http://imported-embed.example:11434/api/embed');

        const withoutLists = fullEnvelope({
            aiUrl: 'http://later.example:11434/api/chat',
            aiModel: 'llama3.2'
        });
        await api.importAllFromFile(makeFile(window, withoutLists));
        expect(document.getElementById('savedUrlNotice').hidden).toBe(true);
        expect(document.getElementById('savedUrlNotice').textContent).toBe('');
        const { laiOptions } = await fakeBrowser.storage.sync.get('laiOptions');
        expect(Object.hasOwn(laiOptions, 'urlList')).toBe(false);
        expect(Object.hasOwn(laiOptions, 'embedUrlList')).toBe(false);
    });

    it('opens the general section and names every invalid URL field without saving', async () => {
        const { window, document, api } = await loadPage();
        await api.loadSettings();
        const form = document.getElementById('laiOptionsForm');
        document.getElementById('general').classList.add('invisible');
        document.getElementById('prompts').classList.remove('invisible');
        document.getElementById('aiUrl').value = '192.168.1.20:11434/api/chat';
        document.getElementById('embedUrl').value = '192.168.1.20:11434/api/embed';
        const setSpy = vi.spyOn(fakeBrowser.storage.sync, 'set');
        setSpy.mockClear();

        await api.saveSettings({ preventDefault() {}, target: form });

        expect(document.getElementById('general').classList.contains('invisible')).toBe(false);
        expect(document.getElementById('prompts').classList.contains('invisible')).toBe(true);
        expect(document.activeElement).toBe(document.getElementById('aiUrl'));
        expect(document.querySelector('.message-box').textContent)
            .toBe('Endpoint and Embedding Endpoint need addresses starting with http:// or https://.');
        expect(setSpy).not.toHaveBeenCalled();
        setSpy.mockRestore();
    });

    it.each([
        ['aiUrl', 'Endpoint'],
        ['embedUrl', 'Embedding Endpoint'],
        ['decisionModelUrl', 'Decision model endpoint'],
        ['tika', 'Document Converter']
    ])('names an invalid %s from another section', async (id, label) => {
        const { document, api } = await loadPage();
        await api.loadSettings();
        const form = document.getElementById('laiOptionsForm');
        document.getElementById('general').classList.add('invisible');
        document.getElementById('mcpServers').classList.remove('invisible');
        document.getElementById(id).value = '192.168.1.20:11434/api/chat';
        const setSpy = vi.spyOn(fakeBrowser.storage.sync, 'set');
        setSpy.mockClear();

        await api.saveSettings({ preventDefault() {}, target: form });

        expect(document.getElementById('general').classList.contains('invisible')).toBe(false);
        expect(document.getElementById('mcpServers').classList.contains('invisible')).toBe(true);
        expect(document.activeElement).toBe(document.getElementById(id));
        expect(document.querySelector('.message-box').textContent)
            .toBe(`${label} needs an address starting with http:// or https://.`);
        expect(setSpy).not.toHaveBeenCalled();
        setSpy.mockRestore();
    });

    it('reports invalid URL fields from Save and Ctrl+S without changing the other forms', async () => {
        const { window, document, api } = await loadPage();
        for (const id of ['optionsSkillForm', 'optionsScriptsForm', 'optionsMcpForm']) {
            expect(document.getElementById(id).hasAttribute('novalidate'), id).toBe(false);
        }
        await api.loadSettings();
        const form = document.getElementById('laiOptionsForm');
        expect(form.hasAttribute('novalidate')).toBe(true);
        const setSpy = vi.spyOn(fakeBrowser.storage.sync, 'set');
        setSpy.mockClear();
        document.getElementById('aiUrl').value = '192.168.1.20:11434/api/chat';
        document.getElementById('prompts').classList.remove('invisible');
        document.getElementById('general').classList.add('invisible');

        document.getElementById('btnSaveForm').click();
        await vi.waitFor(() => expect(document.querySelector('.message-box').textContent)
            .toBe('Endpoint needs an address starting with http:// or https://.'));
        expect(document.getElementById('general').classList.contains('invisible')).toBe(false);
        expect(document.activeElement).toBe(document.getElementById('aiUrl'));

        document.querySelector('.message-box').textContent = '';
        document.getElementById('aiUrl').value = 'http://localhost:11434/api/chat';
        document.getElementById('prompts').classList.remove('invisible');
        document.getElementById('general').classList.add('invisible');
        document.getElementById('tika').value = '192.168.1.20:6335';
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
        await vi.waitFor(() => expect(document.querySelector('.message-box').textContent)
            .toContain('Document Converter needs an address starting with http:// or https://.'));
        expect(document.getElementById('general').classList.contains('invisible')).toBe(false);
        expect(setSpy).not.toHaveBeenCalled();
        setSpy.mockRestore();
    });

    it('copies and tests URL inputs while the model list controls stay unchanged', async () => {
        await fakeBrowser.storage.sync.set({ laiOptions: {
            aiUrl: 'http://localhost:11434/api/chat',
            embedUrl: 'http://localhost:11434/api/embed'
        } });
        const { window, document, api } = await loadPage();
        await api.loadSettings();
        await api.attachDataListListeners();

        const actionList = selector => Array.from(document.querySelectorAll(selector), img => img.getAttribute('data-action'));
        expect(actionList('#urlButtons img')).toEqual(['test-connection', 'copy', 'help']);
        expect(actionList('#embedUrlButtons img')).toEqual(['test-connection', 'copy', 'help']);
        expect(actionList('#modelButtons img')).toEqual(['asc', 'desc', 'reload', 'copy']);
        expect(actionList('#embeddingModelButtons img')).toEqual(['asc', 'desc', 'reload', 'copy', 'help']);
        expect(actionList('#titleGeneratorModelButtons img')).toEqual(['asc', 'desc', 'reload', 'copy']);
        expect(actionList('#decisionModelButtons img')).toEqual(['edit', 'add', 'remove', 'reload']);
        for (const id of ['aiModel', 'embeddingModel', 'titleGeneratorModel', 'decisionModel']) {
            expect(document.getElementById(id).tagName, id).toBe('SELECT');
        }

        document.querySelector('#urlButtons [data-action="copy"]').click();
        await Promise.resolve();
        expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith('http://localhost:11434/api/chat');
        document.querySelector('#embedUrlButtons [data-action="copy"]').click();
        await Promise.resolve();
        expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith('http://localhost:11434/api/embed');

        document.querySelector('#urlButtons [data-action="test-connection"]').click();
        await vi.waitFor(() => expect(window.fetch).toHaveBeenCalledWith('http://localhost:11434/api/show', expect.objectContaining({ method: 'POST' })));
        await vi.waitFor(() => expect(document.querySelector('.message-box').textContent).toContain('Main endpoint responded at http://localhost:11434'));
        window.fetch.mockClear();
        document.querySelector('#embedUrlButtons [data-action="test-connection"]').click();
        await vi.waitFor(() => expect(window.fetch).toHaveBeenCalledWith('http://localhost:11434'));
    });
});

describe('First-run settings checks', () => {
    beforeEach(async () => {
        await fakeBrowser.storage.sync.clear();
        await fakeBrowser.storage.local.clear();
    });

    async function setup(url) {
        const { window, document, api } = await loadPage(url);
        const field = id => document.getElementById(id);
        const results = field('settingsResults');
        const catalogue = [{ name: 'local:latest' }];
        const fetch = window.fetch.mockImplementation(async url => {
            if (url.endsWith('/api/tags')) return Response.json({ models: catalogue });
            return new Response(null, { status: url.endsWith('/api/show') ? 404 : 200 });
        });
        const choose = name => field('aiModel').add(new window.Option(name, name, true, true));
        const check = async () => {
            field('checkSettings').click();
            await vi.waitFor(() => expect(results.querySelector('li')).not.toBeNull());
        };
        return { window, field, results, fetch, check, choose, catalogue, api };
    }

    it('shows the password only for the direct origin and leaves storage alone on selection', async () => {
        const { field, window } = await setup();
        const group = field('cloudCredentials');
        const password = group.querySelector('input');
        expect(group.hidden).toBe(true);
        field('startCloud').click();
        expect(group.hidden).toBe(false);
        expect(field('aiUrl').value).toBe('https://ollama.com/api/chat');
        expect(window.document.activeElement).toBe(password);
        expect(password.type).toBe('password');
        expect(password.autocomplete).toBe('off');
        expect(Array.from(field('laiOptionsForm').elements)).not.toContain(password);
        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({});
        field('startLocal').click();
        expect(field('aiUrl').value).toBe('http://localhost:11434/api/chat');
        for (const origin of ['http://ollama.com', 'https://ollama.com.example.org', 'https://ollama.com:8443', 'https://api.ollama.com']) {
            field('aiUrl').value = origin;
            field('aiUrl').dispatchEvent(new window.Event('input'));
            expect(group.hidden).toBe(true);
        }
    });

    it('saves the API key separately, leaves it out of exports and preserves it on import and empty saves', async () => {
        const { field, window, api } = await setup();
        const key = 'fake-test-only-key';
        const password = field('cloudCredentials').querySelector('input');
        field('startCloud').click();
        password.value = key;
        window.cloudKey.has.mockResolvedValue(true);
        const save = () => api.saveSettings({ preventDefault() {}, target: field('laiOptionsForm') });
        await save();
        expect(window.cloudKey.save).toHaveBeenCalledWith(key);
        expect(password.value).toBe('');
        expect(window.document.body.innerHTML).not.toContain(key);
        expect(field('savedCloudKey').hidden).toBe(false);
        const stored = await fakeBrowser.storage.sync.get(null);
        expect(JSON.stringify(stored)).not.toContain(key);
        expect(JSON.stringify(api.buildFullExport(stored))).not.toContain(key);
        expect(JSON.stringify(window.chrome.runtime.sendMessage.mock.calls)).not.toContain(key);
        await save();
        await api.importAllFromFile(makeFile(window, fullEnvelope({ aiUrl: 'https://ollama.com/api/chat' })));
        expect(window.cloudKey.save).toHaveBeenCalledOnce();
        expect(window.cloudKey.remove).not.toHaveBeenCalled();
        window.cloudKey.has.mockResolvedValue(false);
        field('removeCloudKey').click();
        await vi.waitFor(() => expect(field('savedCloudKey').hidden).toBe(true));
        expect(window.cloudKey.remove).toHaveBeenCalledOnce();
    });

    it('requires Save before checking a typed key and stops Save on invalid input', async () => {
        const { field, window, check, results, api } = await setup();
        field('startCloud').click();
        const password = field('cloudCredentials').querySelector('input');
        password.value = 'fake invalid key';
        await check();
        expect(results.textContent).toContain('Select Save');
        expect(window.cloudKey.check).not.toHaveBeenCalled();
        window.cloudKey.save.mockRejectedValue(new Error('invalid'));
        await api.saveSettings({ preventDefault() {}, target: field('laiOptionsForm') });
        expect(field('message').textContent).toContain('Ollama Cloud API key');
        expect(window.document.activeElement).toBe(password);
        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({});
    });

    it.each([
        ['missing', 'Keys are not synced between computers'],
        ['refused', 'Ollama Cloud refused the key.'],
        ['unknown', 'could not be checked'],
        ['ok', 'Ollama Cloud accepted the key.']
    ])('reports %s in both cloud connection checks', async (result, message) => {
        const { field, window, results, check, catalogue } = await setup();
        catalogue.length = 0;
        field('startCloud').click();
        window.cloudKey.check.mockResolvedValue(result);
        await check();
        expect(results.textContent).toContain(message);
        expect(results.textContent).toContain('Searching earlier messages by meaning');
        expect(results.textContent).not.toMatch(/download a model|allow the extension/i);
        field('urlButtons').querySelector('[data-action="test-connection"]').click();
        await vi.waitFor(() => expect(field('message').textContent).toContain(message));
        expect(window.cloudKey.check).toHaveBeenCalledTimes(2);
    });

    it('offers direct models and omits the search warning for a separate embedding endpoint', async () => {
        const { field, check, results, catalogue } = await setup();
        field('startCloud').click();
        catalogue[0].name = 'test-cloud-model:20b';
        field('embedUrl').value = 'http://localhost:11434/api/embed';
        await check();
        expect(field('aiModel').options[1].value).toBe('test-cloud-model:20b');
        expect(results.textContent).not.toContain('Searching earlier messages by meaning');
    });

    it('uses the stored key and hides the panel on a sidebar model choice', async () => {
        const { field, window } = await setup();
        expect(field('startPanel').hidden).toBe(false);
        for (const [listener] of window.chrome.storage.onChanged.addListener.mock.calls) {
            listener({ laiOptions: { newValue: { aiModel: 'local' } } }, 'sync');
        }
        expect(field('startPanel').hidden).toBe(true);
        await fakeBrowser.storage.sync.set({ laiOptions: {} });
        expect((await setup()).field('startPanel').hidden).toBe(true);
    });

    it('stops at website access, requests it on click and checks again on grant in Firefox', async () => {
        const { window, check, results, fetch } = await setup('moz-extension://local/options.html');
        const { contains, request } = window.chrome.permissions;
        contains.mockResolvedValueOnce(false);
        request.mockResolvedValueOnce(true);
        await check();
        expect(fetch).not.toHaveBeenCalled();
        expect(results.querySelector('a').href).toMatch(/ff\.md$/);
        results.querySelector('button').click();
        expect(request).toHaveBeenCalledWith({ origins: ['*://*/*'] });
        await vi.waitFor(() => expect(results.textContent).toContain('Website access is on'));
    });

    it.each([['', 'empty'], ['bad', 'invalid'], ['ftp://bad', 'invalid'], ['https://offline.test/api/chat', 'did not respond']])(
        'stops after the main endpoint %s fails', async (value, message) => {
            const { field, fetch, check, results } = await setup();
            field('aiUrl').value = value;
            field('tika').value = 'https://converter.test';
            fetch.mockRejectedValue(new Error());
            await check();
            expect(results.textContent).toContain(message);
            expect(fetch).toHaveBeenCalledTimes(value.includes('offline') ? 1 : 0);
        });

    it('uses a bounded show POST on the unsaved endpoint for Check settings and Test connection', async () => {
        const { field, fetch, check, results, window } = await setup();
        const timeout = vi.spyOn(window.AbortSignal, 'timeout');
        field('aiUrl').value = 'http://custom.test/api/chat';
        fetch.mockImplementation(async (_, init) => new Response(null, { status: init.method === 'POST' ? 403 : 200 }));
        await check();
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch).toHaveBeenLastCalledWith('http://custom.test/api/show', expect.objectContaining({ method: 'POST' }));
        expect(results.querySelector('a').hash).toBe('#allow-the-extension');
        field('urlButtons').querySelector('[data-action="test-connection"]').click();
        await vi.waitFor(() => expect(window.document.querySelector('.message-box').textContent).toContain('403'));
        expect(window.cloudKey.check).not.toHaveBeenCalled();
        expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([5000, 5000, 5000, 5000]);
    });

    it('accepts a missing show route, offers available models and distinguishes missing choices safely', async () => {
        const { field, results, check, catalogue, choose } = await setup();
        await check();
        expect(results.textContent).toContain('No model is selected');
        expect(field('aiModel').options[1].value).toBe('local:latest');
        choose('<img src=x>');
        await check();
        expect(results.textContent).toContain('was not found');
        expect(results.querySelector('img')).toBeNull();
        catalogue.length = 0;
        await check();
        expect(results.querySelector('a').hash).toBe('#download-a-model');
    });

    it('matches remote model names and reports both script switches without loading a model', async () => {
        const { window, check, results, catalogue, choose, fetch } = await setup();
        catalogue.push({ name: 'example:cloud', remote_model: 'example:32b', remote_host: 'https://ollama.com' });
        choose('example:32b-cloud');
        await fakeBrowser.storage.local.set({ scriptsEnabled: true });
        window.chrome.permissions.contains.mockImplementation(async details => Boolean(details.origins));
        await check();
        expect(results.textContent).toContain('is available');
        expect(results.textContent).toContain('Script permission is off. Enable scripts is on');
        expect(fetch.mock.calls.map(([url]) => url)).toEqual(['http://localhost:11434', 'http://localhost:11434/api/show', 'http://localhost:11434/api/tags']);
    });

    it('checks configured optional services in order, probing only a different embedding origin', async () => {
        const { field, results, check, fetch } = await setup();
        field('embedUrl').value = 'https://embed.test/api/embed';
        field('tika').value = 'https://convert.test/tika';
        field('decisionModelUrl').value = 'https://decide.test/v1/systemone';
        field('decisionModelEnabled').checked = true;
        const normal = fetch.getMockImplementation();
        fetch.mockImplementation(async url => {
            if (url === 'https://embed.test/api/show') return new Response(null, { status: 403 });
            if (url.includes('convert.test') || url.includes('decide.test')) throw new Error();
            return normal(url);
        });
        await check();
        expect(results.textContent).toMatch(/Embedding endpoint refused.*Document converter did not respond.*Decision model endpoint did not respond/);
        field('embedUrl').value = 'http://localhost:11434/api/embed';
        field('decisionModelEnabled').checked = false;
        fetch.mockClear();
        await check();
        expect(fetch.mock.calls.filter(([url]) => url.endsWith('/api/show'))).toHaveLength(1);
        expect(results.textContent).not.toContain('Decision model endpoint');
    });

    it('saves once before a slow check, ignores its stale result and survives a throwing check', async () => {
        const { window, field, results, fetch, check, choose } = await setup();
        const late = Promise.withResolvers();
        fetch.mockReturnValueOnce(late.promise);
        choose('local');
        const writes = vi.spyOn(window.chrome.storage.sync, 'set').mockClear();
        field('btnSaveForm').click();
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
        expect(writes).toHaveBeenCalledOnce();
        expect((await fakeBrowser.storage.sync.get('laiOptions')).laiOptions.aiModel).toBe('local');
        expect(field('startPanel').hidden).toBe(true);
        expect(window.document.querySelector('.message-box').textContent).toBe('Settings saved');
        await check();
        late.reject(new Error());
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(results.textContent).toContain('is available');
        window.chrome.permissions.contains.mockRejectedValueOnce(new Error());
        field('btnSaveForm').click();
        await vi.waitFor(() => expect(results.textContent).toContain('could not finish'));
        expect(window.document.querySelector('.message-box').textContent).toBe('Settings saved');
        writes.mockRestore();
    });

    it('shows only problems on save, clears them on success and skips imports', async () => {
        const { window, field, results, api, fetch, choose } = await setup();
        field('btnSaveForm').click();
        await vi.waitFor(() => expect(results.textContent).toContain('No model is selected'));
        expect(results.querySelectorAll('li')).toHaveLength(1);
        choose('local');
        fetch.mockClear();
        field('btnSaveForm').click();
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
        expect(results.textContent).toBe('');
        fetch.mockClear();
        await api.importAllFromFile(makeFile(window, fullEnvelope({ aiModel: 'another' })));
        expect(fetch).not.toHaveBeenCalled();
    });

    it('keeps a newer manual check when an earlier storage write finishes late', async () => {
        const { window, field, check, results, fetch } = await setup();
        const started = Promise.withResolvers(), late = Promise.withResolvers();
        const write = vi.spyOn(window.chrome.storage.sync, 'set').mockImplementationOnce(() => {
            started.resolve();
            return late.promise;
        });
        field('btnSaveForm').click();
        await started.promise;
        field('aiUrl').value = '';
        await check();
        late.resolve();
        await vi.waitFor(() => expect(window.document.querySelector('.message-box').textContent).toBe('Settings saved'));
        expect(results.textContent).toContain('empty');
        expect(fetch).not.toHaveBeenCalled();
        write.mockRestore();
    });

    it('keeps the permission button after refusal without probing any server', async () => {
        const { window, check, results, fetch } = await setup();
        window.chrome.permissions.contains.mockResolvedValue(false);
        await check();
        results.querySelector('button').click();
        await Promise.resolve();
        expect(results.querySelector('button').textContent).toBe('Allow access');
        expect(results.querySelector('a')).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([true, false])('resolves a cloud-only choice on the unsaved endpoint (empty catalogue %s)', async empty => {
        const { field, fetch, check, results, choose, catalogue } = await setup();
        if (empty) catalogue.length = 0;
        field('aiUrl').value = 'http://custom.test/api/chat';
        choose('mistral-large-4');
        const normal = fetch.getMockImplementation();
        fetch.mockImplementation(async (url, init) => {
            if (init.body && JSON.parse(init.body).model === 'mistral-large-4:cloud') return Response.json({});
            return normal(url);
        });
        await check();
        expect(results.textContent).toContain('mistral-large-4” is available');
        expect(fetch.mock.calls.every(([url]) => new URL(url).origin === 'http://custom.test')).toBe(true);
        const probes = fetch.mock.calls.filter(([url]) => url.endsWith('/api/show')).slice(1);
        expect(probes.map(([, init]) => JSON.parse(init.body).model)).toEqual(['mistral-large-4', 'mistral-large-4:cloud']);
        expect(probes[0][1].signal).toBe(probes[1][1].signal);
    });

    it.each([404, 405, 'html', 'other JSON'])('reports no catalogue (%s) as information only', async reply => {
        const { fetch, field, check, results } = await setup();
        const normal = fetch.getMockImplementation();
        fetch.mockImplementation(async url => {
            if (!url.endsWith('/api/tags')) return normal(url);
            if (typeof reply === 'number') return new Response(null, { status: reply });
            return reply === 'html' ? new Response('<html>') : Response.json({ data: [] });
        });
        await check();
        expect(results.textContent).toContain('Info: The model could not be checked');
        expect(results.textContent).not.toContain('Problem:');
        fetch.mockClear();
        field('btnSaveForm').click();
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
        expect(results.textContent).toBe('');
    });

    it.each([503, 'timeout'])('keeps catalogue %s as a problem', async failure => {
        const { fetch, check, results } = await setup();
        fetch.mockResolvedValueOnce(new Response()).mockResolvedValueOnce(new Response(null, { status: 404 }));
        if (failure === 'timeout') fetch.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'));
        else fetch.mockResolvedValueOnce(new Response(null, { status: failure }));
        await check();
        expect(results.firstElementChild.firstElementChild.textContent).toContain('Problem: The model list could not be read');
    });

    it('puts problems first and accepts optional services answering below 500', async () => {
        const { field, fetch, check, results } = await setup();
        field('embedUrl').value = 'https://embed.test/api/embed';
        field('tika').value = 'https://convert.test/tika';
        field('decisionModelEnabled').checked = true;
        field('decisionModelUrl').value = 'https://decision.test/v1/systemone';
        const normal = fetch.getMockImplementation();
        fetch.mockImplementation(async url => {
            if (url.includes('convert.test')) return new Response(null, { status: 404 });
            if (url.includes('embed.test')) return new Response(null, { status: 401 });
            if (url.includes('decision.test')) return new Response(null, { status: 500 });
            return normal(url);
        });
        await check();
        const rows = [...results.querySelectorAll('li')].map(item => item.textContent);
        expect(rows.map(text => text.split(':')[0])).toEqual(['Problem', 'Problem', 'OK', 'OK', 'OK', 'OK', 'Info']);
        expect(rows[1]).toContain('Decision model endpoint');
        expect(rows[4]).toContain('Embedding endpoint');
        expect(rows[5]).toContain('Document converter');
    });
});
