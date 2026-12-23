import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mainSource = readFileSync('src/lai-main.js', 'utf8');
const sidebarSource = readFileSync('src/sidebar.html', 'utf8');
const ribbonSource = readFileSync('src/jslib/user_input_ribbon.js', 'utf8');
const bindings = mainSource.match(/^(?:const selectedSkillNames|let composerSkills|let composerScriptsRequest|let composerSuggestionsDismissed|let attachedRecipeResultId).*$/gm).join('\n');
const functions = [
    'adjustHeight',
    'refreshComposerScriptSuggestions', 'loadComposerScripts',
    'loadComposerSkills', 'onComposerSkillsChanged', 'clearSelectedSkills', 'retainSelectedSkills',
    'laiGetActiveTrigger', 'laiInsertSuggestionSuffix', 'laiShowSuggestions', 'laiHideSuggestions',
    'laiMoveSuggestionSelection', 'laiConfirmSuggestion', 'laiUpdateSuggestions', 'onSuggestionBoxKeyDown',
    'onPromptTextAreaKeyDown', 'queryAI', 'createNewSessionClicked'
];
const extract = (source, name) =>
    source.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^\\}`, 'm'))[0];
const code = functions.map(name => extract(mainSource, name)).join('\n');
const loadComposer = new Function('deps', `
    with (deps) {
        ${bindings}
        ${code}
        ${extract(ribbonSource, 'eraseUserInputArea')}
        return {
            loadComposerScripts, loadComposerSkills, onComposerSkillsChanged, laiGetActiveTrigger,
            laiUpdateSuggestions, onPromptTextAreaKeyDown, createNewSessionClicked, eraseUserInputArea
        };
    }
