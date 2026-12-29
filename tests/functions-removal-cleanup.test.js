import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';

const background = readFileSync('src/background.js', 'utf8');
const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
const listenerStart = background.indexOf('chrome.runtime.onInstalled.addListener(handleFunctionsRemovalCleanup);');
const cleanupCode = background.slice(listenerStart, background.indexOf('\ninit();', listenerStart));
const buildCleanup = new Function(
    'chrome', 'storageOptionKey', 'manifest', 'getLineNumber',
    `${cleanupCode}\nreturn handleFunctionsRemovalCleanup;`
);

describe('Functions data cleanup on extension update', () => {
    let onInstalled;
    let cleanup;

    beforeEach(async () => {
        await fakeBrowser.storage.local.clear();
        await fakeBrowser.storage.sync.clear();
        onInstalled = { addListener: vi.fn() };
        cleanup = buildCleanup({ storage: fakeBrowser.storage, runtime: { onInstalled } }, 'laiOptions', manifest, () => 'test');
    });

    async function update(details = { reason: 'update', previousVersion: '1.33.0' }) {
        expect(onInstalled.addListener).toHaveBeenCalledTimes(1);
        await onInstalled.addListener.mock.calls[0][0](details);
    }

    it('removes leftover Functions data and every notice flag on update', async () => {
        await fakeBrowser.storage.local.set({
            aiTools: [{ type: 'tool' }],
            hideExternalToolsDeprecationNotice: true,
            externalToolsDeprecationPending: '1.32.0',
            externalToolsRemovalNoticePending: '1.33.0',
            externalToolsRemovalNoticeSeen: true,
            aiUserCommands: [{ commandName: 'keep' }]
        });
        await fakeBrowser.storage.sync.set({ laiOptions: { aiModel: 'llama3', toolFunc: 'https://example.com/tools' } });

        await update();

        expect(await fakeBrowser.storage.local.get()).toEqual({ aiUserCommands: [{ commandName: 'keep' }] });
        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({ laiOptions: { aiModel: 'llama3' } });
    });

    it('is idempotent when the data and flags are absent', async () => {
        await fakeBrowser.storage.sync.set({ laiOptions: { aiModel: 'llama3' } });
        const set = vi.spyOn(fakeBrowser.storage.sync, 'set');

        await expect(update()).resolves.toBeUndefined();
        await expect(update()).resolves.toBeUndefined();

        expect(set).not.toHaveBeenCalled();
        expect(await fakeBrowser.storage.local.get()).toEqual({});
        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({ laiOptions: { aiModel: 'llama3' } });
        set.mockRestore();
    });

    it('skips installs', async () => {
        await fakeBrowser.storage.local.set({ aiTools: [{ type: 'tool' }] });

        await update({ reason: 'install' });

        expect(await fakeBrowser.storage.local.get('aiTools')).toEqual({ aiTools: [{ type: 'tool' }] });
    });

    it('leaves a non-object settings value untouched', async () => {
        await fakeBrowser.storage.sync.set({ laiOptions: 'broken' });

        await expect(update()).resolves.toBeUndefined();

        expect(await fakeBrowser.storage.sync.get('laiOptions')).toEqual({ laiOptions: 'broken' });
    });
});

describe('First install', () => {
    const start = background.indexOf('chrome.runtime.onInstalled.addListener(async details');
    const register = new Function('chrome', 'storageOptionKey', background.slice(start, listenerStart));
    it.each([
        ['install', {}, 1],
        ['install', { laiOptions: {} }, 0],
        ['update', {}, 0],
        ['chrome_update', {}, 0]
    ])('opens Options only on a fresh %s with %j', async (reason, stored, count) => {
        const runtime = { onInstalled: { addListener: vi.fn() }, openOptionsPage: vi.fn() };
        register({ runtime, storage: { sync: { get: async () => stored } } }, 'laiOptions');
        await runtime.onInstalled.addListener.mock.calls[0][0]({ reason });
        expect(runtime.openOptionsPage).toHaveBeenCalledTimes(count);
    });
});
