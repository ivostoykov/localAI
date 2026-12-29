import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const OPTIONS_SOURCE = read('src/options.js');
const EXPORTED_API = ['loadSettings', 'saveSettings', 'attachDataListListeners', 'getOptions', 'importAllFromFile'];

async function loadPage() {
    const dom = new JSDOM(read('src/options.html'), { runScripts: 'outside-only' });
    const { window } = dom;
    const sendMessage = vi.fn(async message => message?.action === 'getDecisionModels'
        ? { status: 'success', models: [], groups: { local: [], cloud: [] } }
        : { status: 'unreachable' });
    window.chrome = {
        runtime: { getManifest: () => ({ name: 'Local AI helper', version: '1.35.17' }), sendMessage },
        storage: { ...fakeBrowser.storage, onChanged: { addListener: vi.fn() } }
    };
    window.confirm = vi.fn(() => true);
    window.URL.createObjectURL = vi.fn(() => 'blob:local-ai-test');
    window.URL.revokeObjectURL = vi.fn();
    window.Object.defineProperty(window.navigator, 'locks', { value: { request: async (_name, task) => task() } });
    window.Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    window.fetch = vi.fn(async () => ({ ok: true, status: 200 }));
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
        await vi.waitFor(() => expect(window.fetch).toHaveBeenCalledWith('http://localhost:11434'));
        await vi.waitFor(() => expect(document.querySelector('.message-box').textContent).toContain('Connection to http://localhost:11434 successfull'));
        window.fetch.mockClear();
        document.querySelector('#embedUrlButtons [data-action="test-connection"]').click();
        await vi.waitFor(() => expect(window.fetch).toHaveBeenCalledWith('http://localhost:11434'));
    });
});
