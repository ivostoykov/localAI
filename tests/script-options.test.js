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
