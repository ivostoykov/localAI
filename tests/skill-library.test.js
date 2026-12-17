import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const read = file => readFileSync(file, 'utf8');
const storageSource = read('src/jslib/skill-library.js');
const constantsSource = read('src/jslib/constants.js');
const ribbonSource = read('src/jslib/user_input_ribbon.js');
const sidebarSource = read('src/sidebar.html');
const mainSource = read('src/lai-main.js');
const commandSource = ['adjustHeight', 'parseSessionSystemCommand', 'runSessionSystemCommand', 'checkCommandHandler']
    .map(name => mainSource.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^\\}`, 'm'))[0])
    .join('\n');
const createLibrary = new Function(
    'chrome',
    `${constantsSource}\n${storageSource}\nreturn { createSkillLibrary, validateSkill, parseSkillMarkdown, readSkillFile, skillImportByteLimit, storageSkillsKey };`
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
const { createSkillLibrary, validateSkill, parseSkillMarkdown, readSkillFile, skillImportByteLimit, storageSkillsKey } = createLibrary({ runtime: { getManifest: () => ({}) } });

beforeEach(() => {
    data = { aiUserCommands: [{ commandName: 'saved' }], aiLegacyData: [{ name: 'saved' }] };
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
        expect(data.aiLegacyData).toEqual([{ name: 'saved' }]);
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

describe('SKILL.md import parser', () => {
    it('reads name and description from frontmatter and keeps the body verbatim', () => {
        const body = '```js\n<script>alert(1)</script>\n---\nLast line  ';
        expect(parseSkillMarkdown(`---\nname: code-review\ndescription: Reviews code\n---\n${body}`)).toEqual({
            name: 'code-review',
            description: 'Reviews code',
            body
        });
    });

    it('treats a file without frontmatter as the body', () => {
        const text = '# Notes\n\n---\nname: not-frontmatter\n';
        expect(parseSkillMarkdown(text)).toEqual({ body: text });
    });

    it('ignores frontmatter without name or description', () => {
        expect(parseSkillMarkdown('---\nlicense: MIT\nallowed-tools: Read\n---\nBody')).toEqual({ body: 'Body' });
    });

    it('unescapes quoted values without rewriting them', () => {
        const text = '---\nname: "say \\"hi\\" \\\\ path"\ndescription: \'it\'\'s fine\' \n---\nBody';
        expect(parseSkillMarkdown(text)).toEqual({
            name: 'say "hi" \\ path',
            description: "it's fine",
            body: 'Body'
        });
        expect(parseSkillMarkdown('---\nname: Review Notes\ndescription: Use for drafts\n---\nBody').name)
            .toBe('Review Notes');
    });

    it('reads literal and folded block scalars with chomping indicators', () => {
        const literal = [
            '---',
            'name: block',
            'description: |-',
            '  Line one',
            '  Line two',
            '---',
            'Body'
        ].join('\n');
        expect(parseSkillMarkdown(literal).description).toBe('Line one\nLine two');

        const folded = '---\nname: block\ndescription: >\n  Folded\n  text\n\n  Second paragraph\n---\nBody';
        expect(parseSkillMarkdown(folded).description).toBe('Folded text\nSecond paragraph\n');

        const kept = '---\nname: block\ndescription: |+\n  Text\n\n---\nBody';
        expect(parseSkillMarkdown(kept).description).toBe('Text\n\n');
        expect(parseSkillMarkdown(kept).body).toBe('Body');
    });

    it('ignores extra and nested metadata keys', () => {
        const text = [
            '---',
            'name: nested',
            'description: Has metadata',
            'license: MIT',
            'allowed-tools: Read Write',
            'metadata:',
            '  author: someone',
            '  nested:',
            '    deeper: value',
            '---',
            'Body'
        ].join('\n');
        expect(parseSkillMarkdown(text)).toEqual({ name: 'nested', description: 'Has metadata', body: 'Body' });
    });

    it('handles CRLF line endings and a UTF-8 BOM', () => {
        const text = '\uFEFF---\r\nname: crlf\r\ndescription: Windows\r\n---\r\nBody\r\nline';
        expect(parseSkillMarkdown(text)).toEqual({ name: 'crlf', description: 'Windows', body: 'Body\r\nline' });
    });

    it('treats an unclosed frontmatter block as the body', () => {
        const text = '---\nname: draft\nBody without a closing line\n';
        expect(parseSkillMarkdown(text)).toEqual({ body: text });
    });

    it('preserves body bytes and drops only the newline after the closing line', () => {
        const text = '---\r\nname: bytes\r\ndescription: Exact\r\n---\r\n  \r\n```md\r\n# Heading\r\n```\r\n<!-- keep -->\r\n';
        expect(parseSkillMarkdown(text).body).toBe('  \r\n```md\r\n# Heading\r\n```\r\n<!-- keep -->\r\n');
        expect(parseSkillMarkdown('---\nname: last\n---').body).toBe('');
    });
});

