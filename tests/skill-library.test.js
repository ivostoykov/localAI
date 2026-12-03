import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const read = file => readFileSync(file, 'utf8');
const storageSource = read('src/jslib/skill-library.js');
const constantsSource = read('src/jslib/constants.js');
const ribbonSource = read('src/jslib/user_input_ribbon.js');
const sidebarSource = read('src/sidebar.html');
const mainSource = read('src/lai-main.js');
const commandSource = ['parseSessionSystemCommand', 'runSessionSystemCommand', 'checkCommandHandler']
    .map(name => mainSource.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^\\}`, 'm'))[0])
    .join('\n');
const createLibrary = new Function(
    'chrome',
    `${constantsSource}\n${storageSource}\nreturn { createSkillLibrary, validateSkill };`
);
const skill = {
    name: 'review-notes',
    description: 'Review notes',
    body: '  ---\r\nname: text\r\n---\r\n`code`\r\n<script>alert(1)</script>  '
};

let data;
let storage;
let locks;
let library;
const { createSkillLibrary, validateSkill } = createLibrary({ runtime: { getManifest: () => ({}) } });

beforeEach(() => {
    data = { aiUserCommands: [{ commandName: 'saved' }], aiTools: [{ name: 'saved' }] };
    storage = {
        get: vi.fn(async key => ({ [key]: structuredClone(data[key]) })),
        set: vi.fn(async entries => Object.assign(data, structuredClone(entries)))
    };
    let pending = Promise.resolve();
    locks = {
        request: vi.fn((name, callback) => {
            const next = pending.then(callback);
            pending = next.catch(() => {});
            return next;
        })
    };
    library = createSkillLibrary(storage, locks);
});

describe('Skills Library storage', () => {
    it('creates, lists, looks up, renames, updates and deletes skills without changing other collections', async () => {
        expect(await library.list()).toEqual([]);
        const entry = await library.create({ ...skill, name: ' review-notes ', description: ' Review notes ' });
        expect(entry).toEqual({ ...skill, createdAt: expect.any(String), updatedAt: expect.any(String) });
        expect(new Date(entry.createdAt).toISOString()).toBe(entry.createdAt);
        expect(await library.list()).toEqual([entry]);
        expect(await library.get(' REVIEW-NOTES ')).toEqual(entry);

        const updated = await library.update(skill.name, { ...skill, name: 'revised' });
        expect(updated).toMatchObject({ name: 'revised', body: skill.body, createdAt: entry.createdAt });
        expect(await library.get(skill.name)).toBeUndefined();
        await library.delete('revised');
        expect(await library.list()).toEqual([]);
        expect(data.aiUserCommands).toEqual([{ commandName: 'saved' }]);
        expect(data.aiTools).toEqual([{ name: 'saved' }]);
        expect(storage.get.mock.calls.every(([key]) => key === 'aiSkills')).toBe(true);
        expect(storage.set.mock.calls.every(([entries]) => Object.keys(entries).join() === 'aiSkills')).toBe(true);
    });

    it.each([
        [{ name: undefined }, 'Enter a skill name.'],
        [{ name: 123 }, 'Enter a skill name.'],
        [{ name: ' ' }, 'Enter a skill name.'],
        [{ name: 'Review' }, 'Use up to 64 lowercase letters, digits and single hyphens between words.'],
        [{ name: '-review' }, 'Use up to 64 lowercase letters, digits and single hyphens between words.'],
        [{ name: 'review-' }, 'Use up to 64 lowercase letters, digits and single hyphens between words.'],
        [{ name: 'review--notes' }, 'Use up to 64 lowercase letters, digits and single hyphens between words.'],
        [{ name: 'a'.repeat(65) }, 'Use up to 64 lowercase letters, digits and single hyphens between words.'],
        [{ description: 123 }, 'Enter a skill description.'],
        [{ description: ' ' }, 'Enter a skill description.'],
        [{ description: 'a'.repeat(1025) }, 'Use no more than 1024 characters for the description.'],
        [{ body: 123 }, 'Enter the skill instructions.'],
        [{ body: '\n ' }, 'Enter the skill instructions.']
    ])('reports a specific validation error for %j', async (changes, message) => {
        const input = { ...skill, ...changes };
        expect(validateSkill(input)).toBe(message);
        await expect(library.create(input)).rejects.toThrow(message);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it.each([
        [{}, 'Enter a skill name.'],
        [{ name: 'x' }, 'Enter a skill description.'],
        [{ name: 'x', description: 'When relevant' }, 'Enter the skill instructions.']
    ])('validates partial imported skills %j', async (input, message) => {
        expect(validateSkill(input)).toBe(message);
        await expect(library.create(input)).rejects.toThrow(message);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('returns undefined for a non-string lookup without reading storage', async () => {
        expect(await library.get(null)).toBeUndefined();
        expect(await library.get(123)).toBeUndefined();
        expect(storage.get).not.toHaveBeenCalled();
    });

    it('detects case-insensitive duplicates and rejects a conflicting rename', async () => {
        data.aiSkills = [{ ...skill, name: skill.name.toUpperCase() }];
        await expect(library.create(skill)).rejects.toThrow('A skill with this name already exists.');
        await library.create({ ...skill, name: 'another' });
        await expect(library.update('another', skill)).rejects.toThrow('A skill with this name already exists.');
        expect(await library.get('another')).toBeDefined();
    });

    it('preserves both writes from concurrent library instances', async () => {
        const other = createSkillLibrary(storage, locks);
        await Promise.all([library.create(skill), other.create({ ...skill, name: 'second' })]);
        expect((await library.list()).map(entry => entry.name)).toEqual([skill.name, 'second']);
    });
});

describe('Skills Library sidebar', () => {
    let document;
    let showMessage;
    let hidePopups;
    let runCommand;
    let abortStreamingForSessionCommand;
    let query;

    beforeEach(() => {
        document = new JSDOM(sidebarSource).window.document;
        query = selector => document.querySelector(selector);
        showMessage = vi.fn();
        abortStreamingForSessionCommand = vi.fn(() => {
            throw new Error('Skills commands must leave the reply streaming.');
        });
        const register = new Function(
            'getShadowRoot', 'createSkillLibrary', 'showMessage', 'abortStreamingForSessionCommand', 'laiHideSuggestions', `
            ${commandSource}
            ${ribbonSource}
            const userAreaContainer = getShadowRoot().querySelector('.lai-user-area');
            ${mainSource.match(/    const libraryBtn = .*\n(?:    libraryBtn\?\.addEventListener.*\n)+/)[0]}
            ${mainSource.match(/^function userInputBlurred\(e\) \{[\s\S]*?^\}/m)[0]}
            ${mainSource.match(/^function hidePopups\(e\) \{[\s\S]*?^\}/m)[0]}
            getShadowRoot().querySelector('#laiUserInput').addEventListener('blur', userInputBlurred);
            return { hidePopups, runCommand: checkCommandHandler };
        `);
        ({ hidePopups, runCommand } = register(
            () => document, () => library, showMessage, abortStreamingForSessionCommand, vi.fn()
        ));
    });

    async function open() {
        query('#libraryBtn').click();
        await waitForPanel();
    }

    async function waitForPanel() {
        await vi.waitFor(() => expect(query('#skillLibrary')?.inert).toBe(false));
    }

    function enter(name, description, body) {
        const input = query('#skillName');
        input.value = name;
        input.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
        query('#skillDescription').value = description;
        query('#skillBody').value = body;
    }

    async function save() {
        query('.skill-editor button[type="submit"]').click();
        await waitForPanel();
    }

    it.each(['/skills', '/skill', '/SKILLS', '  /skill  '])('opens Skills for %j without entering the stream abort path', async command => {
        const input = query('#laiUserInput');
        input.value = command;

        expect(await runCommand(input)).toBe(true);
        expect(input.value).toBe('');
        expect(query('#skillLibrary')).toBeTruthy();
        expect(abortStreamingForSessionCommand).not.toHaveBeenCalled();
    });

    it('labels each pictogram and disables New while the editor is open', async () => {
        await library.create(skill);
        await open();

        for (const [selector, icon, label] of [
            ['.skill-new', '➕', 'New skill'],
            ['.skill-close', '✖', 'Close Skills'],
            ['.skill-edit', '✏️', 'View or edit review-notes'],
            ['.skill-delete', '🗑️', 'Delete review-notes'],
            ['.skill-confirm-delete', '✔', 'Confirm delete'],
            ['.skill-cancel-delete', '✖', 'Cancel delete'],
            ['.skill-editor button[type="submit"]', '💾', 'Save skill'],
            ['.skill-cancel', '↩', 'Cancel editing']
        ]) {
            const button = query(selector);
            expect(button.textContent).toBe(icon);
            expect(button.title).toBe(label);
            expect(button.getAttribute('aria-label')).toBe(label);
        }

        const newButton = query('#skillLibrary header .skill-new');
        expect(query('#skillLibrary header .skill-close')).toBeTruthy();
        expect(newButton.disabled).toBe(false);
        query('.skill-edit').click();
        query('#skillBody').value = 'Unsaved edits';
        expect(newButton.disabled).toBe(true);
        newButton.click();
        expect(query('#skillBody').value).toBe('Unsaved edits');
        query('.skill-cancel').click();
        expect(newButton.disabled).toBe(false);
    });

    it('keeps focus on the prompt during mousedown, then opens Skills on click', async () => {
        const input = query('#laiUserInput');
        input.focus();
        const button = query('#libraryBtn');
        const event = new document.defaultView.MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            composed: true
        });
        button.querySelector('img').dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(input);
        expect(query('#skillLibrary')).toBeNull();

        await open();
        expect(document.activeElement).toBe(query('#skillLibrary'));
    });

    it('allows the Skills editor to take focus after the prompt blurs', async () => {
        query('#laiUserInput').focus();
        const ribbon = query('.user-input-ribbon');
        ribbon.classList.remove('invisible');

        await open();
        expect(ribbon.classList.contains('invisible')).toBe(true);
        hidePopups();
        query('.skill-new').click();
        expect(document.activeElement).toBe(query('#skillName'));
        for (const selector of ['#skillDescription', '#skillBody']) {
            query(selector).focus();
            expect(document.activeElement).toBe(query(selector));
        }

        expect(query('.skill-editor').hidden).toBe(false);
    });

    it('opens the empty panel, creates a skill and reloads it when reopened', async () => {
        await open();
        expect(query('#libraryBtn').title).toBe('Skills');
        expect(query('#skillLibrary').getAttribute('aria-label')).toBe('Skills');
        expect(query('.skill-empty').hidden).toBe(false);
        expect(query('.skill-empty').textContent).toBe('No skills yet. Select New to add one.');
        query('.skill-new').click();
        enter('Review NOTES', 'When reviewing\nUse for drafts.', 'Read first.');
        await save();
        expect(showMessage).toHaveBeenCalledWith('Skill saved.', 'success');
        expect(query('.skill-name').textContent).toBe('review-notes');
        expect(query('.skill-empty').hidden).toBe(true);

        query('.skill-close').click();
        expect(query('#skillLibrary')).toBeNull();
        await open();
        expect(query('.skill-description').textContent).toBe('When reviewing\nUse for drafts.');
    });

    it('shows a duplicate error and lets the user cancel', async () => {
        await library.create(skill);
        await open();
        query('.skill-new').click();
        enter('Review Notes', 'Duplicate', 'Another body');
        await save();
        expect(showMessage).toHaveBeenCalledWith('A skill with this name already exists.', 'error');
        expect(query('.skill-editor').hidden).toBe(false);
        query('.skill-cancel').click();
        expect(query('.skill-editor').hidden).toBe(true);
        expect(await library.list()).toHaveLength(1);
    });

    it('uses text for descriptions and bodies and retains original line endings on rename', async () => {
        const markup = '<img src=x onerror=alert(1)>';
        const body = `${markup}\r\nSecond line`;
        await library.create({ ...skill, description: markup, body });
        await open();
        expect(query('.skill-description').textContent).toBe(markup);
        query('.skill-edit').click();
        expect(query('#skillBody').value).toBe(`${markup}\nSecond line`);
        expect(query('#skillLibrary img')).toBeNull();
        query('#skillName').value = 'renamed';
        await save();
        expect((await library.get('renamed')).body).toBe(body);
    });

    function pressEscape(target) {
        const event = new document.defaultView.KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
            composed: true
        });
        target.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
    }

    it('cancels the editor and discards changes on Escape', async () => {
        await open();
        query('.skill-new').click();
        enter('draft', 'Draft skill', 'Unsaved instructions');

        pressEscape(query('#skillBody'));

        expect(query('.skill-editor').hidden).toBe(true);
        expect(query('.skill-catalogue').hidden).toBe(false);
        expect(document.activeElement).toBe(query('.skill-new'));
        expect(await library.list()).toEqual([]);
        query('.skill-new').click();
        expect(query('#skillBody').value).toBe('');
    });

    it('closes the catalogue and restores focus on Escape', async () => {
        await open();
        pressEscape(query('.skill-new'));
        expect(query('#skillLibrary')).toBeNull();
        expect(document.activeElement).toBe(query('#libraryBtn'));
    });

    it('deletes only after confirmation', async () => {
        await library.create(skill);
        await open();
        query('.skill-delete').click();
        expect(query('.skill-confirmation').hidden).toBe(false);
        query('.skill-cancel-delete').click();
        expect(await library.list()).toHaveLength(1);
        query('.skill-delete').click();
        query('.skill-confirm-delete').click();
        await waitForPanel();
        expect(showMessage).toHaveBeenCalledWith('Skill deleted.', 'success');
        expect(query('.skill-empty').hidden).toBe(false);
        expect(await library.list()).toEqual([]);
    });
});
