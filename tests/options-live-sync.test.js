import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { fakeBrowser } from '@webext-core/fake-browser';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');

function loadOptionsPage() {
    const dom = new JSDOM(read('src/options.html'), { runScripts: 'outside-only' });
    const { window } = dom;
    const listeners = [];
    window.chrome = {
        runtime: { getManifest: () => ({ name: 'Local AI helper', version: '1.34.5' }) },
        storage: {
            ...fakeBrowser.storage,
            onChanged: { addListener: listener => listeners.push(listener) }
        }
    };
    window.eval(`${read('src/jslib/constants.js')}
${read('src/jslib/skill-library.js')}
${read('src/options-skills.js')}
${read('src/jslib/external-tools-deprecation.js')}
${read('src/options.js')}`);
    return { document: window.document, listeners };
}

describe('Options page follows settings changed elsewhere', () => {
    it('checks the Debug box when /debug enables it in the sidebar', () => {
        const { document, listeners } = loadOptionsPage();
        const debug = document.getElementById('debug');
        debug.checked = false;

        listeners.forEach(listener => listener({ laiOptions: { oldValue: { debug: false }, newValue: { debug: true } } }, 'sync'));

        expect(debug.checked).toBe(true);
    });

    it('unchecks the Debug box when /nodebug disables it in the sidebar', () => {
        const { document, listeners } = loadOptionsPage();
        const debug = document.getElementById('debug');
        debug.checked = true;

        listeners.forEach(listener => listener({ laiOptions: { oldValue: { debug: true }, newValue: { debug: false } } }, 'sync'));

        expect(debug.checked).toBe(false);
    });

    it('ignores changes outside the sync options', () => {
        const { document, listeners } = loadOptionsPage();
        const debug = document.getElementById('debug');
        debug.checked = false;

        listeners.forEach(listener => listener({ laiOptions: { newValue: { debug: true } } }, 'local'));

        expect(debug.checked).toBe(false);
    });
});
