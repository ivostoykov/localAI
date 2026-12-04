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
const pendingKey = 'externalToolsDeprecationPending';
const flagKey = 'hideExternalToolsDeprecationNotice';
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
        new Function('chrome', deprecationCode + handler)({
            runtime: { getManifest: () => manifest, onInstalled, openOptionsPage },
            storage: fakeBrowser.storage
        });
    });

    async function install(details) {
        expect(onInstalled.addListener).toHaveBeenCalledTimes(1);
        await onInstalled.addListener.mock.calls[0][0](details);
    }

    it('stores the version before opening Options on an update with configured functions', async () => {
        await fakeBrowser.storage.local.set({ aiTools: tools });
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

    it('clears the marker if Options cannot be opened', async () => {
        await fakeBrowser.storage.local.set({ aiTools: tools });
        openOptionsPage.mockRejectedValue(new Error('Options unavailable'));

        await install({ reason: 'update', previousVersion });

        expect(await fakeBrowser.storage.local.get(pendingKey)).toEqual({});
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
        await vi.waitFor(() => expect(listeners).toHaveLength(2));
        return { window, dialog, checkbox: dialog.querySelector('input[type=checkbox]') };
    }

    it.each([{}, { [pendingKey]: previousVersion }, { [pendingKey]: manifest.version, [flagKey]: true }])(
        'skips a normal load, old marker or suppressed reminder (%j)', async state => {
            await fakeBrowser.storage.local.set({ ...state, aiTools: tools });
            const { dialog } = await loadOptions();
            await lockQueue;

            expect(dialog.showModal).not.toHaveBeenCalled();
        }
    );

    it.each([
        ['OK', false],
        ['OK', true],
        ['Esc', true],
        ['backdrop click', true]
    ])('handles %s with checkbox checked = %s', async (action, checked) => {
        await fakeBrowser.storage.local.set({ [pendingKey]: manifest.version, aiTools: tools });
        const { window, dialog, checkbox } = await loadOptions();
        const { document } = window;
        await vi.waitFor(() => expect(dialog.open).toBe(true));
        expect(document.querySelector('.menu-item.active').dataset.section).toBe('tools');
        expect(document.getElementById('tools').classList.contains('invisible')).toBe(false);
        expect(dialog.querySelector('button[autofocus]').textContent).toBe('OK');
        expect(checkbox.labels[0].textContent).toBe('Do not show this message again');
        expect(checkbox.checked).toBe(false);
        expect(await fakeBrowser.storage.local.get(pendingKey)).toEqual({ [pendingKey]: manifest.version });

        checkbox.checked = checked;
        if (action === 'OK') {
            dialog.querySelector('button').click();
        } else if (action === 'Esc') {
            dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }));
        } else {
            dialog.dispatchEvent(new window.MouseEvent('click', { clientX: 100, cancelable: true }));
        }

        await lockQueue;
        expect(dialog.open).toBe(false);
        expect(await fakeBrowser.storage.local.get([pendingKey, flagKey])).toEqual(checked ? { [flagKey]: true } : {});
    });

    it('shows a new marker in an existing Options page and consumes it once across tabs', async () => {
        const first = await loadOptions();
        const second = await loadOptions();
        await fakeBrowser.storage.local.set({ [pendingKey]: manifest.version, aiTools: tools });

        await vi.waitFor(() => expect([first, second].some(({ dialog }) => dialog.open)).toBe(true));
        const showing = [first, second].find(({ dialog }) => dialog.open);
        showing.dialog.querySelector('button').click();
        await lockQueue;

        expect(first.dialog.showModal.mock.calls.length + second.dialog.showModal.mock.calls.length).toBe(1);
        expect(await fakeBrowser.storage.local.get(pendingKey)).toEqual({});
    });
});
