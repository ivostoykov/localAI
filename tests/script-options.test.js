import { readFileSync } from 'node:fs';
import { vi, it, expect } from 'vitest';

const read = file => readFileSync('src/' + file, 'utf8');
const lib = read('jslib/user-scripts.js');
const options = read('options-scripts.js').split("document.addEventListener('DOMContentLoaded'")[0];
const inactiveText = 'Scripts are enabled but inactive. In Options → Scripts, tick Enable scripts to grant the permission. In Chrome, also turn on Allow User Scripts in the extension details.';
const unavailableText = 'Requires the userScripts permission and Chrome 135+ or Firefox 153+. In Chrome, turn on Allow User Scripts in the extension details.';

async function editor(protocol, { data: initial = {}, permission = true, allowUserScripts = true } = {}) {
    document.body.innerHTML = read('options.html').split('<body>')[1].split('</body>')[0];
    const data = { scriptLog: [{ time: new Date().toISOString(), name: 'Foo', outcome: 'success' }], ...structuredClone(initial) };
    let hasPermission = permission;
    let switchOn = allowUserScripts;
    let storageListener;
    const permissionListeners = {};
    const storage = {
        local: { get: async keys => structuredClone(typeof keys === 'string' ? { [keys]: data[keys] } : data), set: vi.fn(async patch => Object.assign(data, patch)) },
        session: { set: vi.fn() }, onChanged: { addListener: fn => { storageListener = fn; } }
    };
    const chrome = { runtime: { getURL: () => protocol + '://abc/' }, storage,
        permissions: {
            request: vi.fn(async () => true),
            contains: vi.fn(async () => hasPermission),
            onAdded: { addListener: fn => { permissionListeners.added = fn; } },
            onRemoved: { addListener: fn => { permissionListeners.removed = fn; } }
        },
        userScripts: {
            execute: vi.fn(),
            getScripts: vi.fn(async () => { if (!switchOn) throw Error('Allow User Scripts is off'); return []; })
        } };
    const download = vi.fn();
    const locks = { request: (_, fn) => fn() };
    await new Function('chrome', 'navigator', 'downloadJson', lib + '\n' + options +
        '\nreturn attachOptionsScripts();')(chrome, { locks }, download);
    return {
        data, chrome, download, permissionListeners,
        setPermission: value => { hasPermission = value; },
        setSwitch: value => { switchOn = value; },
        changeLocal: patch => storageListener(patch, 'local')
    };
}

it('shows enabled but unavailable scripts as inactive and keeps the stored choice and grants', async () => {
    const { data, chrome } = await editor('chrome-extension', {
        permission: false,
        data: { scriptsEnabled: true, scripts: [{ name: 'Scan', description: 'Scan', source: 'return 1;' }], scriptGrants: { Scan: 'hash' }, rememberScripts: true }
    });
    const enabled = document.getElementById('scriptsEnabled');
    const status = document.getElementById('scriptStatus');

    expect(enabled.checked).toBe(false);
    expect(status.textContent).toBe(inactiveText);
    expect(data.scriptsEnabled).toBe(true);
    expect(data.scriptGrants).toEqual({ Scan: 'hash' });
    expect(data.rememberScripts).toBe(true);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
});

it('keeps the requirements text when scripts are off and unavailable, and Scripts disabled when available', async () => {
    {
        const { data } = await editor('chrome-extension', { permission: false, data: { scriptsEnabled: false } });
        expect(document.getElementById('scriptsEnabled').checked).toBe(false);
        expect(document.getElementById('scriptStatus').textContent).toBe(unavailableText);
        expect(data.scriptsEnabled).toBe(false);
    }
    {
        await editor('chrome-extension', { permission: true, data: { scriptsEnabled: false } });
        expect(document.getElementById('scriptsEnabled').checked).toBe(false);
        expect(document.getElementById('scriptStatus').textContent).toBe('Scripts disabled.');
    }
});

it('leaves the stored choice untouched when permission is refused', async () => {
    const env = await editor('chrome-extension', { permission: false, data: { scriptsEnabled: true } });
    env.chrome.permissions.request.mockResolvedValueOnce(false);
    const enabled = document.getElementById('scriptsEnabled');
    const status = document.getElementById('scriptStatus');

    enabled.checked = true;
    await enabled.onchange();

    expect(env.data.scriptsEnabled).toBe(true);
    expect(enabled.checked).toBe(false);
    expect(status.textContent).toBe(inactiveText);
});

it('stores true when permission is granted but Allow User Scripts is still off', async () => {
    const env = await editor('chrome-extension', { permission: false, allowUserScripts: false, data: { scriptsEnabled: false } });
    env.chrome.permissions.request.mockImplementationOnce(async () => {
        env.setPermission(true);
        return true;
    });
    const enabled = document.getElementById('scriptsEnabled');
    const status = document.getElementById('scriptStatus');

    enabled.checked = true;
    await enabled.onchange();

    expect(env.data.scriptsEnabled).toBe(true);
    expect(enabled.checked).toBe(false);
    expect(status.textContent).toBe(inactiveText);
});

