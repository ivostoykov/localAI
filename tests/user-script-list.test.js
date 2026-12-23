import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backgroundCode = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf-8');
const librarySource = fs.readFileSync(path.join(__dirname, '../src/jslib/user-scripts.js'), 'utf-8');
const handleCode = backgroundCode.match(/async function handleRuntimeMessage\([\s\S]*?\n}\n/)[0];

function loadLibrary({ permissions = true, enabled = true, scripts = [], userScripts = true } = {}) {
    const data = { scriptsEnabled: enabled, scripts };
    const local = {
        get: vi.fn(async keys => Object.fromEntries(keys.map(key => [key, structuredClone(data[key])]))),
        set: vi.fn(async patch => Object.assign(data, structuredClone(patch)))
    };
    const chrome = {
        runtime: { getURL: () => 'chrome-extension://id/' },
        permissions: { contains: vi.fn(async () => permissions) },
        storage: { local, session: { get: vi.fn(), set: vi.fn() }, sync: { set: vi.fn() } }
    };
    if (userScripts) {
        chrome.userScripts = { execute: vi.fn(), getScripts: vi.fn(async () => []) };
    }
    return new Function('chrome', 'navigator', `${librarySource}\nreturn userScriptLibrary;`)(
        chrome, { locks: { request: (_, fn) => fn() } }
    );
}

function loadHandler({ confirmed = true, library }) {
    const sidebarFrameRegistry = { isConfirmedSender: vi.fn(async () => confirmed) };
    const handle = new Function('controllers', 'sidebarFrameRegistry', 'userScriptLibrary',
        `${handleCode}; return handleRuntimeMessage;`
    )(new Map(), sidebarFrameRegistry, library);
    return { handle, sidebarFrameRegistry };
}

describe('listUserScripts', () => {
    it('returns only script names and descriptions to a confirmed sidebar', async () => {
        const sender = { tab: { id: 3 } };
        const library = {
            list: vi.fn(async () => [
                { name: 'Scan', description: 'Scan the page', source: 'return secret;', schema: { type: 'object' } }
            ])
        };
        const { handle, sidebarFrameRegistry } = loadHandler({ library });

        const response = await handle({ action: 'listUserScripts' }, sender);

        expect(sidebarFrameRegistry.isConfirmedSender).toHaveBeenCalledWith(sender);
        expect(library.list).toHaveBeenCalledOnce();
        expect(response).toEqual({ scripts: [{ name: 'Scan', description: 'Scan the page' }] });
        expect(Object.keys(response.scripts[0])).toEqual(['name', 'description']);
        expect(JSON.stringify(response)).not.toContain('secret');
        expect(JSON.stringify(response)).not.toContain('schema');
    });

    it('refuses an unconfirmed sender without listing scripts', async () => {
        const library = { list: vi.fn(async () => []) };
        const { handle } = loadHandler({ confirmed: false, library });

        await expect(handle({ action: 'listUserScripts' }, {})).resolves.toEqual({ error: 'Unconfirmed sidebar.' });
        expect(library.list).not.toHaveBeenCalled();
    });

    it.each([
        ['permission missing', { permissions: false }],
        ['scripts disabled', { enabled: false, scripts: [{ name: 'Scan', description: 'Scan', source: 'return 1;' }] }],
        ['userScripts unavailable', { userScripts: false }]
    ])('returns an empty list when %s', async (_, options) => {
        const library = loadLibrary(options);
        const { handle } = loadHandler({ library });

        await expect(handle({ action: 'listUserScripts' }, {})).resolves.toEqual({ scripts: [] });
    });
});
