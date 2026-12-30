import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const memoryCode = fs.readFileSync(
    path.join(__dirname, '../src/background-memory.js'),
    'utf-8'
);
const sessionsCode = fs.readFileSync(
    path.join(__dirname, '../src/jslib/sessions.js'),
    'utf-8'
);

// The background loads sessions.js into the same scope, and the console helpers read the
// session catalogue through its getAllSessions.
const executeMemoryCode = new Function(
    'indexedDB', 'manifest', 'chrome', 'allSessionsStorageKey', 'cloudKey', 'storageOptionKey',
    'function migrateModelOptions(options) { return options; }\n' +
    sessionsCode + '\n' + memoryCode + '; return { BackgroundMemory, backgroundMemory, STORES, dbHelpers: globalThis.dbHelpers, debugShowMemory: globalThis.debugShowMemory, isCleanMessage };'
);

let BackgroundMemory, backgroundMemory, STORES, dbHelpers, debugShowMemory, isCleanMessage, cloudKey;

describe('background-memory.js', () => {
    beforeEach(async () => {
        cloudKey = {
            isDirect: vi.fn(url => {
                try { return new URL(url).origin === 'https://ollama.com'; }
                catch { return false; }
            }),
            request: vi.fn((url, init) => globalThis.fetch(url, init))
        };
        const exports = executeMemoryCode(global.indexedDB, global.manifest, global.chrome, 'aiSessions', cloudKey, global.storageOptionKey);
        BackgroundMemory = exports.BackgroundMemory;
        backgroundMemory = new exports.BackgroundMemory();
        STORES = exports.STORES;
        dbHelpers = exports.dbHelpers;
        debugShowMemory = exports.debugShowMemory;
        isCleanMessage = exports.isCleanMessage;

        await global.chrome.storage.local.clear();
        await backgroundMemory.init();
    });

    describe('init', () => {
        it('initialises IndexedDB', async () => {
            const memory = new BackgroundMemory();
            await memory.init();

            expect(memory.db).toBeDefined();
        });

        it('creates required object stores', async () => {
            expect(backgroundMemory.db.objectStoreNames.contains(STORES.CONVERSATIONS)).toBe(true);
            expect(backgroundMemory.db.objectStoreNames.contains(STORES.CONTEXT)).toBe(true);
            expect(backgroundMemory.db.objectStoreNames.contains(STORES.SESSIONS)).toBe(true);
        });

        it('returns same db instance on multiple calls', async () => {
            const memory = new BackgroundMemory();
            const db1 = await memory.init();
            const db2 = await memory.init();

            expect(db1).toBe(db2);
        });
    });

    it('removes the edited suffix from model history and embeddings for just that session', async () => {
        const sessionId = 'truncated-session';
        await backgroundMemory.storeTurn(sessionId, 1, 'Keep question', 'Keep answer');
        await backgroundMemory.storeTurn(sessionId, 2, 'Edited question', 'Removed answer');
        await backgroundMemory.storeTurn(sessionId, 3, 'Later question', 'Later answer');
        await backgroundMemory.storeTurn('other-session', 2, 'Other question', 'Other answer');
        await backgroundMemory.storeContext(sessionId, 'Removed page context', [], 'page-hash');
        for (const turnNumber of [1, 2, 3]) {
            await backgroundMemory.put(STORES.EMBEDDINGS, { sessionId, turnNumber });
        }

        await backgroundMemory.truncateSession(sessionId, 2);

        const messages = await backgroundMemory.buildOptimisedContext(sessionId, 'Replacement question', 2, '', null, [], null);
        expect(messages.map(message => message.content)).toEqual(['Keep question', 'Keep answer', 'Replacement question']);
        expect((await backgroundMemory.query(STORES.EMBEDDINGS, 'sessionId', sessionId))
            .map(embedding => embedding.turnNumber)).toEqual([1]);
        expect(await backgroundMemory.getRecentTurns('other-session')).toHaveLength(1);
    });

    describe('storeTurn', () => {
        it('stores conversation turn', async () => {
            await backgroundMemory.storeTurn('session-1', 1, 'Hello', 'Hi there');

            const transaction = backgroundMemory.db.transaction([STORES.CONVERSATIONS], 'readonly');
            const store = transaction.objectStore(STORES.CONVERSATIONS);
            const index = store.index('sessionId');
            const request = index.getAll('session-1');

            const turns = await new Promise((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });

            expect(turns).toHaveLength(1);
            expect(turns[0].sessionId).toBe('session-1');
            expect(turns[0].turnNumber).toBe(1);
            expect(turns[0].userMessage).toBe('Hello');
            expect(turns[0].assistantResponse).toBe('Hi there');
        });

        it('estimates tokens', async () => {
            await backgroundMemory.storeTurn('session-1', 1, 'Hello world', 'Hi there friend');

            const turns = await backgroundMemory.getRecentTurns('session-1', 1);

            expect(turns[0].tokens).toBeGreaterThan(0);
        });
    });

    describe('storeContext', () => {
        it('stores page content', async () => {
            await backgroundMemory.storeContext('session-1', 'Page content here', []);

            const context = await backgroundMemory.getContext('session-1');

            expect(context.sessionId).toBe('session-1');
            expect(context.pageContent).toBe('Page content here');
            expect(context.pageSummary).toBeDefined();
        });

        it('stores attachments', async () => {
            const attachments = [
                { type: 'image', filename: 'test.png', content: 'image data' }
            ];

            await backgroundMemory.storeContext('session-1', null, attachments);

            const context = await backgroundMemory.getContext('session-1');

            expect(context.attachments).toHaveLength(1);
            expect(context.attachmentSummaries).toHaveLength(1);
        });

        it('removes duplicate page attachments when page content is already stored', async () => {
            const pageContent = 'Page content here';
            const attachments = [
                { id: 'page-att', cmd: 'page', type: 'snippet', content: pageContent },
                { id: 'other-att', type: 'snippet', content: 'Different attachment content' }
            ];

            await backgroundMemory.storeContext('session-1', pageContent, attachments);

            const context = await backgroundMemory.getContext('session-1');

            expect(context.attachments).toHaveLength(1);
            expect(context.attachments[0].id).toBe('other-att');
        });
    });

    describe('getRecentTurns', () => {
        it('retrieves recent turns', async () => {
            await backgroundMemory.storeTurn('session-1', 1, 'Message 1', 'Response 1');
            await backgroundMemory.storeTurn('session-1', 2, 'Message 2', 'Response 2');
            await backgroundMemory.storeTurn('session-1', 3, 'Message 3', 'Response 3');

            const turns = await backgroundMemory.getRecentTurns('session-1', 2);

            expect(turns).toHaveLength(2);
            expect(turns[0].turnNumber).toBe(2);
            expect(turns[1].turnNumber).toBe(3);
        });
    });

    describe('getContext', () => {
        it('retrieves stored context', async () => {
            await backgroundMemory.storeContext('session-1', 'Page content', []);

            const context = await backgroundMemory.getContext('session-1');

            expect(context.pageContent).toBe('Page content');
        });

        it('returns undefined for non-existent session', async () => {
            const context = await backgroundMemory.getContext('non-existent');

            expect(context).toBeUndefined();
        });
    });

    describe('getTurnSummaries', () => {
        it('returns summaries excluding recent turns', async () => {
            // Create a fresh instance to avoid interference from other tests
            const memory = new BackgroundMemory();
            await memory.init();

            await memory.storeTurn('session-test', 1, 'Turn 1', 'Response 1');
            await memory.storeTurn('session-test', 2, 'Turn 2', 'Response 2');
            await memory.storeTurn('session-test', 3, 'Turn 3', 'Response 3');
            await memory.storeTurn('session-test', 4, 'Turn 4', 'Response 4');

            const summaries = await memory.getTurnSummaries('session-test', 2);

            expect(summaries).toHaveLength(2);
        });
    });

    describe('buildOptimisedContext', () => {
        describe('stored page context follows the tab document (#40)', () => {
            const pageA = 'DOCUMENT A: quarterly figures for Alpha Ltd. ' + 'Row '.repeat(20);
            const pageMessages = (context) => context.filter(msg => /\[PAGE (CONTENT|SUMMARY)\]/.test(msg.content));
            const showTabAt = url => { global.chrome.tabs = { ...(global.chrome.tabs || {}), get: vi.fn(async () => ({ id: 11, url })) }; };

            it('records the capturing document URL with the stored context', async () => {
                showTabAt('https://example.com/a?x=1#top');
                await backgroundMemory.buildOptimisedContext('url-session', 'Summarise the page', 1, null, pageA, [], 'hash-a', false, 11);

                expect((await backgroundMemory.getContext('url-session')).pageUrl).toBe('https://example.com/a?x=1#top');
            });

            it('does not reuse stored page content after the tab loaded a different document', async () => {
                showTabAt('https://example.com/a');
                await backgroundMemory.buildOptimisedContext('nav-session', 'Summarise the page', 1, null, pageA, [], 'hash-a', false, 11);

                showTabAt('https://example.com/b');
                const retry = await backgroundMemory.buildOptimisedContext('nav-session', 'Hello', 1, null, null, [], null, false, 11);
                const later = await backgroundMemory.buildOptimisedContext('nav-session', 'And now?', 2, null, null, [], null, false, 11);

                for (const context of [retry, later]) {
                    expect(pageMessages(context)).toHaveLength(0);
                    expect(context.some(msg => msg.content.includes('Alpha Ltd'))).toBe(false);
                }
            });

            it('treats a different query string as a different document', async () => {
                showTabAt('https://example.com/a?id=1');
                await backgroundMemory.buildOptimisedContext('query-session', 'Summarise the page', 1, null, pageA, [], 'hash-a', false, 11);

                showTabAt('https://example.com/a?id=2');
                const retry = await backgroundMemory.buildOptimisedContext('query-session', 'Hello', 1, null, null, [], null, false, 11);

                expect(pageMessages(retry)).toHaveLength(0);
            });

            it('keeps reusing stored page content after a fragment-only change', async () => {
                showTabAt('https://example.com/a#intro');
                await backgroundMemory.buildOptimisedContext('hash-session', 'Summarise the page', 1, null, pageA, [], 'hash-a', false, 11);

                showTabAt('https://example.com/a#details');
                const retry = await backgroundMemory.buildOptimisedContext('hash-session', 'Hello', 1, null, null, [], null, false, 11);

                expect(pageMessages(retry)).toHaveLength(1);
                expect(pageMessages(retry)[0].content).toContain('Alpha Ltd');
            });

            it('keeps reusing a legacy context stored without a URL', async () => {
                await backgroundMemory.storeContext('legacy-session', pageA, [], 'hash-a', 11);

                showTabAt('https://example.com/anything');
                const retry = await backgroundMemory.buildOptimisedContext('legacy-session', 'Hello', 1, null, null, [], null, false, 11);

                expect(pageMessages(retry)).toHaveLength(1);
            });
        });

        describe('tab isolation of stored page context (#29)', () => {
            const linkedInPage = 'LINKEDIN JOB: Senior Engineer at SecretCo. Salary 120k. ' + 'Details '.repeat(20);
            const pageMessages = (context) => context.filter(msg => /\[PAGE (CONTENT|SUMMARY)\]/.test(msg.content));

            it('does not reuse page content or summary stored by another tab in the same restored session', async () => {
                await backgroundMemory.buildOptimisedContext('restored-session', 'Summarise the page', 1, null, linkedInPage, [], 'hash-a', false, 11);
                await backgroundMemory.storeTurn('restored-session', 1, 'Summarise the page', 'Answer about the job');

                const laterTurn = await backgroundMemory.buildOptimisedContext('restored-session', 'And this thread?', 2, null, null, [], null, false, 22);
                const pageRequest = await backgroundMemory.buildOptimisedContext('restored-session', 'Explain the page', 2, null, null, [], null, false, 22);
                const firstTurn = await backgroundMemory.buildOptimisedContext('restored-session', 'Hello', 1, null, null, [], null, false, 22);

                for (const context of [laterTurn, pageRequest, firstTurn]) {
                    expect(pageMessages(context)).toHaveLength(0);
                    expect(context.some(msg => msg.content.includes('SecretCo'))).toBe(false);
                }
            });

            it('still reuses page context stored by the same tab', async () => {
                await backgroundMemory.buildOptimisedContext('same-tab-session', 'Summarise the page', 1, null, linkedInPage, [], 'hash-a', false, 11);

                const laterTurn = await backgroundMemory.buildOptimisedContext('same-tab-session', 'What is the salary?', 2, null, null, [], null, false, 11);

                expect(pageMessages(laterTurn)).toHaveLength(1);
                expect(pageMessages(laterTurn)[0].content).toContain('[PAGE SUMMARY]');
            });

            it('keeps two tabs with distinct sessions and pages apart', async () => {
                const hackerNewsPage = 'HN THREAD: Show HN discussion about compilers. ' + 'Comment '.repeat(20);
                await backgroundMemory.buildOptimisedContext('session-a', 'Summarise the page', 1, null, linkedInPage, [], 'hash-a', false, 11);
                await backgroundMemory.storeTurn('session-a', 1, 'Summarise the page', 'SecretCo pays 120k');
                await backgroundMemory.buildOptimisedContext('session-b', 'Summarise the page', 1, null, hackerNewsPage, [], 'hash-b', false, 22);
                await backgroundMemory.storeTurn('session-b', 1, 'Summarise the page', 'A compiler thread');

                const tabB = await backgroundMemory.buildOptimisedContext('session-b', 'Which comment is best?', 2, null, null, [], null, false, 22);
                const textB = tabB.map(msg => msg.content).join('\n');

                expect(textB).toContain('HN THREAD');
                expect(textB).toContain('A compiler thread');
                expect(textB).not.toContain('SecretCo');
                expect(textB).not.toContain('LINKEDIN');
            });

            it('keeps the last page stored for a session restored in two tabs without leaking it either way', async () => {
                const hackerNewsPage = 'HN THREAD: Show HN discussion about compilers. ' + 'Comment '.repeat(20);
                const textOf = (context) => context.map(msg => msg.content).join('\n');
                await backgroundMemory.buildOptimisedContext('shared-session', 'Summarise the page', 1, null, linkedInPage, [], 'hash-a', false, 11);
                await backgroundMemory.buildOptimisedContext('shared-session', 'Summarise the page', 2, null, hackerNewsPage, [], 'hash-b', false, 22);

                const tabA = textOf(await backgroundMemory.buildOptimisedContext('shared-session', 'Anything else?', 3, null, null, [], null, false, 11));
                const tabB = textOf(await backgroundMemory.buildOptimisedContext('shared-session', 'Anything else?', 3, null, null, [], null, false, 22));

                expect(tabA).not.toContain('HN THREAD');
                expect(tabA).not.toContain('SecretCo');
                expect(tabB).toContain('HN THREAD');
                expect(tabB).not.toContain('SecretCo');

                await backgroundMemory.buildOptimisedContext('shared-session', 'Summarise the page', 4, null, linkedInPage, [], 'hash-a', false, 11);
                const tabBAfter = textOf(await backgroundMemory.buildOptimisedContext('shared-session', 'Explain the page', 5, null, null, [], null, false, 22));
                const tabAAfter = textOf(await backgroundMemory.buildOptimisedContext('shared-session', 'Anything else?', 5, null, null, [], null, false, 11));

                expect(tabBAfter).not.toContain('SecretCo');
                expect(tabBAfter).not.toContain('HN THREAD');
                expect(tabAAfter).toContain('SecretCo');
                expect(tabAAfter).not.toContain('HN THREAD');
            });

            it('refuses to store context without an explicit session id', async () => {
                global.getActiveSessionId = vi.fn(async () => 'global-session');

                await expect(backgroundMemory.storeContext(null, linkedInPage, [], 'hash-a', 11)).rejects.toThrow('No session Id was provided.');
                expect(global.getActiveSessionId).not.toHaveBeenCalled();
                delete global.getActiveSessionId;
            });
        });

        it('builds context for turn 1', async () => {
            const context = await backgroundMemory.buildOptimisedContext(
                'session-1',
                'Hello',
                1,
                'System instructions',
                null, // Page content no longer auto-stored (Phase 5)
                []
            );

            expect(context).toBeDefined();
            expect(context.some(msg => msg.content === 'System instructions')).toBe(true);
            // Page content is no longer auto-included (Phase 5 - on-demand fetching)
            expect(context[context.length - 1].content).toBe('Hello');
        });

        it('does not include page content twice when a matching attachment exists', async () => {
            const pageContent = 'Page content here';
            const context = await backgroundMemory.buildOptimisedContext(
                'session-1',
                'Hello',
                1,
                null,
                pageContent,
                [
                    { id: 'page-att', cmd: 'page', type: 'snippet', content: pageContent }
                ],
                'hash-1'
            );

            expect(context.filter(msg => msg.content === `[PAGE CONTENT]:\n${pageContent}`)).toHaveLength(1);
            expect(context.some(msg => msg.content.includes('[ATTACHMENT'))).toBe(false);
        });

        it('includes recent turns', async () => {
            const memory = new BackgroundMemory();
            await memory.init();

            await memory.storeTurn('session-ctx', 1, 'First message', 'First response');

            const context = await memory.buildOptimisedContext(
                'session-ctx',
                'Second message',
                2,
                null,
                null,
                []
            );

            expect(context.some(msg => msg.content === 'First message')).toBe(true);
            expect(context.some(msg => msg.content === 'First response')).toBe(true);
        });

        it('includes current attachments in full with the final user prompt on later turns', async () => {
            const attachmentContent = 'Firm A\nLondon\nfirm-a@example.com\n\nFirm B\nLondon\nfirm-b@example.com';
            const context = await backgroundMemory.buildOptimisedContext(
                'session-attachment-late',
                'Extract the firms and email addresses.',
                3,
                null,
                null,
                [
                    {
                        id: 'selected-tbody',
                        type: 'snippet',
                        filename: 'Selected Element',
                        content: attachmentContent,
                        sourceUrl: 'https://example.test/results'
                    }
                ]
            );

            const finalMessage = context[context.length - 1];

            expect(finalMessage.role).toBe('user');
            expect(finalMessage.content).toContain('[ATTACHMENT SNIPPET] (Selected Element)');
            expect(finalMessage.content).toContain(attachmentContent);
            expect(finalMessage.content).toContain('[USER PROMPT]:\nExtract the firms and email addresses.');
        });
    });

    describe('deleteSession', () => {
        it('deletes all session data', async () => {
            await backgroundMemory.storeTurn('session-1', 1, 'Message', 'Response');
            await backgroundMemory.storeContext('session-1', 'Page', []);

            await backgroundMemory.deleteSession('session-1');

            const turns = await backgroundMemory.getRecentTurns('session-1', 10);
            const context = await backgroundMemory.getContext('session-1');

            expect(turns).toHaveLength(0);
            expect(context).toBeUndefined();
        });
    });

    describe('clearAll', () => {
        it('clears all stores', async () => {
            await backgroundMemory.storeTurn('session-1', 1, 'Message', 'Response');
            await backgroundMemory.storeContext('session-1', 'Page', []);

            await backgroundMemory.clearAll();

            const turns = await backgroundMemory.getRecentTurns('session-1', 10);
            const context = await backgroundMemory.getContext('session-1');

            expect(turns).toHaveLength(0);
            expect(context).toBeUndefined();
        });
    });

    describe('helper methods', () => {
        it('generates quick summary', () => {
            const summary = backgroundMemory.generateQuickSummary(
                'This is a user message',
                'This is an assistant response'
            );

            expect(summary).toContain('This is a user message');
            expect(summary).toContain('This is an assistant response');
        });

        it('extracts page summary', () => {
            const pageContent = '## Heading 1\n\nFirst paragraph with content.\n\n## Heading 2\n\nSecond paragraph.';
            const summary = backgroundMemory.extractPageSummary(pageContent);

            expect(summary).toContain('Heading');
            expect(summary.length).toBeLessThanOrEqual(300);
        });

        it('extracts attachment summary', () => {
            const attachment = {
                type: 'code',
                filename: 'test.js',
                content: 'const test = "hello world";'
            };

            const summary = backgroundMemory.extractAttachmentSummary(attachment);

            expect(summary).toContain('code');
            expect(summary).toContain('test.js');
        });

        it('estimates tokens', () => {
            const tokens = backgroundMemory.estimateTokens('Hello world this is a test');

            expect(tokens).toBeGreaterThan(0);
            expect(tokens).toBeLessThanOrEqual(10);
        });

        it('truncates text to token limit', () => {
            const longText = 'word '.repeat(200);
            const truncated = backgroundMemory.truncateToTokens(longText, 50);

            // Should be truncated + '...' (3 chars)
            expect(truncated.length).toBeLessThanOrEqual(50 * 4 + 3);
            expect(truncated).toContain('...');
        });

        it('does not truncate short text', () => {
            const shortText = 'Hello world';
            const result = backgroundMemory.truncateToTokens(shortText, 50);

            expect(result).toBe(shortText);
        });
    });

    describe('cloud embeddings (#247)', () => {
        afterEach(async () => {
            vi.unstubAllGlobals();
            vi.restoreAllMocks();
            await global.chrome.storage.sync.clear();
            await backgroundMemory.clearAll();
        });

        const setOptions = options => global.chrome.storage.sync.set({ [global.storageOptionKey]: options });

        it('skips embeddings quietly when only a direct cloud aiUrl is configured', async () => {
            await setOptions({
                aiUrl: 'https://ollama.com/api/chat',
                embedUrl: '',
                embeddingModel: 'embed',
                aiModel: 'glm-5.4'
            });
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

            await expect(backgroundMemory.generateEmbedding('hello')).resolves.toBeNull();
            await backgroundMemory.storeTurnWithEmbeddings('cloud-no-embed', 1, 1, 'Question', 'Answer');
            await backgroundMemory.storeToolCallEmbedding('cloud-no-embed', 1, 1, 'browse_url', 'result');

            expect(cloudKey.request).not.toHaveBeenCalled();
            expect(fetchSpy).not.toHaveBeenCalled();
            expect(errorSpy).not.toHaveBeenCalled();
            expect(await backgroundMemory.getRecentTurns('cloud-no-embed')).toHaveLength(1);
            expect(await backgroundMemory.query(STORES.EMBEDDINGS, 'sessionId', 'cloud-no-embed')).toHaveLength(0);
        });

        it('uses a separate embedUrl for a direct cloud endpoint', async () => {
            await setOptions({
                aiUrl: 'https://ollama.com/api/chat',
                embedUrl: 'http://localhost:11434/api/embed',
                embeddingModel: 'embed',
                aiModel: 'glm-5.4'
            });
            const fetchSpy = vi.fn(async () => ({
                ok: true,
                status: 200,
                statusText: 'OK',
                text: async () => JSON.stringify({ embedding: [0.25, 0.75] })
            }));
            vi.stubGlobal('fetch', fetchSpy);

            await backgroundMemory.storeTurnWithEmbeddings('cloud-separate-embed', 1, 1, 'Question', 'Answer');

            expect(cloudKey.request).toHaveBeenCalledTimes(2);
            expect(cloudKey.request.mock.calls.every(call => call[0] === 'http://localhost:11434/api/embed')).toBe(true);
            expect(fetchSpy).toHaveBeenCalledTimes(2);
            expect(await backgroundMemory.getRecentTurns('cloud-separate-embed')).toHaveLength(1);
            expect(await backgroundMemory.query(STORES.EMBEDDINGS, 'sessionId', 'cloud-separate-embed')).toHaveLength(2);
        });

        it('keeps derived embeddings working for a local endpoint', async () => {
            await setOptions({
                aiUrl: 'http://localhost:11434/api/chat',
                embedUrl: '',
                embeddingModel: 'embed',
                aiModel: 'llama3.2:latest'
            });
            const fetchSpy = vi.fn(async () => ({
                ok: true,
                status: 200,
                statusText: 'OK',
                text: async () => JSON.stringify({ embedding: [1, 0] })
            }));
            vi.stubGlobal('fetch', fetchSpy);

            await backgroundMemory.storeTurnWithEmbeddings('local-embed', 1, 1, 'Question', 'Answer');

            expect(cloudKey.request).toHaveBeenCalledTimes(2);
            expect(cloudKey.request.mock.calls.every(call => call[0] === 'http://localhost:11434/api/embed')).toBe(true);
            expect(await backgroundMemory.query(STORES.EMBEDDINGS, 'sessionId', 'local-embed')).toHaveLength(2);
        });

        it('skips stored vectors whose length differs from the query vector', async () => {
            const sessionId = 'mixed-vector-lengths';
            await backgroundMemory.storeTurn(sessionId, 1, 'Question', 'Answer');
            await backgroundMemory.storeEmbedding({
                sessionId, tabId: 1, turnNumber: 1, type: 'user', contentHash: 'hash-a', embedding: [1, 0]
            });
            await backgroundMemory.storeEmbedding({
                sessionId, tabId: 1, turnNumber: 1, type: 'assistant', contentHash: 'hash-b', embedding: [1, 0, 0]
            });
            vi.spyOn(backgroundMemory, 'generateEmbedding').mockResolvedValue([1, 0]);

            const results = await backgroundMemory.semanticSearch('query', { sessionId, threshold: 0 });

            expect(results).toHaveLength(1);
            expect(results[0].embedding).toEqual([1, 0]);
        });
    });

    describe('console helpers', () => {
        const catalogue = [
            { id: 'older', title: 'Older chat', lastAccessedAt: 100 },
            { id: 'newer', title: 'Newer chat', lastAccessedAt: 200 }
        ];

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it('getSessions returns the stored catalogue', async () => {
            await global.chrome.storage.local.set({ aiSessions: catalogue });

            expect(await dbHelpers.getSessions()).toEqual(catalogue);
        });

        it('getSessions returns an empty array when the catalogue is unset', async () => {
            expect(await dbHelpers.getSessions()).toEqual([]);
        });

        it('dump combines the IndexedDB stores with the stored catalogue', async () => {
            await backgroundMemory.storeTurn('newer', 1, 'Question', 'Answer');
            await backgroundMemory.storeContext('newer', 'Page text', []);
            await global.chrome.storage.local.set({ aiSessions: catalogue });

            const dump = await dbHelpers.dump();

            expect(Object.keys(dump)).toEqual(['conversations', 'context', 'embeddings', 'sessions']);
            expect(dump.conversations).toHaveLength(1);
            expect(dump.conversations[0].sessionId).toBe('newer');
            expect(dump.context[0].sessionId).toBe('newer');
            expect(dump.sessions).toEqual(catalogue);
        });

        it('debugShowMemory without an id dumps the most recently accessed stored session', async () => {
            await backgroundMemory.storeTurn('latest', 1, 'Question', 'Answer');
            await backgroundMemory.storeContext('latest', 'Page text', []);
            await global.chrome.storage.local.set({
                aiSessions: [...catalogue, { id: 'latest', title: 'Latest chat', lastAccessedAt: 300 }].reverse()
            });

            const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
            const table = vi.spyOn(console, 'table').mockImplementation(() => {});

            await debugShowMemory();

            expect(debug).toHaveBeenCalledWith('Session:', 'latest', '-', 'Latest chat');
            expect(table).toHaveBeenCalledTimes(1);
            expect(table.mock.calls[0][0]).toHaveLength(1);
            expect(table.mock.calls[0][0][0].sessionId).toBe('latest');
            expect(debug).toHaveBeenCalledWith('📄 Context:');
        });

        it('debugShowMemory with an explicit id does not need the catalogue', async () => {
            await backgroundMemory.storeTurn('manual', 1, 'Question', 'Answer');

            const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

            await debugShowMemory('manual');

            expect(warn).not.toHaveBeenCalled();
            expect(debug).toHaveBeenCalledWith('Session ID:', 'manual');
            expect(debug).not.toHaveBeenCalledWith('Session:', expect.anything(), '-', expect.anything());
        });

        it('debugShowMemory warns and returns when the catalogue is empty', async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

            await expect(debugShowMemory()).resolves.toBeUndefined();

            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(expect.stringContaining('no stored sessions'));
        });
    });

    describe('message provenance (#203)', () => {
        const clean = (userOutside, assistantOutside = userOutside) => ({ userOutside, assistantOutside });
        const history = context => context.find(message => message.content.startsWith('[REFERENCE MATERIAL]') && message.content.includes('[HISTORY]'));

        it('persists both flags of a stored turn', async () => {
            await backgroundMemory.storeTurn('flags', 1, 'Question', 'Answer', clean(false));
            await backgroundMemory.storeTurn('flags', 2, 'Question 2', 'Answer 2', clean(false, true));

            const [first, second] = await backgroundMemory.getRecentTurns('flags', 2);

            expect(first).toMatchObject({ userOutside: false, assistantOutside: false });
            expect(second).toMatchObject({ userOutside: false, assistantOutside: true });
        });

        it('marks every message of a typed session clean', async () => {
            await backgroundMemory.storeTurn('clean-session', 1, 'Hello', 'Hi', clean(false));

            const context = await backgroundMemory.buildOptimisedContext('clean-session', 'Next', 2, 'System', null, [], null);

            expect(context.map(message => message.content)).toEqual(['System', 'Hello', 'Hi', 'Next']);
            expect(context.every(isCleanMessage)).toBe(true);
        });

        it('leaves a turn stored without flags outside', async () => {
            await backgroundMemory.storeTurn('legacy-session', 1, 'Hello', 'Hi');

            const context = await backgroundMemory.buildOptimisedContext('legacy-session', 'Next', 2, null, null, [], null);
            const [question, answer] = context.filter(message => message.content !== 'Next');

            expect(isCleanMessage(question)).toBe(false);
            expect(isCleanMessage(answer)).toBe(false);
            expect(isCleanMessage(context.at(-1))).toBe(true);
        });

        it('keeps the assistant reply outside when only the prompt was typed', async () => {
            await backgroundMemory.storeTurn('mixed-session', 1, 'Hello', 'Hi', clean(false, true));

            const context = await backgroundMemory.buildOptimisedContext('mixed-session', 'Next', 2, null, null, [], null);

            expect(isCleanMessage(context.find(message => message.content === 'Hello'))).toBe(true);
            expect(isCleanMessage(context.find(message => message.content === 'Hi'))).toBe(false);
        });

        it('marks page content and the stored page summary outside', async () => {
            const page = 'PAGE BODY ' + 'row '.repeat(80);
            const first = await backgroundMemory.buildOptimisedContext('page-session', 'Summarise', 1, null, page, [], 'hash', false, 3);
            const pageBlock = first.find(message => message.content.startsWith('[PAGE CONTENT]:'));

            expect(pageBlock).toBeDefined();
            expect(isCleanMessage(pageBlock)).toBe(false);

            await backgroundMemory.storeTurn('page-session', 1, 'Summarise', 'Done', clean(false, true));

            const second = await backgroundMemory.buildOptimisedContext('page-session', 'And?', 2, null, null, [], null, false, 3);
            const summary = second.find(message => message.content.includes('[PAGE SUMMARY]'));

            expect(summary).toBeDefined();
            expect(isCleanMessage(summary)).toBe(false);
        });

        it('keeps the prompt and later attachment blocks outside', async () => {
            const attachment = { id: 'a1', type: 'file', filename: 'report.txt', content: 'File body' };
            const first = await backgroundMemory.buildOptimisedContext('attached', 'Check this', 1, null, null, [attachment], null);

            expect(isCleanMessage(first.at(-1))).toBe(false);

            await backgroundMemory.storeTurn('attached', 1, 'Check this', 'Checked', clean(true));

            const later = await backgroundMemory.buildOptimisedContext('attached', 'And?', 2, null, null, [], null);
            const block = later.find(message => message.content.startsWith('[ATTACHMENT FILE]'));

            expect(block).toBeDefined();
            expect(isCleanMessage(block)).toBe(false);
        });

        it('keeps a history summary clean only when every summarised turn is clean', async () => {
            for (const [sessionId, flag] of [['clean-history', false], ['outside-history', true]]) {
                for (let turn = 1; turn <= 4; turn += 1) {
                    await backgroundMemory.storeTurn(sessionId, turn, `Question ${turn}`, `Answer ${turn}`,
                        clean(turn === 1 ? flag : false));
                }
            }

            const cleanContext = await backgroundMemory.buildOptimisedContext('clean-history', 'Next', 5, null, null, [], null);
            const outsideContext = await backgroundMemory.buildOptimisedContext('outside-history', 'Next', 5, null, null, [], null);

            expect(isCleanMessage(history(cleanContext))).toBe(true);
            expect(isCleanMessage(history(outsideContext))).toBe(false);
        });

        it('keeps the flags of the remaining turns when an edit truncates the session', async () => {
            await backgroundMemory.storeTurn('edited', 1, 'Keep question', 'Keep answer', clean(false));
            await backgroundMemory.storeTurn('edited', 2, 'Edited question', 'Removed answer', clean(true));
            await backgroundMemory.storeTurn('edited', 3, 'Later question', 'Later answer', clean(true));

            await backgroundMemory.truncateSession('edited', 2);

            const turns = await backgroundMemory.getRecentTurns('edited', 5);
            const context = await backgroundMemory.buildOptimisedContext('edited', 'Replacement', 2, null, null, [], null);

            expect(turns.map(turn => turn.turnNumber)).toEqual([1]);
            expect(context.map(message => message.content)).toEqual(['Keep question', 'Keep answer', 'Replacement']);
            expect(context.every(isCleanMessage)).toBe(true);
        });
    });
});
