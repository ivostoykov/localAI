import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const laiMainCode = fs.readFileSync(path.join('src', 'lai-main.js'), 'utf8');
const utilsCode = fs.readFileSync(path.join('src', 'jslib', 'utils.js'), 'utf8');
const extract = name => laiMainCode.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}\\n`))[0];
const utilsExtract = name => utilsCode.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0];
const constants = [
    "const rateLinkFirefoxUrl = 'https://addons.mozilla.org/en-GB/firefox/addon/local-ai-helper/';",
    "const rateLinkChromiumUrl = 'https://chromewebstore.google.com/detail/local-ai-helper/mplpnjanhjddepeecpmjbglbiccdhnfp';",
    "const starLinkUrl = 'https://github.com/ivostoykov/localAI/';",
    "const exampleScriptsUrl = 'https://github.com/ivostoykov/localAI-scripts';",
    "const feedbackCardStorageKey = 'laiFeedbackCard';",
    'const feedbackCardSuppressionMs = 7 * 24 * 60 * 60 * 1000;',
    'const feedbackCardSessions = new Set();'
].join('\n');
const utils = ['isSessionContextMessage', 'isVisibleSessionMessage', 'getVisibleSessionMessages'].map(utilsExtract).join('\n');
const functions = [
    'feedbackCardUrls', 'buildFeedbackCard', 'markFeedbackCardPermanent',
    'suppressFeedbackCardForSevenDays', 'isFeedbackCardSuppressed', 'maybeShowFeedbackCard',
    'isValidFinalStreamMessage', 'parseFinalStreamResponse', 'getShownChatTurns'
].map(extract).join('\n');

function makeStorage(initial = {}) {
    const data = { ...initial };
    const get = vi.fn(async key => ({ [key]: structuredClone(data[key]) }));
    const set = vi.fn(async patch => Object.assign(data, structuredClone(patch)));
    return { data, get, set };
}

function load({ manifest = { name: 'Local AI helper', version: '1.35.9' }, stored = {}, sessions = {}, active = 's1', storage } = {}) {
    const local = storage ?? makeStorage(stored);
    const chrome = { storage: { local } };
    const deps = {
        manifest,
        getLineNumber: () => 'test:1',
        logDiagnostic: vi.fn(),
        console: { warn: vi.fn(), error: vi.fn() },
        chrome,
        getShadowRoot: () => document,
        scrollChatHistoryContainer: vi.fn(),
        getActiveSessionId: vi.fn(async () => deps.active),
        getActiveSessionById: vi.fn(async id => sessions[id] ?? null),
        getMarkdownSource: element => element._laiMarkdownSource || element.textContent,
        getUserPromptSource: element => element.textContent,
        panelViewRevision: 0,
        active
    };
    const api = new Function('deps', `with (deps) { ${constants}\n${utils}\n${functions}\nreturn {
        feedbackCardUrls, buildFeedbackCard, markFeedbackCardPermanent, suppressFeedbackCardForSevenDays,
        isFeedbackCardSuppressed, maybeShowFeedbackCard, getShownChatTurns,
        feedbackCardStorageKey, feedbackCardSuppressionMs
    }; }`)(deps);
    return { ...api, deps, chrome, storage: local };
}

const assistant = content => ({ role: 'assistant', content });
const finalEnd = (message = { role: 'assistant', content: 'Third answer' }) => ({
    action: 'streamEnd',
    response: JSON.stringify({ message })
});

function seedList(count = 3) {
    let list = document.getElementById('laiChatMessageList');
    if (!list) {
        list = document.createElement('div');
        list.id = 'laiChatMessageList';
        document.body.append(list);
    }
    list.replaceChildren();
    const cards = [];
    for (let i = 0; i < count; i++) {
        const card = document.createElement('div');
        card.className = 'lai-ai-input lai-chat-history';
        const text = document.createElement('span');
        text.className = 'lai-input-text';
        text.textContent = `Reply ${i + 1}`;
        text._laiMarkdownSource = `Reply ${i + 1}`;
        card.append(text);
        list.append(card);
        cards.push(card);
    }
    return { list, cards, recipient: cards.at(-1).querySelector('.lai-input-text') };
}

afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

describe('feedback card', () => {
    it('links example scripts from Options and keeps a visible focus style for the card links', () => {
        const options = fs.readFileSync(path.join('src', 'options.html'), 'utf8');
        const anchor = options.match(/<a href="https:\/\/github\.com\/ivostoykov\/localAI-scripts"[^>]*>/);
        expect(anchor).not.toBeNull();
        expect(anchor[0]).toContain('target="_blank"');
        expect(anchor[0]).toContain('rel="noopener noreferrer"');
        const css = fs.readFileSync(path.join('src', 'css', 'sidebar.css'), 'utf8');
        expect(css).toContain('.lai-feedback-card a:focus-visible');
        expect(css).toContain('.lai-feedback-card button:focus-visible');
    });

    it('uses the right store link in each browser and always includes the example scripts link', () => {
        const chromium = load().feedbackCardUrls({ name: 'Local AI helper' });
        expect(chromium).toEqual({
            rate: 'https://chromewebstore.google.com/detail/local-ai-helper/mplpnjanhjddepeecpmjbglbiccdhnfp',
            star: 'https://github.com/ivostoykov/localAI/',
            scripts: 'https://github.com/ivostoykov/localAI-scripts'
        });

        const firefox = load().feedbackCardUrls({ browser_specific_settings: { gecko: { id: 'x' } } });
        expect(firefox.rate).toBe('https://addons.mozilla.org/en-GB/firefox/addon/local-ai-helper/');
        expect(firefox.star).toBe('https://github.com/ivostoykov/localAI/');
        expect(firefox.scripts).toBe('https://github.com/ivostoykov/localAI-scripts');
    });

    it('builds a compact accessible card outside chat-history', () => {
        const { buildFeedbackCard } = load();
        const card = buildFeedbackCard();

        expect(card.className).toBe('lai-feedback-card');
        expect(card.classList.contains('lai-chat-history')).toBe(false);
        expect(card.textContent).toContain('Finding LocalAI useful?');
        const links = [...card.querySelectorAll('a')];
        expect(links.map(link => link.textContent)).toEqual(['Rate this extension', 'Star on GitHub', 'Example scripts']);
        for (const link of links) {
            expect(link.target).toBe('_blank');
            expect(link.rel).toBe('noopener noreferrer');
            expect(link.tabIndex).toBe(0);
        }
        const dismiss = card.querySelector('button');
        expect(dismiss.type).toBe('button');
        expect(dismiss.getAttribute('aria-label')).toBe('Dismiss feedback card');
        expect(dismiss.textContent).toBe('×');
        expect(dismiss.tabIndex).toBe(0);
    });

    it('inserts below the third reply when the stored session has exactly three visible assistant replies', async () => {
        const { maybeShowFeedbackCard } = load({
            sessions: { s1: { id: 's1', messages: [
                { role: 'user', content: 'one' }, assistant('one'),
                { role: 'user', content: 'two' }, assistant('two'),
                { role: 'system', content: '[PAGE CONTENT]: ignored', role: 'user' },
                { role: 'tool', content: 'tool result' },
                { role: 'assistant', content: 'thinking', tool_calls: [{ function: { name: 'x' } }] },
                { role: 'user', content: 'three' }, assistant('three')
            ] } }
        });
        const { list, recipient } = seedList(3);

        await maybeShowFeedbackCard(recipient, finalEnd());

        const card = list.querySelector('.lai-feedback-card');
        expect(card).not.toBeNull();
        expect(card.previousElementSibling).toBe(list.children[2]);
        expect(card.classList.contains('lai-chat-history')).toBe(false);
    });

    it.each([
        ['abort', { action: 'streamAbort', response: JSON.stringify({ message: { role: 'assistant', content: 'Partial' } }) }],
        ['error', { action: 'streamError', error: 'failed' }],
        ['thinking-only final', finalEnd({ role: 'assistant', content: '', thinking: 'Planning' })],
        ['tool call final', finalEnd({ role: 'assistant', content: '', tool_calls: [{ function: { name: 'scan_js' } }] })],
        ['malformed final', { action: 'streamEnd', response: '{not json' }]
    ])('does not show after a %s', async (_, response) => {
        const { maybeShowFeedbackCard } = load({ sessions: { s1: { id: 's1', messages: [assistant('one'), assistant('two'), assistant('three')] } } });
        const { list, recipient } = seedList(3);

        await maybeShowFeedbackCard(recipient, response);

        expect(list.querySelector('.lai-feedback-card')).toBeNull();
    });

    it('counts a restored session with two replies towards the next success and ignores three or more', async () => {
        const sessions = { s1: { id: 's1', messages: [assistant('one'), assistant('two')] } };
        const { maybeShowFeedbackCard } = load({ sessions });
        let chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).toBeNull();

        sessions.s1.messages.push(assistant('three'));
        const second = load({ sessions });
        chat = seedList(3);
        await second.maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).not.toBeNull();

        sessions.s1.messages.push(assistant('four'));
        const third = load({ sessions });
        chat = seedList(4);
        await third.maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).toBeNull();
    });

    it('shows the card for another session in the same pane but not twice for the same session', async () => {
        const sessions = {
            s1: { id: 's1', messages: [assistant('one'), assistant('two'), assistant('three')] },
            s2: { id: 's2', messages: [assistant('one'), assistant('two'), assistant('three')] }
        };
        const { maybeShowFeedbackCard, deps } = load({ sessions });
        let chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).not.toBeNull();

        chat.list.querySelector('.lai-feedback-card').remove();
        chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).toBeNull();

        deps.active = 's2';
        chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).not.toBeNull();
    });

    it('does not insert when the session changes while reading storage', async () => {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        const local = makeStorage();
        local.get.mockImplementationOnce(() => pending);
        const { maybeShowFeedbackCard, deps } = load({
            storage: local,
            sessions: { s1: { id: 's1', messages: [assistant('one'), assistant('two'), assistant('three')] } }
        });
        const { list, recipient } = seedList(3);
        const showing = maybeShowFeedbackCard(recipient, finalEnd());
        await Promise.resolve();
        await Promise.resolve();
        deps.active = 's2';
        release({ laiFeedbackCard: undefined });

        await showing;

        expect(list.querySelector('.lai-feedback-card')).toBeNull();
    });

    it('does not insert when the view changes while reading storage', async () => {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        const local = makeStorage();
        local.get.mockImplementationOnce(() => pending);
        const { maybeShowFeedbackCard, deps } = load({
            storage: local,
            sessions: { s1: { id: 's1', messages: [assistant('one'), assistant('two'), assistant('three')] } }
        });
        const { list, recipient } = seedList(3);
        const showing = maybeShowFeedbackCard(recipient, finalEnd());
        await Promise.resolve();
        await Promise.resolve();
        deps.panelViewRevision = 1;
        release({ laiFeedbackCard: undefined });

        await showing;

        expect(list.querySelector('.lai-feedback-card')).toBeNull();
    });

    it('hides for seven days across sessions after × and allows a new session after expiry', async () => {
        const now = Date.UTC(2026, 0, 10);
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        const sessions = {
            s1: { id: 's1', messages: [assistant('one'), assistant('two'), assistant('three')] },
            s2: { id: 's2', messages: [assistant('one'), assistant('two'), assistant('three')] },
            s3: { id: 's3', messages: [assistant('one'), assistant('two'), assistant('three')] }
        };
        const { maybeShowFeedbackCard, deps, storage, feedbackCardStorageKey, feedbackCardSuppressionMs } = load({ sessions });
        let chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        const card = chat.list.querySelector('.lai-feedback-card');
        card.querySelector('button').click();
        expect(card.isConnected).toBe(false);
        await vi.waitFor(() => expect(storage.data[feedbackCardStorageKey]).toBe(now + feedbackCardSuppressionMs));

        deps.active = 's2';
        chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).toBeNull();

        clock.mockReturnValue(now + feedbackCardSuppressionMs + 1);
        deps.active = 's1';
        chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).toBeNull();

        deps.active = 's3';
        chat = seedList(3);
        await maybeShowFeedbackCard(chat.recipient, finalEnd());
        expect(chat.list.querySelector('.lai-feedback-card')).not.toBeNull();
    });

    it.each([
        ['Rate this extension', 'click', 0, false],
        ['Star on GitHub', 'click', 0, true],
        ['Star on GitHub', 'auxclick', 1, false]
    ])('permanently suppresses on %s (%s)', async (label, type, button, ctrlKey) => {
        const { buildFeedbackCard, storage, feedbackCardStorageKey } = load();
        const prevent = event => event.preventDefault();
        document.addEventListener(type, prevent, true);
        const card = buildFeedbackCard();
        document.body.append(card);
        const link = [...card.querySelectorAll('a')].find(a => a.textContent === label);

        link.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button, ctrlKey }));

        expect(card.isConnected).toBe(false);
        await vi.waitFor(() => expect(storage.data[feedbackCardStorageKey]).toBe(true));
        document.removeEventListener(type, prevent, true);
    });

    it('keeps a permanent mark when × is clicked later', async () => {
        const { buildFeedbackCard, storage, feedbackCardStorageKey } = load({ stored: { laiFeedbackCard: true } });
        const card = buildFeedbackCard();
        document.body.append(card);

        card.querySelector('button').click();
        await Promise.resolve();
        await Promise.resolve();

        expect(card.isConnected).toBe(false);
        expect(storage.data[feedbackCardStorageKey]).toBe(true);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('does not change preference or remove the card when following Example scripts', async () => {
        const { buildFeedbackCard, storage, feedbackCardStorageKey } = load();
        const prevent = event => event.preventDefault();
        document.addEventListener('click', prevent, true);
        document.addEventListener('auxclick', prevent, true);
        const card = buildFeedbackCard();
        document.body.append(card);
        const link = [...card.querySelectorAll('a')].find(a => a.textContent === 'Example scripts');

        link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        link.dispatchEvent(new window.MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));

        expect(card.isConnected).toBe(true);
        expect(storage.data[feedbackCardStorageKey]).toBeUndefined();
        expect(storage.set).not.toHaveBeenCalled();
        document.removeEventListener('click', prevent, true);
        document.removeEventListener('auxclick', prevent, true);
    });

    it('keeps the card out of shown-turn matching and storage', async () => {
        const sessions = { s1: { id: 's1', messages: [assistant('one'), assistant('two'), assistant('three')] } };
        const api = load({ sessions });
        const { list, recipient } = seedList(3);
        await api.maybeShowFeedbackCard(recipient, finalEnd());

        expect(api.getShownChatTurns(list)).toHaveLength(3);
        expect(api.storage.set).not.toHaveBeenCalled();
        expect(list.querySelector('.lai-feedback-card').classList.contains('lai-chat-history')).toBe(false);
    });
});