`);

const skills = [
    { name: 'quality-check', description: 'Check the draft' },
    { name: 'draft-review', description: 'Review a draft\n before sending' },
    { name: 'abstract', description: 'Write a summary' }
];

describe('composer suggestions', () => {
    let document;
    let input;
    let box;
    let api;
    let sendMessage;
    let list;
    let checkCommandHandler;

    beforeEach(async () => {
        ({ document } = new JSDOM(sidebarSource).window);
        input = document.getElementById('laiUserInput');
        box = document.getElementById('laiSuggestionBox');
        document.defaultView.HTMLElement.prototype.scrollIntoView = vi.fn();
        sendMessage = vi.fn(async () => ({ status: 'success' }));
        list = vi.fn(async () => skills);
        checkCommandHandler = vi.fn(async input => input.value.startsWith('/'));
        api = loadComposer({
            document,
            composerScripts: [{ name: 'headings' }, { name: 'Help' }],
            userPredefinedCmd: [{ commandName: 'script' }, { commandName: 'new' }],
            aiUserCommands: [{ commandName: 'rewrite' }],
            getShadowedCommandSuffix: () => '',
            Event: document.defaultView.Event,
            chrome: { runtime: { sendMessage } },
            getShadowRoot: () => document,
            createSkillLibrary: () => ({ list }),
            storageSkillsKey: 'aiSkills',
            isAskingForHelp: () => false,
            checkCommandHandler,
            sidebarActionAllowed: () => true,
            renderUserPromptCard: vi.fn(),
            addInputCardToUIChatHistory: vi.fn(),
            hideUserInputRibbon: vi.fn(),
            showMessage: vi.fn(),
            clearAttachments: vi.fn(),
            checkExtensionState: () => true,
            getOptions: async () => ({ aiUrl: 'http://localhost:11434/api/chat' }),
            getModelModifiers: () => undefined,
            getCurrentSystemInstructions: () => '',
            getOrCreateActiveSessionId: async () => 'session-1',
            reportTabBinding: vi.fn(),
            updateStatusBar: vi.fn(),
            resetStatusbar: vi.fn(),
            setTimeout: vi.fn(),
            deleteActiveSessionId: vi.fn(),
            userScrolled: false,
            activeStreamRequestId: null,
            activeStreamSeq: 0,
            streamResyncInFlight: false
        });
        input.addEventListener('input', () => api.laiUpdateSuggestions(input));
        await api.loadComposerSkills();
    });

    function type(text, caret = text.length) {
        input.value = text;
        input.setSelectionRange(caret, caret);
        input.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    }

    async function key(key, overrides = {}) {
        const event = {
            key,
            code: key,
            ...overrides,
            target: input,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            stopImmediatePropagation: vi.fn()
        };
        await api.onPromptTextAreaKeyDown(event);
        return event;
    }

    const labels = () => [...box.querySelectorAll('.lai-suggestion-label')].map(label => label.textContent);
    const sent = () => sendMessage.mock.lastCall[0];

    it.each([
        ['/', '/new'],
        ['!', '!Help '],
        ['/script ', '/script Help '],
        ['$', '$draft-review '],
        ['/rew', '/rewrite'],
        ['/new', '/new']
    ])('confirms %j with Enter before handling the prompt', async (text, completed) => {
        type(text);
        if (labels().length > 1) { await key('ArrowDown'); }
        expect((await key('Enter')).preventDefault).toHaveBeenCalledOnce();
        expect(input.value).toBe(completed);
        expect(box.classList.contains('invisible')).toBe(true);
        expect(checkCommandHandler).not.toHaveBeenCalled();
        expect(sendMessage).not.toHaveBeenCalled();

        await key('Enter');
        expect(checkCommandHandler).toHaveBeenCalledOnce();
        if (completed.startsWith('/')) {
            expect(sendMessage).not.toHaveBeenCalled();
        } else {
            expect(sent()).toMatchObject({
                action: 'fetchData',
                data: { userInput: completed.trim() },
                selectedSkills: text === '$' ? ['draft-review'] : []
            });
        }
    });

    it('consumes Enter when the skill filter has changed', async () => {
        type('$dra');
        input.value = '$other';
        expect((await key('Enter')).preventDefault).toHaveBeenCalledOnce();
        expect(input.value).toBe('$other');
        expect(box.classList.contains('invisible')).toBe(true);
        expect(checkCommandHandler).not.toHaveBeenCalled();
        expect(sendMessage).not.toHaveBeenCalled();
    });

    it.each([{ shiftKey: true }, { code: 'NumpadEnter' }])('leaves newline entry to the browser for %j', async overrides => {
        type('$dra');
        expect((await key('Enter', overrides)).preventDefault).not.toHaveBeenCalled();
        expect(input.value).toBe('$dra');
        expect(checkCommandHandler).not.toHaveBeenCalled();
        expect(sendMessage).not.toHaveBeenCalled();
    });

    it.each([
        ['/script ', ['headings', 'Help']],
        ['/script he', ['headings']],
        ['/script !', ['headings', 'Help']],
        ['/script !he', ['headings']]
    ])('completes %j with a plain script name', async (text, expected) => {
        type(text);
        expect(labels()).toEqual(expected);
        await key('Tab');
        expect(input.value).toBe('/script headings ');
    });

    it('keeps slash commands and ordinary script mentions distinct', async () => {
        type('/script');
        expect(labels()).toEqual(['/script']);
        type('please run /script !he');
        expect(labels()).toEqual(['!headings']);
        await key('Tab');
        expect(input.value).toBe('please run /script !headings ');
    });

    it.each(['!x', '/x', '$x', '\n!he', '\n/script', '\n$dra'])('suppresses suggestions in parameters containing %j', text => {
        type('  /script he');
        expect(labels()).toEqual(['headings']);
        type('  /script headings {"a":"' + text);
        expect(api.laiGetActiveTrigger(input)).toBeNull();
        expect(box.classList.contains('invisible')).toBe(true);
    });

    it.each([
        ['$', ''],
        ['ok $dra', 'dra'],
        ['one\n$DRAFT-r', 'DRAFT-r'],
        ['a$b', null],
        ['${PATH}', null],
        ['$5', '5'],
        ['$HOME', 'HOME'],
        ['@', null],
        ['@{', null],
        ['@{{page}}', null]
    ])('detects the trigger and initial matches for %j', (text, filter) => {
        type(text);
        expect(api.laiGetActiveTrigger(input)).toEqual(filter === null ? null : { type: '$', filter });
        if (filter === null || filter === '5' || filter === 'HOME') {
            expect(box.classList.contains('invisible')).toBe(true);
        }
    });

    it('sends a typed placeholder to the request unchanged', async () => {
        type('Summarise @{{page}}');
        await key('Enter');

        expect(sent()).toMatchObject({ action: 'fetchData', data: { userInput: 'Summarise @{{page}}' } });
    });

    it.each(['!', '/script '])('lists background scripts for %j without sidebar userScripts APIs', async trigger => {
        sendMessage.mockResolvedValueOnce({
            scripts: [
                { name: 'alpha', description: 'First script' },
                { name: 'beta', description: 'Second script' }
            ]
        });

        await api.loadComposerScripts();
        type(trigger);

        expect(sendMessage).toHaveBeenCalledWith({ action: 'listUserScripts' });
        expect(labels()).toEqual(trigger === '!' ? ['!alpha', '!beta'] : ['alpha', 'beta']);
    });

    it('refreshes open script suggestions when a list arrives', async () => {
        let resolve;
        sendMessage.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        input.focus();
        type('!');

        const pending = api.loadComposerScripts();
        resolve({ scripts: [{ name: 'fresh', description: 'Fresh script' }] });
        await pending;

        expect(labels()).toEqual(['!fresh']);
    });

    it.each([
        ['error response', () => Promise.resolve({ error: 'Unconfirmed sidebar.' })],
        ['rejected message', () => Promise.reject(new Error('no receiver'))]
    ])('clears the script list on a %s', async (_, reply) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            sendMessage.mockImplementationOnce(reply);

            await api.loadComposerScripts();
            type('!');

            expect(box.classList.contains('invisible')).toBe(true);
            expect(labels()).toEqual([]);
            expect(warn).toHaveBeenCalledWith('Failed to load scripts for the composer.', expect.any(Error));
        } finally {
            warn.mockRestore();
        }
    });

    it('ignores a stale script list answer', async () => {
        let resolveOld, resolveNew;
        sendMessage
            .mockImplementationOnce(() => new Promise(done => { resolveOld = done; }))
            .mockImplementationOnce(() => new Promise(done => { resolveNew = done; }));

        const old = api.loadComposerScripts();
        const latest = api.loadComposerScripts();
        resolveNew({ scripts: [{ name: 'new', description: 'New script' }] });
        await latest;
        resolveOld({ scripts: [{ name: 'old', description: 'Old script' }] });
        await old;

        type('!');
        expect(labels()).toEqual(['!new']);
    });

    it.each(['/new', '!he', '/script he'])('keeps %j confirmed when scripts arrive late', async text => {
        let resolve;
        sendMessage.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        input.focus();
        type(text);
        const pending = api.loadComposerScripts();
        await key('Enter');
        resolve({ scripts: [{ name: 'headings' }] });
        await pending;

        expect(box.classList.contains('invisible')).toBe(true);
        expect(checkCommandHandler).not.toHaveBeenCalled();
        await key('Enter');
        expect(checkCommandHandler).toHaveBeenCalledOnce();
    });

    it('does not reopen script suggestions closed with Esc when the list arrives', async () => {
        let resolve;
        sendMessage.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        input.focus();
        type('!');
        await key('Escape');
        expect(box.classList.contains('invisible')).toBe(true);

        const pending = api.loadComposerScripts();
        resolve({ scripts: [{ name: 'fresh', description: 'Fresh script' }] });
        await pending;

        expect(box.classList.contains('invisible')).toBe(true);
        expect(labels()).toEqual([]);
    });

    it('re-filters synchronously by prefix, name and description without rereading storage', () => {
        type('$');
        expect(labels()).toEqual(['$quality-check', '$draft-review', '$abstract']);
        type('$DRA');
        expect(labels()).toEqual(['$draft-review', '$quality-check']);
        expect(box.querySelector('.lai-suggestion-desc').textContent).toBe('Review a draft before sending');
        type('$view');
        expect(labels()).toEqual(['$draft-review']);
        type('$summary');
        expect(labels()).toEqual(['$abstract']);
        expect(list).toHaveBeenCalledOnce();
    });

    it('refreshes the cache from local storage notifications', () => {
        input.focus();
        type('$');
        const changes = { aiSkills: { newValue: [{ name: 'proofread', description: 'Find typos' }] } };
        api.onComposerSkillsChanged(changes, 'sync');
        expect(labels()).toHaveLength(3);
        api.onComposerSkillsChanged(changes, 'local');
        expect(labels()).toEqual(['$proofread']);
        type('$pro');
        expect(labels()).toEqual(['$proofread']);
        expect(list).toHaveBeenCalledOnce();
    });

    it('uses arrows and Tab to confirm, preserving text on both sides of the caret', async () => {
        const prefix = 'Please $dra';
        type(`${prefix}before sending`, prefix.length);

        await key('ArrowDown');
        expect(box.querySelector('.active .lai-suggestion-label').textContent).toBe('$quality-check');
        expect((await key('Tab')).preventDefault).toHaveBeenCalledOnce();
        expect(input.value).toBe('Please $quality-check before sending');
        expect(input.selectionStart).toBe('Please $quality-check '.length);
        await key('Enter');

        expect(sent()).toMatchObject({
            action: 'fetchData',
            data: { userInput: 'Please $quality-check before sending' },
            selectedSkills: ['quality-check']
        });
        type('Next $quality-check');
        await key('Escape');
        await key('Enter');
        expect(sent().selectedSkills).toEqual([]);
    });

    it('replaces a description match with the full name and deduplicates confirmations', async () => {
        type('$summary');
        await key('Tab');
        type(`${input.value}$summary`);
        await key('Tab');
        await key('Enter');
        expect(sent()).toMatchObject({
            data: { userInput: '$abstract $abstract' },
            selectedSkills: ['abstract']
        });
    });

    it('drops a selection when the token is removed or extended', async () => {
        type('$dra');
        await key('Tab');
        type('$draft-review-extra');
        await key('Enter');
        expect(sent().selectedSkills).toEqual([]);

        type('$dra');
        await key('Tab');
        type('');
        type('$draft-review');
        await key('Escape');
        await key('Enter');
        expect(sent().selectedSkills).toEqual([]);
    });

    it('leaves dismissed suggestions, pasted tokens and ordinary dollar text unselected', async () => {
        const text = '$draft-review $5 $1,000 $HOME ${PATH}';
        type(text, '$draft-review'.length);
        expect(labels()).toEqual(['$draft-review']);
        expect((await key('Escape')).preventDefault).toHaveBeenCalledOnce();
        expect(box.classList.contains('invisible')).toBe(true);
        await key('Enter');

        expect(sent()).toMatchObject({ data: { userInput: text }, selectedSkills: [] });
    });

    it('clears recorded selections when starting a session or erasing the prompt', async () => {
        for (const clear of [() => api.createNewSessionClicked(null, document), () => api.eraseUserInputArea()]) {
            type('$dra');
            await key('Tab');
            await clear();
            expect(input.value).toBe('');
            type('$draft-review');
            await key('Escape');
            await key('Enter');
            expect(sent().selectedSkills).toEqual([]);
        }
    });

    it('shows the selection hint in both /list and /help', () => {
        const listPanel = document.getElementById('commandListContainer');
        const helpPanel = document.getElementById('helpTemplate').content;
        for (const panel of [listPanel, helpPanel]) {
            expect(panel.querySelector('p').textContent).toContain('Type $ in the prompt and press Tab or Enter');
        }
    });
});
