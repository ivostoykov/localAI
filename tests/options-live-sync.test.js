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
${read('src/options.js')}`);
    return { document: window.document, listeners };
}

function changeDebug({ document, listeners }, oldValue, newValue) {
    listeners.forEach(listener => listener({ laiOptions: { oldValue, newValue } }, 'sync'));
}

function changeOptions(page, oldValue, newValue) {
    page.listeners.forEach(listener => listener({ laiOptions: { oldValue, newValue } }, 'sync'));
}

describe('Options page follows settings changed elsewhere', () => {
    it('checks the Debug box when /debug enables it in the sidebar', () => {
        const page = loadOptionsPage();
        page.document.getElementById('debug').checked = false;

        changeDebug(page, { debug: false }, { debug: true });

        expect(page.document.getElementById('debug').checked).toBe(true);
    });

    it('unchecks the Debug box when /nodebug disables it in the sidebar', () => {
        const page = loadOptionsPage();
        page.document.getElementById('debug').checked = true;

        changeDebug(page, { debug: true }, { debug: false });

        expect(page.document.getElementById('debug').checked).toBe(false);
    });

    it('leaves unsaved edits to other fields alone when debug flips', () => {
        const page = loadOptionsPage();
        const instructions = page.document.getElementById('systemInstructions');
        instructions.value = 'Unsaved instructions';

        changeDebug(page, { debug: false, systemInstructions: 'Stored instructions' }, { debug: true, systemInstructions: 'Stored instructions' });

        expect(instructions.value).toBe('Unsaved instructions');
    });

    it('does not touch the Debug box when debug is unchanged', () => {
        const page = loadOptionsPage();
        const debug = page.document.getElementById('debug');
        debug.checked = true;

        changeDebug(page, { debug: false, systemInstructions: 'Old' }, { debug: false, systemInstructions: 'New' });

        expect(debug.checked).toBe(true);
    });

    it('follows /unpin by unchecking the Pin sidebar box', () => {
        const page = loadOptionsPage();
        const pin = page.document.getElementById('closeOnClickOut');
        pin.checked = true;

        changeOptions(page, { closeOnClickOut: false }, { closeOnClickOut: true });

        expect(pin.checked).toBe(false);
    });

    it('follows /pin by checking the Pin sidebar box', () => {
        const page = loadOptionsPage();
        const pin = page.document.getElementById('closeOnClickOut');
        pin.checked = false;

        changeOptions(page, { closeOnClickOut: true }, { closeOnClickOut: false });

        expect(pin.checked).toBe(true);
    });

    it('leaves unsaved edits to other fields alone when pin flips', () => {
        const page = loadOptionsPage();
        const instructions = page.document.getElementById('systemInstructions');
        instructions.value = 'Unsaved instructions';

        changeOptions(page,
            { closeOnClickOut: true, systemInstructions: 'Stored instructions' },
            { closeOnClickOut: false, systemInstructions: 'Stored instructions' });

        expect(instructions.value).toBe('Unsaved instructions');
    });

    it('does not touch the Debug box when only pin changes', () => {
        const page = loadOptionsPage();
        const debug = page.document.getElementById('debug');
        debug.checked = true;

        changeOptions(page, { debug: false, closeOnClickOut: true }, { debug: false, closeOnClickOut: false });

        expect(debug.checked).toBe(true);
    });
});
