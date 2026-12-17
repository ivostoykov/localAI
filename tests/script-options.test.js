import { readFileSync } from 'node:fs';
import { vi, it, expect } from 'vitest';

const read = file => readFileSync('src/' + file, 'utf8');
const lib = read('jslib/user-scripts.js');
const options = read('options-scripts.js').split("document.addEventListener('DOMContentLoaded'")[0];

async function editor(protocol) {
    document.body.innerHTML = read('options.html').split('<body>')[1].split('</body>')[0];
    const data = { scriptLog: [{ time: new Date().toISOString(), name: 'Foo', outcome: 'success' }] };
    const storage = {
        local: { get: async () => structuredClone(data), set: async patch => Object.assign(data, patch) },
        session: { set: vi.fn() }, onChanged: { addListener: vi.fn() }
    };
    const chrome = { runtime: { getURL: () => protocol + '://abc/' }, storage,
        permissions: { request: vi.fn(async () => true), contains: async () => true },
        userScripts: { execute: vi.fn() } };
    const download = vi.fn();
    const locks = { request: (_, fn) => fn() };
    await new Function('chrome', 'navigator', 'downloadJson', lib + '\n' + options +
        '\nreturn attachOptionsScripts();')(chrome, { locks }, download);
    return { data, chrome, download };
}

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
    const source = read('options.js').match(/async function saveSettings\([\s\S]*?\n}\n/)[0];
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
