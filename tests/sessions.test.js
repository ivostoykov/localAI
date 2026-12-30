import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrateCode = fs.readFileSync(path.join(__dirname, '../src/jslib/constants.js'), 'utf-8')
    .match(/function migrateModelOptions\([\s\S]*?\n}\n/)[0];
const sessionsCode = migrateCode + fs.readFileSync(
    path.join(__dirname, '../src/jslib/sessions.js'),
    'utf-8'
);

// Execute sessions.js code in global scope
const executeSessionsCode = new Function('chrome', 'manifest', 'getLineNumber', 'allSessionsStorageKey', 'activeSessionIdKey', 'storageUserCommandsKey', 'storageOptionKey', 'activePageStorageKey', 'aiUserCommands', sessionsCode + '; return { createNewSession, deleteSession, deleteActiveSession, deleteSessionById, deleteActiveSessionId, getSession, getActiveSession, getActiveSessionById, getAllSessions, setAllSessions, setActiveSessionId, getActiveSessionId, setActiveSession, saveSession, getSessionForRequest, getOrCreateActiveSessionId, pruneStaleEmptySessions, clearLegacyActiveSessionId, getAiUserCommands, setAiUserCommands, getOptions, setOptions, deleteSessionMemory, clearAllMemory, requestPageDataFromTab, getActiveSessionPageData };');

let funcs;

const failNextStorageWrite = () => vi.spyOn(fakeBrowser.storage.local, 'set')
    .mockRejectedValueOnce(new Error('storage failure'));