describe('Skills Library sidebar', () => {
    let document;
    let showMessage;
    let hidePopups;
    let runCommand;
    let abortStreamingForSessionCommand;
    let query;
    let storageListeners;

    beforeEach(() => {
        document = new JSDOM(sidebarSource).window.document;
        query = selector => document.querySelector(selector);
        showMessage = vi.fn();
        abortStreamingForSessionCommand = vi.fn(() => {
            throw new Error('Skills commands must leave the reply streaming.');
        });
        const laiSetImg = vi.fn(img => { img.src = `img/${img.getAttribute('data-type')}.svg`; });
        storageListeners = new Set();
        const chrome = { storage: { onChanged: {
            addListener: listener => storageListeners.add(listener),
            removeListener: listener => storageListeners.delete(listener)
        } } };
        const register = new Function(
            'chrome', 'storageSkillsKey', 'skillImportByteLimit', 'readSkillFile',
            'getShadowRoot', 'createSkillLibrary', 'parseSkillMarkdown', 'laiSetImg', 'showMessage', 'abortStreamingForSessionCommand', 'laiHideSuggestions', `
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
            chrome, storageSkillsKey, skillImportByteLimit, readSkillFile,
            () => document, () => library, parseSkillMarkdown, laiSetImg, showMessage,
            abortStreamingForSessionCommand, vi.fn()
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

    function importFile(content, name = 'SKILL.md', type = 'text/markdown') {
        query('.skill-import').click();
        const input = query('input.skill-import-input');
        const view = document.defaultView;
        Object.defineProperty(input, 'files', {
            value: [new view.File([content], name, { type })],
            configurable: true
        });
        input.dispatchEvent(new view.Event('change'));
        return input;
    }

    async function waitForEditor() {
        await vi.waitFor(() => expect(query('.skill-editor').hidden).toBe(false));
    }

    it('imports a SKILL.md into the editor without saving', async () => {
        const body = '```js\n<script>alert(1)</script>\n---\nLast\n';
        await open();
        const input = importFile(`---\nname: code-review\ndescription: When reviewing code\n---\n${body}`);
        await waitForEditor();

        expect(query('#skillName').value).toBe('code-review');
        expect(query('#skillDescription').value).toBe('When reviewing code');
        expect(query('#skillBody').value).toBe(body);
        expect(input.isConnected).toBe(false);
        expect(query('input.skill-import-input')).toBeNull();
        expect(await library.list()).toEqual([]);
        expect(storage.set).not.toHaveBeenCalled();
        expect(showMessage).not.toHaveBeenCalled();
    });

    it('saves an imported SKILL.md through the create path', async () => {
        await open();
        importFile('---\nname: imported\ndescription: From a file\n---\nDo the work.\n');
        await waitForEditor();
        await save();

        expect(showMessage).toHaveBeenCalledWith('Skill saved.', 'success');
        expect(await library.list()).toEqual([
            expect.objectContaining({ name: 'imported', description: 'From a file', body: 'Do the work.\n' })
        ]);
    });

    it('reports a duplicate on save and leaves the existing skill unchanged', async () => {
        await library.create(skill);
        await open();
        importFile('---\nname: review-notes\ndescription: Duplicate\n---\nReplacement\n');
        await waitForEditor();
        await save();

        expect(showMessage).toHaveBeenCalledWith('A skill with this name already exists.', 'error');
        expect(query('.skill-editor').hidden).toBe(false);
        const entries = await library.list();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ name: 'review-notes', description: skill.description, body: skill.body });
    });

    it('stores nothing when an import is cancelled', async () => {
        await open();
        importFile('---\nname: cancelled\ndescription: Discard me\n---\nBody\n');
        await waitForEditor();
        query('.skill-cancel').click();

        expect(query('.skill-editor').hidden).toBe(true);
        expect(await library.list()).toEqual([]);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('rejects an oversized or empty SKILL.md and removes the input', async () => {
        await open();

        const oversized = importFile('a'.repeat(256 * 1024 + 1));
        expect(showMessage).toHaveBeenCalledWith('Choose a SKILL.md file no larger than 256 KiB.', 'error');
        expect(oversized.isConnected).toBe(false);
        expect(query('.skill-editor').hidden).toBe(true);

        showMessage.mockClear();
        const empty = importFile('');
        expect(showMessage).toHaveBeenCalledWith('This SKILL.md file is empty.', 'error');
        expect(empty.isConnected).toBe(false);
        expect(query('.skill-editor').hidden).toBe(true);
        expect(await library.list()).toEqual([]);
    });

    it('reports a file that cannot be read and removes the input', async () => {
        await open();
        query('.skill-import').click();
        const input = query('input.skill-import-input');
        Object.defineProperty(input, 'files', { value: [{ size: 10 }], configurable: true });
        input.dispatchEvent(new document.defaultView.Event('change'));

        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledWith(
            'The selected SKILL.md file could not be read.', 'error'
        ));
        expect(query('input.skill-import-input')).toBeNull();
        expect(query('.skill-editor').hidden).toBe(true);
    });

    it.each(['/skills', '/skill', '/SKILLS', '  /skill  '])('opens Skills for %j without entering the stream abort path', async command => {
        const input = query('#laiUserInput');
        input.value = command;

        expect(await runCommand(input)).toBe(true);
        expect(input.value).toBe('');
        expect(query('#skillLibrary')).toBeTruthy();
        expect(abortStreamingForSessionCommand).not.toHaveBeenCalled();
    });

    it('labels each pictogram and disables the creation buttons while the editor is open', async () => {
        await library.create(skill);
        await open();

        for (const [selector, icon, label, title = label] of [
            ['.skill-new', '➕', 'New skill'],
            ['.skill-close', '✖', 'Close Skills'],
            ['.skill-edit', '✏️', 'View or edit review-notes'],
            ['.skill-delete', '🗑️', 'Delete review-notes'],
            ['.skill-confirm-delete', '✓', 'Confirm delete skill', 'Delete skill'],
            ['.skill-cancel-delete', '✗', 'Cancel delete skill', 'Cancel'],
            ['.skill-editor button[type="submit"]', '💾', 'Save skill'],
            ['.skill-cancel', '↩', 'Cancel editing']
        ]) {
            const button = query(selector);
            expect(button.textContent).toBe(icon);
            expect(button.title).toBe(title);
            expect(button.getAttribute('aria-label')).toBe(label);
        }

        const newButton = query('#skillLibrary header .skill-new');
        const importButton = query('#skillLibrary header .skill-import');
        expect(query('#skillLibrary header .skill-close')).toBeTruthy();
        expect(importButton.title).toBe('Import SKILL.md');
        expect(importButton.getAttribute('aria-label')).toBe('Import SKILL.md');
        expect(importButton.textContent.trim()).toBe('');
        const importImage = importButton.querySelector('img');
        expect(importImage.getAttribute('alt')).toBe('Import');
        expect(importImage.getAttribute('data-type')).toBe('import');
        expect(importImage.getAttribute('src')).toBe('img/import.svg');
        expect(newButton.disabled).toBe(false);
        expect(importButton.disabled).toBe(false);
        query('.skill-edit').click();
        query('#skillBody').value = 'Unsaved edits';
        expect(newButton.disabled).toBe(true);
        expect(importButton.disabled).toBe(true);
        newButton.click();
        expect(query('#skillBody').value).toBe('Unsaved edits');
        query('.skill-cancel').click();
        expect(newButton.disabled).toBe(false);
        expect(importButton.disabled).toBe(false);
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
        expect(query('.skill-empty').textContent).toBe('No skills yet. Select ➕ to add one.');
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
        expect(query('.skill-list img')).toBeNull();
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

    it('updates the open panel when Options changes skills and removes the listener on close', async () => {
        const listenersAtLoad = storageListeners.size;
        await open();
        await library.create(skill);
        for (const listener of storageListeners) {
            listener({ [storageSkillsKey]: { newValue: await library.list() } }, 'local');
        }
        await vi.waitFor(() => expect(query('.skill-name')?.textContent).toBe(skill.name));
        query('.skill-close').click();
        expect(storageListeners.size).toBe(listenersAtLoad);
    });

    it('puts the name, actions and confirmation on the same line above the description', async () => {
        await library.create(skill);
        await open();

        const head = query('.skill-row-head');
        expect(head.contains(query('.skill-name'))).toBe(true);
        expect(head.contains(query('.skill-list .skill-actions'))).toBe(true);
        expect(head.contains(query('.skill-confirmation'))).toBe(true);
        expect(head.nextElementSibling).toBe(query('.skill-description'));
    });

    it('closes the confirmation and focuses Delete on Escape while keeping the panel open', async () => {
        await library.create(skill);
        await open();
        query('.skill-delete').click();

        pressEscape(query('.skill-confirm-delete'));

        expect(query('.skill-confirmation').hidden).toBe(true);
        expect(query('#skillLibrary')).toBeTruthy();
        expect(document.activeElement).toBe(query('.skill-delete'));
    });

    it('opens only one confirmation and dismisses it on a click outside its row', async () => {
        await library.create(skill);
        await library.create({ ...skill, name: 'another-skill' });
        await open();

        const [first, second] = query('.skill-list').children;
        first.querySelector('.skill-delete').click();
        second.querySelector('.skill-delete').click();

        expect(first.querySelector('.skill-confirmation').hidden).toBe(true);
        expect(second.querySelector('.skill-confirmation').hidden).toBe(false);
        second.querySelector('.skill-description').click();
        expect(second.querySelector('.skill-confirmation').hidden).toBe(false);
        first.querySelector('.skill-description').click();
        expect(second.querySelector('.skill-confirmation').hidden).toBe(true);
        expect(document.activeElement).toBe(second.querySelector('.skill-delete'));
    });

    it('deletes only after confirmation', async () => {
        await library.create(skill);
        await open();
        query('.skill-delete').click();
        expect(query('.skill-confirmation').hidden).toBe(false);
        query('.skill-cancel-delete').click();
        expect(query('.skill-confirmation').hidden).toBe(true);
        expect(document.activeElement).toBe(query('.skill-delete'));
        expect(await library.list()).toHaveLength(1);
        query('.skill-delete').click();
        query('.skill-confirm-delete').click();
        await waitForPanel();
        expect(showMessage).toHaveBeenCalledWith('Skill deleted.', 'success');
        expect(query('.skill-empty').hidden).toBe(false);
        expect(await library.list()).toEqual([]);
    });
});
