import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(root, path), 'utf8');
const manifest = JSON.parse(read('src/manifest.json'));
const deprecationCode = read('src/jslib/external-tools-deprecation.js');
const pendingKey = 'externalToolsRemovalNoticePending';
const flagKey = 'externalToolsRemovalNoticeSeen';
const previousVersion = '1.31.14';
const tools = [{ type: 'function', function: { name: 'configured_tool' } }];

describe('external tools deprecation on extension update', () => {
    let onInstalled;
    let openOptionsPage;

    beforeEach(async () => {
        await fakeBrowser.storage.local.clear();
        await fakeBrowser.storage.sync.clear();
        onInstalled = { addListener: vi.fn() };
        openOptionsPage = vi.fn().mockResolvedValue(undefined);
        const background = read('src/background.js');
        const handler = background.match(/chrome\.runtime\.onInstalled\.addListener\(handleExternalToolsDeprecationUpdate\);[\s\S]*?\n}\n/)[0];
        new Function('chrome', 'storageToolsKey', 'manifest', 'getLineNumber', deprecationCode + handler)({
            runtime: { getManifest: () => manifest, onInstalled, openOptionsPage },
            storage: fakeBrowser.storage
        }, 'aiTools', manifest, () => 'test');
    });

    async function install(details) {
        expect(onInstalled.addListener).toHaveBeenCalledTimes(1);
        await onInstalled.addListener.mock.calls[0][0](details);
    }

    it('stores the version before opening Options on an update with configured functions', async () => {
        await fakeBrowser.storage.local.set({ aiTools: tools, hideExternalToolsDeprecationNotice: true });
        const markersAtOpen = [];
        openOptionsPage.mockImplementation(async () => {
            markersAtOpen.push(await fakeBrowser.storage.local.get(pendingKey));
        });

        await install({ reason: 'update', previousVersion });

        expect(markersAtOpen).toEqual([{ [pendingKey]: manifest.version }]);
    });

    it.each([
        ['install', { reason: 'install' }, { aiTools: tools }],
        ['same-version reload', { reason: 'update', previousVersion: manifest.version }, { aiTools: tools }],
        ['empty functions', { reason: 'update', previousVersion }, { aiTools: [] }],
        ['URL only', { reason: 'update', previousVersion }, {}],
        ['suppressed', { reason: 'update', previousVersion }, { aiTools: tools, [flagKey]: true }]
    ])('skips %s', async (_case, details, storage) => {
        await fakeBrowser.storage.local.set(storage);
        await fakeBrowser.storage.sync.set({ laiOptions: { toolFunc: 'https://example.com/tools' } });

        await install(details);

        expect(openOptionsPage).not.toHaveBeenCalled();
        expect(await fakeBrowser.storage.local.get(pendingKey)).toEqual({});
    });

    it('keeps the marker for the next Options visit if Options cannot be opened', async () => {
        await fakeBrowser.storage.local.set({ aiTools: tools });
        openOptionsPage.mockRejectedValue(new Error('Options unavailable'));

        await install({ reason: 'update', previousVersion });

        expect(await fakeBrowser.storage.local.get(pendingKey)).toEqual({ [pendingKey]: manifest.version });
    });
});

describe('external tools deprecation in Options', () => {
    const windows = [];
    let lockQueue;

    beforeEach(async () => {
        await fakeBrowser.storage.local.clear();
        await fakeBrowser.storage.sync.clear();
        lockQueue = Promise.resolve();
    });

    afterEach(() => {
        windows.splice(0).forEach(({ window, listeners }) => {
            listeners.forEach(listener => fakeBrowser.storage.onChanged.removeListener(listener));
            window.close();
        });
    });

    async function loadOptions() {
        const { window } = new JSDOM(read('src/options.html'), { runScripts: 'outside-only' });
        const listeners = [];
        windows.push({ window, listeners });
        window.chrome = {
            runtime: { getManifest: () => manifest },
            storage: {
                local: fakeBrowser.storage.local,
                sync: fakeBrowser.storage.sync,
                onChanged: {
                    addListener(listener) {
                        listeners.push(listener);
                        fakeBrowser.storage.onChanged.addListener(listener);
                    }
                }
            }
        };
        Object.defineProperty(window.navigator, 'locks', {
            value: {
                request: (_name, callback) => {
                    lockQueue = lockQueue.then(callback);
                    return lockQueue;
                }
            }
        });
        const dialog = window.document.getElementById('externalToolsDeprecationDialog');
        dialog.showModal = vi.fn(() => { dialog.open = true; });
        dialog.close = () => {
            dialog.open = false;
            dialog.dispatchEvent(new window.Event('close'));
        };
        const scripts = Array.from(window.document.querySelectorAll('script[src]'));
        window.eval(scripts.map(script => read(`src/${script.getAttribute('src')}`)).join('\n'));
        await vi.waitFor(() => expect(listeners).toHaveLength(3));
        return { window, dialog };
    }

    it.each([{}, { [pendingKey]: previousVersion }, { [pendingKey]: manifest.version, [flagKey]: true }])(
        'skips opening for %j',
        async state => {
            await fakeBrowser.storage.local.set({ ...state, aiTools: tools });
            const { dialog } = await loadOptions();
            await lockQueue;
            expect(dialog.showModal).not.toHaveBeenCalled();
        }
    );

    it('skips a pending notice when there are no stored definitions', async () => {
        await fakeBrowser.storage.local.set({ [pendingKey]: manifest.version, aiTools: [] });
        const { dialog } = await loadOptions();
        await lockQueue;
        expect(dialog.showModal).not.toHaveBeenCalled();
    });

    it('shows the notice once across tabs and keeps data on Close', async () => {
        await fakeBrowser.storage.local.set({ [pendingKey]: manifest.version, aiTools: tools, hideExternalToolsDeprecationNotice: true });
        const first = await loadOptions();
        const second = await loadOptions();
        await lockQueue;
        expect(first.dialog.showModal).toHaveBeenCalledOnce();
        expect(second.dialog.showModal).not.toHaveBeenCalled();
        first.dialog.close();
        expect(await fakeBrowser.storage.local.get(['aiTools', pendingKey, flagKey])).toEqual({ aiTools: tools, [flagKey]: true });
    });

    it('downloads the legacy JSON array and only deletes data on request', async () => {
        await fakeBrowser.storage.local.set({ [pendingKey]: manifest.version, aiTools: tools });
        await fakeBrowser.storage.sync.set({ laiOptions: { toolFunc: 'https://example.com/tools', aiModel: 'keep' } });
        const { window, dialog } = await loadOptions();
        await lockQueue;
        let payload;
        window.Blob = class {
            constructor(parts) { payload = parts.join(''); }
        };
        window.URL.createObjectURL = vi.fn(() => 'blob:functions');
        window.URL.revokeObjectURL = vi.fn();
        const download = vi.fn();
        window.HTMLAnchorElement.prototype.click = function () { download(this.download); };

        dialog.querySelector('#downloadStoredFunctions').click();
        await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
        expect(download.mock.calls[0][0]).toMatch(/^localAI_tool_functions_\d{8}\.json$/);
        expect(JSON.parse(payload)).toEqual(tools);
        expect(await fakeBrowser.storage.local.get('aiTools')).toEqual({ aiTools: tools });

        dialog.querySelector('#deleteStoredFunctions').click();
        await vi.waitFor(() => expect(dialog.open).toBe(false));
        expect(await fakeBrowser.storage.local.get('aiTools')).toEqual({});
        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({ laiOptions: { aiModel: 'keep' } });
    });
});