describe('sessions.js', () => {
    beforeEach(async () => {
        await fakeBrowser.storage.local.clear();
        await fakeBrowser.storage.sync.clear();

        // Initialize aiUserCommands
        global.aiUserCommands = [];

        // Execute sessions code with chrome API
        funcs = executeSessionsCode(
            global.chrome,
            global.manifest,
            global.getLineNumber,
            global.allSessionsStorageKey,
            global.activeSessionIdKey,
            global.storageUserCommandsKey,
            global.storageOptionKey,
            global.activePageStorageKey,
            global.aiUserCommands
        );
    });

    describe('last-page compatibility (#63)', () => {
        it.each([undefined, { domain: 'example.com', title: 'Page' }])('loads and restores sessions with lastPage %j', async lastPage => {
            const record = { id: 'saved', title: 'Saved', messages: [{ role: 'user', content: 'Hello' }] };
            if (lastPage) { record.lastPage = lastPage; }
            await funcs.setAllSessions([record]);
            const loaded = await funcs.getActiveSessionById('saved');
            await funcs.setActiveSession(loaded);
            expect(await funcs.getActiveSessionId()).toBe('saved');
            expect((await funcs.getActiveSession()).lastPage).toEqual(lastPage);
            if (!lastPage) { expect(await funcs.getActiveSession()).not.toHaveProperty('lastPage'); }
        });

        it('executes background metadata changes within the existing serial mutation queue', async () => {
            const record = { id: 'queued', messages: [{ role: 'user', content: 'Hello' }] };
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            const firstMutation = vi.fn(async session => {
                await gate;
                session.lastPage = { domain: 'first.example', title: 'First' };
            });
            const secondMutation = vi.fn(session => {
                session.lastPage = { domain: 'second.example', title: 'Second' };
            });
            const first = funcs.saveSession({ ...record }, firstMutation);
            await vi.waitFor(() => expect(firstMutation).toHaveBeenCalledOnce());
            const second = funcs.saveSession({ ...record }, secondMutation);
            await Promise.resolve();
            expect(secondMutation).not.toHaveBeenCalled();
            release();
            expect(await first).toBe(true);
            expect(await second).toBe(true);
            expect(secondMutation).toHaveBeenCalledOnce();
            expect((await funcs.getAllSessions())[0].lastPage).toEqual({ domain: 'second.example', title: 'Second' });
        });
    });

    describe('createNewSession', () => {
        it('creates session with default title', async () => {
            const session = await funcs.createNewSession();

            expect(session.id).toBeDefined();
            expect(session.title).toContain('Session');
            expect(session.messages).toEqual([]);
            expect(session.model).toBeDefined();
        });

        it('creates session with custom title', async () => {
            const session = await funcs.createNewSession('My Custom Session Title');

            expect(session.title).toBe('My Custom Session Title');
        });

        it('stores session in storage', async () => {
            const session = await funcs.createNewSession();
            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);

            expect(result[allSessionsStorageKey]).toHaveLength(1);
            expect(result[allSessionsStorageKey][0].id).toBe(session.id);
        });

        it('sets created session as active for this instance without writing the legacy global key', async () => {
            const session = await funcs.createNewSession();
            const result = await fakeBrowser.storage.local.get(activeSessionIdKey);

            expect(await funcs.getActiveSessionId()).toBe(session.id);
            expect(result[activeSessionIdKey]).toBeUndefined();
        });

        it('handles errors gracefully', async () => {
            await fakeBrowser.storage.sync.set({ [storageOptionKey]: null });

            const session = await funcs.createNewSession('Test');

            expect(session.id).toBeDefined();
            expect(session.model).toBe('unknown');
        });
    });

    describe('getSession', () => {
        it('retrieves session by ID', async () => {
            const created = await funcs.createNewSession('Test Session');
            const retrieved = await funcs.getSession(created.id, false);

            expect(retrieved.id).toBe(created.id);
            expect(retrieved.title).toBe('Test Session');
        });

        it('returns active session when no ID provided', async () => {
            const session = await funcs.createNewSession('Active');
            const retrieved = await funcs.getSession();

            expect(retrieved.id).toBe(session.id);
        });

        it('creates new session if none exists and createIfMissing true', async () => {
            const session = await funcs.getSession();

            expect(session).toBeDefined();
            expect(session.id).toBeDefined();
        });

        it('returns null if no session exists and createIfMissing false', async () => {
            const session = await funcs.getSession(null, false);

            expect(session).toBeNull();
        });
    });

    describe('getActiveSession', () => {
        it('returns active session', async () => {
            const created = await funcs.createNewSession('Active');
            const active = await funcs.getActiveSession();

            expect(active.id).toBe(created.id);
        });
    });

    describe('getActiveSessionById', () => {
        it('retrieves specific session without creating', async () => {
            const session = await funcs.createNewSession('Test');
            const retrieved = await funcs.getActiveSessionById(session.id);

            expect(retrieved.id).toBe(session.id);
        });

        it('returns null for non-existent session', async () => {
            const retrieved = await funcs.getActiveSessionById('non-existent-id');

            expect(retrieved).toBeNull();
        });
    });

    describe('deleteSession', () => {
        it('returns true and deletes session by ID', async () => {
            const session = await funcs.createNewSession('To Delete');

            expect(await funcs.deleteSession(session.id)).toBe(true);

            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);
            expect(result[allSessionsStorageKey] || []).toHaveLength(0);
        });

        it('returns false when the session is not stored', async () => {
            const session = await funcs.createNewSession('Stored');

            expect(await funcs.deleteSession('missing-session')).toBe(false);

            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);
            expect(result[allSessionsStorageKey][0].id).toBe(session.id);
        });

        it('returns false without an active session', async () => {
            expect(await funcs.deleteSession()).toBe(false);
        });

        it('returns false and keeps the session when the catalogue cannot be stored', async () => {
            const session = await funcs.createNewSession('Keep Me');
            const stored = failNextStorageWrite();
            let deleted;
            try {
                deleted = await funcs.deleteSession(session.id);
            } finally {
                stored.mockRestore();
            }

            expect(deleted).toBe(false);
            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);
            expect(result[allSessionsStorageKey].map(record => record.id)).toEqual([session.id]);
            expect(await funcs.getActiveSessionId()).toBe(session.id);
        });

        it('deletes active session when no ID provided', async () => {
            await funcs.createNewSession('Active To Delete');
            await funcs.deleteSession();
            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);

            expect(result[allSessionsStorageKey] || []).toHaveLength(0);
        });

        it('clears active session ID if deleted session was active', async () => {
            const session = await funcs.createNewSession('Active');
            await funcs.deleteSession(session.id);

            expect(await funcs.getActiveSessionId()).toBeNull();
        });

        it('preserves active session ID if different session deleted', async () => {
            const session1 = await funcs.createNewSession('Session 1');
            const session2 = await funcs.createNewSession('Session 2');
            await funcs.deleteSession(session1.id);

            expect(await funcs.getActiveSessionId()).toBe(session2.id);
        });

        it('calls deleteSessionMemory', async () => {
            const sendMessageSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage');
            const session = await funcs.createNewSession('Test');

            await funcs.deleteSession(session.id);

            expect(sendMessageSpy).toHaveBeenCalledWith({
                action: 'deleteSessionMemory',
                sessionId: session.id
            });
        });
    });

    describe('deleteActiveSession', () => {
        it('deletes active session', async () => {
            await funcs.createNewSession('Active');
            await funcs.deleteActiveSession();
            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);

            expect(result[allSessionsStorageKey] || []).toHaveLength(0);
        });
    });

    describe('deleteSessionById', () => {
        it('deletes specific session', async () => {
            const session = await funcs.createNewSession('Test');
            await funcs.deleteSessionById(session.id);
            const result = await fakeBrowser.storage.local.get(allSessionsStorageKey);

            expect(result[allSessionsStorageKey] || []).toHaveLength(0);
        });
    });

    describe('getAllSessions', () => {
        it('returns all sessions', async () => {
            await funcs.createNewSession('Session 1');
            await funcs.createNewSession('Session 2');
            const sessions = await funcs.getAllSessions();

            expect(sessions).toHaveLength(2);
        });

        it('returns empty array when no sessions', async () => {
            const sessions = await funcs.getAllSessions();

            expect(sessions).toEqual([]);
        });
    });

    describe('setActiveSession', () => {
        it('updates existing session', async () => {
            const session = await funcs.createNewSession('Original');
            session.title = 'Updated';
            session.messages = [{ role: 'user', content: 'Hello' }];
            await funcs.setActiveSession(session);
            const retrieved = await funcs.getSession(session.id, false);

            expect(retrieved.title).toBe('Updated');
            expect(retrieved.messages).toHaveLength(1);
        });

        it('does not prune other empty sessions when saving (#29)', async () => {
            const session1 = await funcs.createNewSession('Session 1');
            session1.messages = [{ role: 'user', content: 'Message' }];

            const session2 = await funcs.createNewSession('Session 2');
            await funcs.setActiveSession(session1);

            const sessions = await funcs.getAllSessions();

            expect(sessions.map(s => s.id)).toEqual([session1.id, session2.id]);
            expect(sessions[0].messages).toHaveLength(1);
        });

        it('skips save of empty session', async () => {
            const session = await funcs.createNewSession('Empty');
            session.messages = [];

            const consoleSpy = vi.spyOn(console, 'debug');
            await funcs.setActiveSession(session);

            expect(consoleSpy).toHaveBeenCalledWith(
                expect.stringContaining('Skipping save of empty session')
            );
        });

        it('throws error if session has no ID', async () => {
            const consoleSpy = vi.spyOn(console, 'error');
            await funcs.setActiveSession({ messages: [] });

            expect(consoleSpy).toHaveBeenCalled();
        });

        it('throws error if session not found', async () => {
            const consoleSpy = vi.spyOn(console, 'error');
            await funcs.setActiveSession({ id: 'non-existent', messages: ['test'] });

            expect(consoleSpy).toHaveBeenCalled();
        });
    });

    describe('getOptions', () => {
        it('returns stored options', async () => {
            const testOptions = { aiModel: 'gpt-4', temperature: 0.7 };
            await fakeBrowser.storage.sync.set({ [storageOptionKey]: testOptions });
            const options = await funcs.getOptions();

            expect(options.aiModel).toBe('gpt-4');
            expect(options.temperature).toBe(0.7);
        });

        it('keeps a stored closeOnClickOut true', async () => {
            await fakeBrowser.storage.sync.set({ [storageOptionKey]: { closeOnClickOut: true } });
            const options = await funcs.getOptions();

            expect(options.closeOnClickOut).toBe(true);
        });

        it('returns default options if no options stored', async () => {
            const options = await funcs.getOptions();

            expect(options).not.toHaveProperty('closeOnCopy');
            expect(options).not.toHaveProperty('closeOnSendTo');
            expect(options).toMatchObject({
                openPanelOnLoad: false,
                aiUrl: 'http://localhost:11434/api/chat',
                aiModel: '',
                embedUrl: '',
                embeddingModel: '',
                closeOnClickOut: false,
                showEmbeddedButton: false,
                loadHistoryOnStart: false,
                systemInstructions: 'You are a helpful assistant.',
                personalInfo: '',
                debug: false
            });
        });

        it('keeps a deliberately empty aiUrl', async () => {
            await fakeBrowser.storage.sync.set({ [storageOptionKey]: { aiUrl: '' } });
            const options = await funcs.getOptions();

            expect(options.aiUrl).toBe('');
        });
    });

    describe('setOptions', () => {
        it('stores options', async () => {
            const options = { aiModel: 'claude', temperature: 0.5 };
            await funcs.setOptions(options);
            const result = await fakeBrowser.storage.sync.get(storageOptionKey);

            expect(result[storageOptionKey]).toEqual(options);
        });
    });

    describe('getAiUserCommands', () => {
        it('returns stored commands', async () => {
            const commands = ['command1', 'command2'];
            await fakeBrowser.storage.local.set({ [storageUserCommandsKey]: commands });
            const result = await funcs.getAiUserCommands();

            expect(result).toEqual(commands);
        });

        it('returns empty array if no commands stored', async () => {
            const result = await funcs.getAiUserCommands();

            expect(result).toEqual([]);
        });
    });

    describe('clearAllMemory', () => {
        it('sends clearAllMemory message', async () => {
            const sendMessageSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage');
            await funcs.clearAllMemory();

            expect(sendMessageSpy).toHaveBeenCalledWith({ action: 'clearAllMemory' });
        });
    });

    describe('deleteSessionMemory', () => {
        it('sends deleteSessionMemory message with session ID', async () => {
            const sendMessageSpy = vi.spyOn(fakeBrowser.runtime, 'sendMessage');
            await funcs.deleteSessionMemory('test-session-id');

            expect(sendMessageSpy).toHaveBeenCalledWith({
                action: 'deleteSessionMemory',
                sessionId: 'test-session-id'
            });
        });
    });

    describe('requestPageDataFromTab', () => {
        it('returns true when page data capture succeeds', async () => {
            const tabId = 123;
            const sendMessageSpy = vi.spyOn(chrome.tabs, 'sendMessage').mockResolvedValue({ success: true });

            const result = await funcs.requestPageDataFromTab(tabId);

            expect(result).toBe(true);
            expect(sendMessageSpy).toHaveBeenCalledWith(tabId, {
                action: 'capturePageData',
                tabId: tabId
            }, { frameId: 0 });
        });

        it('returns false when page data capture fails', async () => {
            const tabId = 123;
            const sendMessageSpy = vi.spyOn(chrome.tabs, 'sendMessage').mockResolvedValue({
                success: false,
                error: 'Content not available'
            });

            const result = await funcs.requestPageDataFromTab(tabId);

            expect(result).toBe(false);
            expect(sendMessageSpy).toHaveBeenCalledWith(tabId, {
                action: 'capturePageData',
                tabId: tabId
            }, { frameId: 0 });
        });

        it('returns false when sendMessage throws error', async () => {
            const tabId = 123;
            const sendMessageSpy = vi.spyOn(chrome.tabs, 'sendMessage').mockRejectedValue(
                new Error('Tab not found')
            );

            const result = await funcs.requestPageDataFromTab(tabId);

            expect(result).toBe(false);
            expect(sendMessageSpy).toHaveBeenCalledWith(tabId, {
                action: 'capturePageData',
                tabId: tabId
            }, { frameId: 0 });
        });
    });

    // Note: getActiveSessionPageData requires complex setup with validateAndGetTabId and
    // isValidContentScriptTab from utils.js, plus DOM-specific functions. Full integration
    // testing would require extensive mocking of cross-script dependencies. The function
    // is indirectly tested through requestPageDataFromTab coverage above and manual testing
    // of the capturePageData message flow.

    describe('per-sidebar session identity (#29)', () => {
        const loadInstance = () => executeSessionsCode(
            global.chrome,
            global.manifest,
            global.getLineNumber,
            global.allSessionsStorageKey,
            global.activeSessionIdKey,
            global.storageUserCommandsKey,
            global.storageOptionKey,
            global.activePageStorageKey,
            global.aiUserCommands
        );

        it('keeps a distinct active session in each sidebar instance', async () => {
            const tabA = loadInstance();
            const tabB = loadInstance();

            const sessionA = await tabA.getActiveSession();
            const sessionB = await tabB.getActiveSession();

            expect(sessionA.id).not.toBe(sessionB.id);
            expect(await tabA.getActiveSessionId()).toBe(sessionA.id);
            expect(await tabB.getActiveSessionId()).toBe(sessionB.id);
        });

        it('starts a reloaded sidebar empty instead of continuing the last session', async () => {
            const beforeReload = loadInstance();
            const session = await beforeReload.getActiveSession();
            session.messages.push({ role: 'user', content: 'LinkedIn question' });
            await beforeReload.setActiveSession(session);

            const afterReload = loadInstance();

            expect(await afterReload.getActiveSessionId()).toBeNull();
            expect((await afterReload.getAllSessions()).map(s => s.id)).toContain(session.id);
        });

        it('binds a restored session to the restoring sidebar only', async () => {
            const tabA = loadInstance();
            const tabB = loadInstance();
            const saved = await tabA.createNewSession('Saved');
            saved.messages.push({ role: 'user', content: 'hello' });
            await tabA.setActiveSession(saved);
            await tabA.deleteActiveSessionId();

            await tabB.setActiveSessionId(saved.id);

            expect(await tabB.getActiveSessionId()).toBe(saved.id);
            expect(await tabA.getActiveSessionId()).toBeNull();
        });

        it('ignores a legacy global activeSessionId left in storage', async () => {
            await fakeBrowser.storage.local.set({ [activeSessionIdKey]: 'legacy-session' });
            const instance = loadInstance();

            expect(await instance.getActiveSessionId()).toBeNull();
            await instance.clearLegacyActiveSessionId();
            expect((await fakeBrowser.storage.local.get(activeSessionIdKey))[activeSessionIdKey]).toBeUndefined();
        });

        it('saveSession persists a session without binding it as active', async () => {
            const background = loadInstance();
            const session = { id: 'explicit-1', title: 't', messages: [{ role: 'user', content: 'x' }] };
            await background.setAllSessions([{ id: 'explicit-1', messages: [] }]);

            expect(await background.saveSession(session)).toBe(true);
            expect(await background.getActiveSessionId()).toBeNull();
            expect((await background.getAllSessions())[0].messages).toHaveLength(1);
        });

        it('getSessionForRequest returns the named session and never another one', async () => {
            const background = loadInstance();
            const tabA = loadInstance();
            const sessionA = await tabA.createNewSession('A');

            expect((await background.getSessionForRequest(sessionA.id)).id).toBe(sessionA.id);
            expect(await background.getSessionForRequest(null)).toBeNull();
            expect(await background.getSessionForRequest('')).toBeNull();
            expect(await background.getActiveSessionId()).toBeNull();
        });

        it('getSessionForRequest recreates a pruned session under the same id', async () => {
            const background = loadInstance();

            const session = await background.getSessionForRequest('pruned-id');

            expect(session.id).toBe('pruned-id');
            expect((await background.getAllSessions()).map(s => s.id)).toEqual(['pruned-id']);
            expect(await background.getActiveSessionId()).toBeNull();
        });

        it('getOrCreateActiveSessionId binds a new id in memory without writing the catalogue', async () => {
            const tab = loadInstance();

            const first = await tab.getOrCreateActiveSessionId();
            const second = await tab.getOrCreateActiveSessionId();

            expect(first).toBeTruthy();
            expect(second).toBe(first);
            expect(await tab.getAllSessions()).toEqual([]);
        });

        it('getActiveSession creates the missing record under the bound id', async () => {
            const tab = loadInstance();
            const sessionId = await tab.getOrCreateActiveSessionId();

            const session = await tab.getActiveSession();

            expect(session.id).toBe(sessionId);
            expect((await tab.getAllSessions()).map(s => s.id)).toEqual([sessionId]);
        });

        it('pruneStaleEmptySessions removes only old empty sessions', async () => {
            const background = loadInstance();
            const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
            await background.setAllSessions([
                { id: 'old-empty', messages: [], lastAccessedAt: old },
                { id: 'old-with-history', messages: [{ role: 'user', content: 'x' }], lastAccessedAt: old },
                { id: 'fresh-empty', messages: [], lastAccessedAt: Date.now() }
            ]);

            expect(await background.pruneStaleEmptySessions()).toBe(1);
            expect((await background.getAllSessions()).map(s => s.id)).toEqual(['old-with-history', 'fresh-empty']);
        });
    });
});

