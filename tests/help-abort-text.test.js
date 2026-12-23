import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const laiMainCode = fs.readFileSync(
    path.join(__dirname, '../src/lai-main.js'),
    'utf-8'
);

const executeLaiMainCode = new Function(
    'document',
    'manifest',
    'getLineNumber',
    'chrome',
    'getShadowRoot',
    'userPredefinedCmd',
    'aiUserCommands',
    'getShadowedCommandSuffix',
    laiMainCode + '; return { laiShowSuggestions, showHelp, laiHandleStreamActions };'
);

const sidebarUiCode = fs.readFileSync(path.join(__dirname, '../src/jslib/sidebar-ui.js'), 'utf-8');
const { userPredefinedCmd: systemCommands, getShadowedCommandSuffix: shadowSuffix } =
    new Function(sidebarUiCode + '\nreturn { userPredefinedCmd, getShadowedCommandSuffix };')();

function setup({ userCommands = [], predefined = systemCommands } = {}) {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
        <div id="laiSidebar">
            <textarea id="laiUserInput"></textarea>
            <div id="laiSuggestionBox" class="invisible"></div>
            <button id="laiAbort"></button>
        </div>
        <template id="helpTemplate">
            <div id="helpPopup">
                <button class="help-close-btn"></button>
                <ul id="systemCommandList"></ul>
            </div>
        </template>
    </body></html>`);
    const { document } = dom.window;
    const chrome = { runtime: { sendMessage: () => Promise.resolve() } };
    const exports = executeLaiMainCode(
        document,
        { name: 'Local AI helper' },
        () => 'test:1',
        chrome,
        () => document,
        predefined,
        userCommands,
        shadowSuffix
    );

    return { document, ...exports };
}

describe('showHelp rendering (#101)', () => {
    it('renders help entries with a bold command name and plain description', () => {
        const { document, showHelp } = setup({ predefined: [{ commandName: 'demo', commandDescription: 'Show this help' }] });

        showHelp();

        const item = document.querySelector('#systemCommandList li');
        expect(item.firstElementChild.tagName).toBe('STRONG');
        expect(item.querySelector('strong').textContent).toBe('/demo');
        expect(item.textContent).toBe('/demo: Show this help');
    });

    it('keeps markup in a help entry as literal text', () => {
        const commandName = 'he<img src="missing.png" onerror="globalThis.__helpMarkupRan = true">lp';
        const description = 'Text <b>bold</b> <script>globalThis.__helpMarkupRan = true</script>';
        globalThis.__helpMarkupRan = false;
        const { document, showHelp } = setup({ predefined: [{ commandName, commandDescription: description }] });

        showHelp();

        const item = document.querySelector('#helpPopup li');
        expect(item.textContent).toBe(`/${commandName}: ${description}`);
        expect(item.querySelector('strong').textContent).toBe(`/${commandName}`);
        expect(item.querySelectorAll('img, script')).toHaveLength(0);
        expect(item.querySelectorAll('b')).toHaveLength(0);
        expect(globalThis.__helpMarkupRan).toBe(false);
        delete globalThis.__helpMarkupRan;
    });

    it('keeps the click interaction that inserts the command into the prompt', () => {
        const { document, showHelp } = setup({ predefined: [{ commandName: 'demo', commandDescription: 'Show this help' }] });
        document.getElementById('laiUserInput').value = 'prefix';

        showHelp();
        document.querySelector('#helpPopup li').click();

        expect(document.getElementById('laiUserInput').value).toBe('prefix /demo');
    });

    it('leaves the popup display to the stylesheet', () => {
        const { document, showHelp } = setup();

        showHelp();

        expect(document.getElementById('helpPopup').style.display).toBe('');
    });

    it('keeps the real help template list focusable and labelled, outside the close button', () => {
        const sidebarHtml = fs.readFileSync(path.join(__dirname, '../src/sidebar.html'), 'utf-8');
        const dom = new JSDOM(sidebarHtml);
        const template = dom.window.document.getElementById('helpTemplate');
        const popup = template.content.querySelector('#helpPopup');
        const list = popup.querySelector('#systemCommandList');
        const close = popup.querySelector('.help-close-btn');

        expect(list.getAttribute('tabindex')).toBe('0');
        expect(list.getAttribute('aria-label')).toBeTruthy();
        expect(list.contains(close)).toBe(false);
        expect(close.parentElement).toBe(popup);
    });

    it('suggests /clear for /cle', () => {
        const { document, laiShowSuggestions } = setup();
        laiShowSuggestions({ type: '/', filter: 'cle' });
        expect(document.querySelector('.lai-suggestion-label').textContent).toBe('/clear');
    });

    it('lists no removed placeholder entries', () => {
        const { document, showHelp } = setup();

        showHelp();

        expect(document.querySelector('#helpPopup').textContent).not.toContain('@{{');
    });

    it('lists the session slash commands and marks shadowed custom commands', () => {
        const { document, showHelp } = setup({
            userCommands: [
                { commandName: 'new', commandDescription: 'User new' },
                { commandName: 'clear', commandDescription: 'User clear' },
                { commandName: 'summary', commandDescription: 'Summarise' }
            ]
        });

        showHelp();

        const entries = [...document.querySelectorAll('#systemCommandList li')].map(li => li.textContent);
        expect(entries).toContain('/new: Start a new session (the current session stays saved)');
        expect(entries).toContain('/clear: Alias for /new');
        expect(entries).toContain('/clear: User clear (shadowed by system command)');
        expect(entries).toContain('/delete: Delete the current session and start a new one');
        expect(entries).toContain('/del: Alias for /delete');
        expect(entries).toContain('/skills: Open the Skills panel (alias /skill)');
        expect(entries).toContain('/skill: Alias for /skills');
        expect(entries).toContain('/options: Open the Options page');
        expect(entries).toContain('/option: Alias for /options');
        expect(entries).toContain('/opt: Alias for /options');
        expect(entries).toContain('/dump: Write the last raw model response to the console');
        expect(entries).toContain('/debug: Enable debug logging');
        expect(entries).toContain('/nodebug: Disable debug logging');
        expect(entries).toContain('/new: User new (shadowed by system command)');
        expect(entries.some(entry => entry.startsWith('/summary'))).toBe(false);
    });

    it('inserts the slash command from the system list into the prompt', () => {
        const { document, showHelp } = setup();

        showHelp();
        const newEntry = [...document.querySelectorAll('#systemCommandList li')]
            .find(li => li.querySelector('strong').textContent === '/new');
        newEntry.click();

        expect(document.getElementById('laiUserInput').value).toBe('/new');
    });
});

describe('abort marker rendering (#101)', () => {
    it('renders the ordinary abort marker as an element with text', () => {
        const { document, laiHandleStreamActions } = setup();
        const recipient = document.createElement('span');

        laiHandleStreamActions('Stream Aborted', recipient, '... Aborted');

        const marker = recipient.querySelector('.lai-aborted-text');
        expect(marker.tagName).toBe('SPAN');
        expect(marker.textContent).toBe('... Aborted');
    });

    it('keeps abort text markup literal and does not duplicate the marker', () => {
        const { document, laiHandleStreamActions } = setup();
        const recipient = document.createElement('span');
        const abortText = '... Aborted <img src="missing.png" onerror="globalThis.__abortMarkupRan = true">';
        globalThis.__abortMarkupRan = false;

        laiHandleStreamActions('Stream Aborted', recipient, abortText);
        laiHandleStreamActions('Stream Aborted', recipient, abortText);

        const markers = recipient.querySelectorAll('.lai-aborted-text');
        expect(markers).toHaveLength(1);
        expect(markers[0].textContent).toBe(abortText);
        expect(markers[0].children).toHaveLength(0);
        expect(recipient.querySelector('img')).toBeNull();
        expect(globalThis.__abortMarkupRan).toBe(false);
        delete globalThis.__abortMarkupRan;
    });
});