it('recovers on permission events and focus without resetting unsaved form edits', async () => {
    const env = await editor('chrome-extension', {
        permission: false,
        data: { scriptsEnabled: true, scripts: [{ name: 'Scan', description: 'Scan', source: 'return 1;' }], scriptGrants: { Scan: 'hash' } }
    });
    const enabled = document.getElementById('scriptsEnabled');
    const status = document.getElementById('scriptStatus');
    document.getElementById('scriptName').value = 'Unsaved name';
    document.getElementById('scriptSource').value = 'return 42;';

    env.setPermission(true);
    env.permissionListeners.added();
    await vi.waitFor(() => expect(enabled.checked).toBe(true));
    expect(status.textContent).toBe('Scripts enabled.');
    expect(document.getElementById('scriptName').value).toBe('Unsaved name');
    expect(document.getElementById('scriptSource').value).toBe('return 42;');

    env.setPermission(false);
    env.permissionListeners.removed();
    await vi.waitFor(() => expect(status.textContent).toBe(inactiveText));
    expect(enabled.checked).toBe(false);
    expect(env.data.scriptsEnabled).toBe(true);
    expect(env.data.scriptGrants).toEqual({ Scan: 'hash' });
    expect(document.getElementById('scriptName').value).toBe('Unsaved name');

    env.setPermission(true);
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(enabled.checked).toBe(true));
    expect(document.getElementById('scriptSource').value).toBe('return 42;');
});

it('follows scriptsEnabled storage changes without resetting the form', async () => {
    const env = await editor('chrome-extension', {
        data: { scriptsEnabled: true, scripts: [{ name: 'Scan', description: 'Scan', source: 'return 1;' }] }
    });
    document.getElementById('scriptName').value = 'Unsaved name';
    env.data.scriptsEnabled = false;

    env.changeLocal({ scriptsEnabled: { newValue: false } });

    await vi.waitFor(() => expect(document.getElementById('scriptsEnabled').checked).toBe(false));
    expect(document.getElementById('scriptStatus').textContent).toBe('Scripts disabled.');
    expect(document.getElementById('scriptName').value).toBe('Unsaved name');
});

it('hides remembered grants on Firefox and exports the run log as JSON', async () => {
    const { data, download } = await editor('moz-extension');
    expect(document.getElementById('rememberScripts').parentElement.hidden).toBe(true);
    await document.getElementById('exportScriptLog').onclick();
    expect(download).toHaveBeenCalledWith(data.scriptLog, 'script-log');
});

it('requests permission on enable and preserves mixed case on save', async () => {
    const { data, chrome } = await editor('chrome-extension');
    const field = id => document.getElementById(id);
    expect(field('rememberScripts').checked).toBe(false);
    expect(field('rememberScripts').parentElement.hidden).toBe(false);
    field('scriptsEnabled').checked = true;
    await field('scriptsEnabled').onchange();
    expect(chrome.permissions.request).toHaveBeenCalledWith({ permissions: ['userScripts'] });
    field('scriptName').value = 'Scan_1';
    field('scriptDescription').value = 'Scan';
    field('scriptSource').value = 'return 1;';
    field('scriptSchema').value = '{"type":"object"}';
    await field('saveScript').onclick();
    expect(data.scripts).toEqual([{ name: 'Scan_1', description: 'Scan', source: 'return 1;', schema: { type: 'object' } }]);
    expect(data.scriptsEnabled).toBe(true);
});

it('keeps script source and all script settings out of global Save', async () => {
    const { chrome } = await editor('chrome-extension');
    chrome.storage.sync = { get: async () => ({}), set: vi.fn() };
    const source = read('jslib/constants.js').match(/function readModelFields\([\s\S]*?\n}\n/)[0] + read('options.js').match(/async function saveSettings\([\s\S]*?\n}\n/)[0];
    const save = new Function('chrome', 'storageOptionKey', 'getLineNumber', 'showMessage',
        source + '\nreturn saveSettings;')(chrome, 'laiOptions', () => 0, vi.fn());
    document.getElementById('scriptSource').value = 'return 1;'.repeat(2000);
    document.getElementById('rememberScripts').checked = true;
    document.getElementById('scriptsEnabled').checked = true;
    const form = document.getElementById('laiOptionsForm');
    await save({ target: form, preventDefault() {} });
    expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
    const { laiOptions } = chrome.storage.sync.set.mock.calls[0][0];
    expect(laiOptions).toHaveProperty('debug');
    expect(Object.keys(laiOptions).filter(key => /^(script|rememberScripts)/.test(key))).toEqual([]);
    const scriptsForm = document.getElementById('optionsScriptsForm');
    for (const control of document.querySelectorAll('#scripts :is(input,textarea,select,button)')) {
        expect(control.form).toBe(scriptsForm);
    }
    expect(scriptsForm.dispatchEvent(new Event('submit', { cancelable: true }))).toBe(false);
});

it('shows schema and import errors with parser details in the Scripts status', async () => {
    await editor('chrome-extension');
    const field = id => document.getElementById(id);
    const status = field('scriptStatus');
    field('scriptSchema').value = '{type:"object"}';
    await field('saveScript').onclick();
    expect(status.textContent).toMatch(/^The parameters schema must be strict JSON with quoted keys\. .+/);
    await field('scriptsFile').onchange({ target: { files: [{ text: async () => '[' }] } });
    expect(status.textContent).toMatch(/^The file is not valid JSON\. .+/);
});
