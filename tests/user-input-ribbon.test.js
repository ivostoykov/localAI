import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pickerSource = readFileSync(resolve('src/jslib/user_input_ribbon.js'), 'utf8');
const sidebarSource = readFileSync(resolve('src/sidebar.html'), 'utf8');
const mainSource = readFileSync(resolve('src/lai-main.js'), 'utf8');
const setupPicker = new Function(
    'document',
    'getShadowRoot',
    'getRootElement',
    'closeSessionListOnOutsideClick',
    'closeAllDropDownRibbonMenus',
    'getAiUserCommands',
    'LAI_MAX_Z_INDEX',
    'popUserCommandList',
    'clearSelectedSkills',
    `
    ${mainSource.slice(mainSource.indexOf('function adjustHeight'), mainSource.indexOf('function userInputClicked'))}
    ${pickerSource}
    const userAreaContainer = document.querySelector('.lai-user-area');
    ${mainSource.match(/    const quickPromptBtn = .*\n(?:    quickPromptBtn\?\.addEventListener.*\n)+/)[0]}
    ${mainSource.match(/    shadowRoot\.addEventListener\('click', closeQuickPromptListMenu\);/)[0].replace('shadowRoot', 'document')}
    return { closeQuickPromptListMenu };
    `
);

describe('Insert Prompt picker in the sidebar iframe', () => {
    let document;
    let sidebar;
    let input;
    let popUserCommandList;
    let closeQuickPromptListMenu;
    let clearSelectedSkills;

    beforeEach(() => {
        ({ document } = new JSDOM(sidebarSource).window);
        sidebar = document.getElementById('laiSidebar');
        input = document.getElementById('laiUserInput');
        popUserCommandList = vi.fn();
        clearSelectedSkills = vi.fn();
        ({ closeQuickPromptListMenu } = setupPicker(
            document,
            () => document,
            () => sidebar,
            vi.fn(),
            vi.fn(),
            async () => [
                { commandName: 'Alpha', commandBody: 'First body' },
                { commandName: 'Beta', commandBody: 'Second body' }
            ],
            2147483647,
            popUserCommandList,
            clearSelectedSkills
        ));
    });

    async function openPicker() {
        const button = document.getElementById('quickPromptBtn');
        button.dispatchEvent(new document.defaultView.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        button.click();
        await vi.waitFor(() => expect(sidebar.querySelector('.prompt-menu:not(.invisible)')).toBeTruthy());
        return sidebar.querySelector('.prompt-menu');
    }

    it('keeps the picker open inside the sidebar after the opening click and populates the list', async () => {
        const menu = await openPicker();
        expect(menu.parentElement).toBe(sidebar);
        expect(clearSelectedSkills).not.toHaveBeenCalled();
        expect([...menu.querySelector('.dynamic-prompt-list').children].map(el => el.textContent))
            .toEqual(['Alpha', 'Beta']);
        expect(document.activeElement).toBe(menu.querySelector('.search-input'));
    });

    it('inserts the selected body and focuses the input without dispatching a send action', async () => {
        const menu = await openPicker();
        const submit = vi.fn();
        const keydown = vi.fn();
        document.addEventListener('submit', submit);
        input.addEventListener('keydown', keydown);

        menu.querySelector('.dynamic-prompt-list').lastElementChild.click();

        await vi.waitFor(() => expect(input.value).toBe('Second body'));
        expect(document.activeElement).toBe(input);
        expect(clearSelectedSkills).toHaveBeenCalledOnce();
        expect(document.querySelector('.prompt-menu')).toBeNull();
        expect(submit).not.toHaveBeenCalled();
        expect(keydown).not.toHaveBeenCalled();
    });

    it('opens the user command list from List All and dismisses a reopened picker on request', async () => {
        const menu = await openPicker();
        menu.querySelector('.bottom-cmd').click();

        expect(popUserCommandList).toHaveBeenCalledOnce();
        expect(document.querySelector('.prompt-menu')).toBeNull();

        await openPicker();
        closeQuickPromptListMenu();
        expect(document.querySelector('.prompt-menu')).toBeNull();
    });
});

describe('status bar layout (#262)', () => {
    it('keeps the toolbar or status text, the usage figures and the microphone side by side', () => {
        const { document } = new JSDOM(sidebarSource).window;
        const row = document.querySelector('.input-controls-container');
        expect(Array.from(row.children, element => element.id || element.classList[0]))
            .toEqual(['statusbar', 'laiUsage', 'mic-container']);
        expect(Array.from(row.firstElementChild.children, element => element.classList[0]))
            .toEqual(['user-input-ribbon', 'notification']);
    });
});