describe('attachment deletion persistence (#76)', () => {
    let api;
    beforeEach(async () => {
        await fakeBrowser.storage.local.clear();
        const files = fs.readFileSync(path.join(__dirname, '../src/jslib/files.js'), 'utf8');
        api = new Function('chrome', 'manifest', 'getLineNumber', 'allSessionsStorageKey', 'activeSessionIdKey', 'storageUserCommandsKey', 'storageOptionKey', 'activePageStorageKey', 'aiUserCommands', 'showMessage', sessionsCode + '\n' + files + '; return { setAllSessions, getAllSessions, setActiveSessionId, deleteAttachment, saveSession, getSessionForRequest };')(
            fakeBrowser, global.manifest, global.getLineNumber, global.allSessionsStorageKey, global.activeSessionIdKey, global.storageUserCommandsKey, global.storageOptionKey, global.activePageStorageKey, [], vi.fn());
    });
    it.each([
        [[], [{ id: 'a' }], []],
        [[], [{ id: 'a' }, { id: 'b' }], [{ id: 'b' }]],
        [[{ role: 'user', content: 'hello' }], [{ id: 'a' }], []]
    ])('persists deletion with messages %j and attachments %j', async (messages, attachments, expected) => {
        await api.setAllSessions([{ id: 'session', messages, attachments }]);
        await api.setActiveSessionId('session');
        expect(await api.deleteAttachment('a')).toBe(true);
        expect((await api.getAllSessions())[0].attachments).toEqual(expected);
        expect((await api.getSessionForRequest('session')).attachments).toEqual(expected);
        expect(await api.deleteAttachment('a')).toBe(true);
    });
    it('does not create a new empty record even when empty updates are allowed', async () => {
        expect(await api.saveSession({ id: 'new', messages: [], attachments: [] }, null, { allowEmptyUpdate: true })).toBe(false);
        expect(await api.getAllSessions()).toEqual([]);
    });
    it('returns false when storage fails', async () => {
        await api.setAllSessions([{ id: 'session', messages: [], attachments: [{ id: 'a' }] }]);
        await api.setActiveSessionId('session');
        const spy = vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('failed'));
        expect(await api.deleteAttachment('a')).toBe(false);
        spy.mockRestore();
        expect((await api.getAllSessions())[0].attachments).toEqual([{ id: 'a' }]);
    });
});

describe('saveSession diagnostics (#107)', () => {
    it('keeps session messages out of the console unless debugging is on', async () => {
        const secret = 'SECRET-SESSION-MESSAGE';
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const api = executeSessionsCode(
            global.chrome,
            global.manifest,
            global.getLineNumber,
            global.allSessionsStorageKey,
            global.activeSessionIdKey,
            global.storageUserCommandsKey,
            global.storageOptionKey,
            global.activePageStorageKey,
            []
        );
        const session = { messages: [{ role: 'user', content: secret }] };

        globalThis.debugEnabled = false;
        expect(await api.saveSession(session)).toBe(false);
        expect(JSON.stringify(errorSpy.mock.calls)).toContain('messages: 1');
        expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(secret);

        globalThis.debugEnabled = true;
        expect(await api.saveSession(session)).toBe(false);
        expect(JSON.stringify(errorSpy.mock.calls)).toContain(secret);

        globalThis.debugEnabled = false;
        errorSpy.mockRestore();
    });
});
