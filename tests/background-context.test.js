import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backgroundCode = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf-8');
const utilsCode = fs.readFileSync(path.join(__dirname, '../src/jslib/utils.js'), 'utf-8');
const memorySource = fs.readFileSync(path.join(__dirname, '../src/background-memory.js'), 'utf-8');

const extractOptional = name => {
    const match = backgroundCode.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}\\n`));
    return match ? match[0] : '';
};
const sessionTurnNumberCode = utilsCode.match(/function getSessionTurnNumber\([\s\S]*?\n}\n/)[0];
const fetchDataActionCode = backgroundCode.match(/async function fetchDataAction\([\s\S]*?\n}\n/)[0];
const requestHelpersCode = [
    backgroundCode.match(/const MAX_REJECTED_TOOL_ROUNDS = \d+;/)[0],
    ...['registerRequestController', 'unregisterRequestController', 'throwIfRequestCancelled', 'sendStreamAbort',
        'createStreamRequestId', 'sendStreamError', 'wasTerminalMessageDelivered', 'getOfferedToolNames',
        'getToolCallRejection', 'getRejectedToolCallMessage']
        .map(name => backgroundCode.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}\\n`))[0])
].join('\n');
const roleBoundaryCode = [
    memorySource.match(/const REFERENCE_MATERIAL_NOTICE = .*;\n/)[0],
    memorySource.match(/function formatReferenceMaterial\([\s\S]*?\n}\n/)[0],
    memorySource.match(/const REFERENCE_MESSAGES = new WeakSet\(\);\n/)[0],
    memorySource.match(/function createReferenceMessage\([\s\S]*?\n}\n/)[0],
    memorySource.match(/function isReferenceMessage\([\s\S]*?\n}\n/)[0],
    ...['selectSystemInstructions', 'enforceSystemRoleBoundary', 'normaliseModelReplyMessage']
        .map(name => backgroundCode.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0])
].join('\n');
const contextCode = [
    backgroundCode.match(/const AUTOMATIC_CONTEXT_WINDOW_LIMIT = \d+;\nconst CONTEXT_NEARLY_FULL_RATIO = [\d.]+;\n/)?.[0] || '',
    ...['parsePositiveInteger', 'getTokenCount', 'getUsedContextTokens', 'getContextErrorMessage', 'isContextOverflowError',
        'formatContextOverflowWarning', 'formatNearlyFullContextWarning', 'isCloudModelRequest'].map(extractOptional)
].join('\n');

const loadFetchDataAction = deps => new Function('deps', `with (deps) {
${sessionTurnNumberCode}
${contextCode}
${requestHelpersCode}
${roleBoundaryCode}
${fetchDataActionCode};
return fetchDataAction;
}`)(deps);

const sender = { tab: { id: 1, url: 'https://origin.example/' } };
const finalReply = content => ({ message: { role: 'assistant', content } });

function createEnv({ fetchResponses = [], replies = [], cachedModels = {}, sessionOverrides = {}, tools = false, promptTools = [], canUseTools = false, requestUrl = 'http://localhost:11434/api/chat', laiOptions = {} } = {}) {
    const sentBodies = [];
    const fetchQueue = [...fetchResponses];
    const replyQueue = [...replies];
    const deps = {
        controllers: new Map(),
        originRequestControllers: new Map(),
        liveStreamStates: new Map(),
        tabState: { remove: vi.fn(async () => undefined) },
        streamRequestState: {
            sweepExpired: vi.fn(async () => undefined),
            checkpoint: vi.fn(async () => true),
            remove: vi.fn(async () => undefined),
            removeForTab: vi.fn(async () => undefined)
        },
        manifest: { name: 'Local AI helper' },
        getLineNumber: () => 'test',
        console: { debug: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
        chrome: { runtime: {}, tabs: { sendMessage: vi.fn(async () => undefined), get: vi.fn(async id => ({ id })) } },
        getLaiOptions: vi.fn(async () => ({ toolFunc: '', debug: false, ...laiOptions })),
        createSkillLibrary: () => ({ list: async () => [] }),
        getPromptTools: vi.fn(async () => promptTools),
        getInternalToolNames: () => promptTools.map(tool => tool?.function?.name).filter(Boolean),
        getAiUrl: vi.fn(async () => requestUrl),
        showUIMessage: vi.fn(),
        validateAndGetTabId: vi.fn(async () => null),
        getAiModel: vi.fn(async () => 'model'),
        resolveModelNameForRequest: vi.fn(async model => model),
        applyAutomaticModelOptions: vi.fn(async data => data),
        getSessionForRequest: vi.fn(async sessionId => ({ id: sessionId, messages: [], titleGenerated: true, ...sessionOverrides })),
        missingSessionMessage: 'No chat session was identified for this request. Please reload the page and try again.',
        getCachedModelInfo: vi.fn(async (apiUrl, modelName) => cachedModels[modelName] ?? null),
        backgroundMemory: {
            buildOptimisedContext: vi.fn(async () => [{ role: 'user', content: 'hi' }]),
            getContext: vi.fn(async () => ({})),
            storeToolCallEmbedding: vi.fn(async () => undefined),
            storeTurnWithEmbeddings: vi.fn(async () => undefined)
        },
        getVisibleSessionMessages: messages => messages,
        saveSession: vi.fn(async () => true),
        modelCanUseTools: vi.fn(async () => canUseTools),
        dumpInFrontConsole: vi.fn(async () => undefined),
        fetch: vi.fn(async (url, options) => {
            sentBodies.push(JSON.parse(options.body));
            const next = fetchQueue.shift() ?? { ok: true, status: 200 };
            if (!next.ok) {
                return {
                    ok: false,
                    status: next.status,
                    statusText: next.statusText ?? '',
                    clone: () => ({ text: async () => JSON.stringify(next.body) }),
                    json: async () => next.body
                };
            }
            return { ok: true, status: next.status ?? 200 };
        }),
        consumeStreamResponse: vi.fn(async () => {
            const next = replyQueue.shift() ?? finalReply('Final answer');
            return { responseText: JSON.stringify(next), body: next };
        }),
        resolveToolCalls: vi.fn(async () => 'tool result'),
        updateUIStatusBar: vi.fn(async () => undefined),
        checkResponseTextAndBody: vi.fn(async () => undefined),
        sanitizeAssistantMessageForHistory: message => message,
        handleStreamEnd: vi.fn(async () => undefined),
        handleResponse: vi.fn(async () => undefined),
        generateAndUpdateSessionTitle: vi.fn(async () => undefined),
        createNavigationSession: vi.fn(() => ({ id: 'nav' })),
        disposeNavigationSession: vi.fn(async () => undefined)
    };
    const fetchDataAction = loadFetchDataAction(deps);
    const run = (data = {}) => fetchDataAction({
        action: 'fetchData',
        url: requestUrl,
        tools,
        data: { userInput: 'Prompt', ...data },
        sessionId: 'session-1'
    }, sender);
    return { deps, run, sentBodies };
}

const overflowError = 'request (1528 tokens) exceeds the available context size (1024 tokens), try increasing it';
const overflowWarning = 'This prompt needs 1,528 tokens, but the context size is 1,024. Ollama leaves out part of the text. Raise the context size (num_ctx), or send less text.';

describe('context size handling (#249)', () => {
    describe('overflow warning', () => {
        it('warns once, retries without truncate and delivers the reply', async () => {
            const env = createEnv({
                fetchResponses: [
                    { ok: false, status: 400, body: { error: overflowError } },
                    { ok: true, status: 200 }
                ],
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 100, eval_count: 20 }]
            });

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('success');
            expect(env.deps.fetch).toHaveBeenCalledTimes(2);
            expect(env.sentBodies[0].truncate).toBe(false);
            expect(env.sentBodies[1]).not.toHaveProperty('truncate');
            expect(env.deps.showUIMessage).toHaveBeenCalledTimes(1);
            expect(env.deps.showUIMessage).toHaveBeenCalledWith(overflowWarning, 'warning', sender.tab);
            expect(env.deps.handleStreamEnd).toHaveBeenCalled();
        });

        it('reads well when the error carries no token numbers', async () => {
            const env = createEnv({
                fetchResponses: [
                    { ok: false, status: 400, body: { error: 'request exceeds the context length' } },
                    { ok: true, status: 200 }
                ]
            });

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('success');
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(
                'This prompt needs more tokens than the context size allows. Ollama leaves out part of the text. Raise the context size (num_ctx), or send less text.',
                'warning',
                sender.tab
            );
        });

        it('warns when a later tool round overflows and retries that round without truncate', async () => {
            const browseTool = { type: 'function', function: { name: 'browse_url', parameters: { type: 'object', properties: {} } } };
            const env = createEnv({
                tools: true,
                promptTools: [browseTool],
                canUseTools: true,
                fetchResponses: [
                    { ok: true, status: 200 },
                    { ok: false, status: 400, body: { error: overflowError, eval_count: 600 } },
                    { ok: true, status: 200 }
                ],
                replies: [
                    { eval_count: 4, message: { role: 'assistant', content: '', tool_calls: [{ type: 'function', function: { name: 'browse_url', arguments: { url: 'https://a.example/' } } }] } },
                    { message: { role: 'assistant', content: 'Final' }, prompt_eval_count: 100, eval_count: 20 }
                ]
            });

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('success');
            expect(env.deps.fetch).toHaveBeenCalledTimes(3);
            expect(env.sentBodies[0].truncate).toBe(false);
            expect(env.sentBodies[1].truncate).toBe(false);
            expect(env.sentBodies[2]).not.toHaveProperty('truncate');
            expect(env.deps.resolveToolCalls).toHaveBeenCalledTimes(1);
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(overflowWarning, 'warning', sender.tab);
            expect(env.deps.handleStreamEnd.mock.calls[0].at(-1)).toEqual({ input: null, output: 24 });
        });

        it('keeps truncate false on every successful tool round', async () => {
            const browseTool = { type: 'function', function: { name: 'browse_url', parameters: { type: 'object', properties: {} } } };
            const env = createEnv({
                tools: true,
                promptTools: [browseTool],
                canUseTools: true,
                fetchResponses: [
                    { ok: true, status: 200 },
                    { ok: true, status: 200 }
                ],
                replies: [
                    { message: { role: 'assistant', content: '', tool_calls: [{ type: 'function', function: { name: 'browse_url', arguments: { url: 'https://a.example/' } } }] } },
                    { message: { role: 'assistant', content: 'Final' } }
                ]
            });

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('success');
            expect(env.deps.fetch).toHaveBeenCalledTimes(2);
            expect(env.sentBodies[0].truncate).toBe(false);
            expect(env.sentBodies[1].truncate).toBe(false);
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        });

        it('does not warn again or send truncate in a later tool round', async () => {
            const env = createEnv({
                fetchResponses: [
                    { ok: false, status: 400, body: { error: overflowError } },
                    { ok: true, status: 200 },
                    { ok: true, status: 200 }
                ],
                replies: [
                    { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'ext_tool', arguments: {} } }] } },
                    { message: { role: 'assistant', content: 'Final' }, prompt_eval_count: 700, eval_count: 200 }
                ]
            });

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('success');
            expect(env.deps.fetch).toHaveBeenCalledTimes(3);
            expect(env.sentBodies[0].truncate).toBe(false);
            expect(env.sentBodies[1]).not.toHaveProperty('truncate');
            expect(env.sentBodies[2]).not.toHaveProperty('truncate');
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(overflowWarning, 'warning', sender.tab);
        });

        it('keeps another HTTP 400 as an error and does not retry', async () => {
            const env = createEnv({
                fetchResponses: [{ ok: false, status: 400, body: { error: 'invalid model' } }]
            });

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('error');
            expect(result.message).toContain('400');
            expect(env.deps.fetch).toHaveBeenCalledTimes(1);
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        });

        it('sends no truncate when num_ctx is absent', async () => {
            const env = createEnv({ replies: [finalReply('Answer')] });

            const result = await env.run();

            expect(result.status).toBe('success');
            expect(env.sentBodies[0]).not.toHaveProperty('truncate');
        });
    });

    describe('nearly full warning', () => {
        it('warns at 90 percent of the context', async () => {
            const env = createEnv({
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 500, eval_count: 400 }]
            });

            const result = await env.run({ options: { num_ctx: 1000 } });

            expect(result.status).toBe('success');
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(
                'This conversation uses 900 of 1,000 context tokens. Older text will soon be left out. Raise the context size (num_ctx), or start a new session.',
                'warning',
                sender.tab
            );
        });

        it('says that the context is full when the reply ran past it', async () => {
            const env = createEnv({
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 904, eval_count: 669 }]
            });

            await env.run({ options: { num_ctx: 1300 } });

            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(
                'This conversation has filled the context of 1,300 tokens. Older text is now left out. Raise the context size (num_ctx), or start a new session.',
                'warning', sender.tab);
        });

        it('uses the fullest round when the final tool round is smaller', async () => {
            const env = createEnv({
                tools: true,
                promptTools: [{ type: 'function', function: { name: 'get_date' } }],
                canUseTools: true,
                replies: [
                    { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'get_date', arguments: {} } }] }, prompt_eval_count: 900, eval_count: 20 },
                    { message: { role: 'assistant', content: 'Final' }, prompt_eval_count: 200, eval_count: 20 }
                ]
            });

            await env.run({ options: { num_ctx: 1000 } });

            expect(env.deps.handleStreamEnd.mock.calls[0].at(-1)).toEqual({ input: 1100, output: 40 });
            expect(JSON.stringify(env.sentBodies)).not.toContain('replyTokens');
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(
                expect.stringContaining('uses 920 of 1,000 context tokens'), 'warning', sender.tab);
        });

        it('does not warn below 90 percent of the context', async () => {
            const env = createEnv({
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 500, eval_count: 399 }]
            });

            const result = await env.run({ options: { num_ctx: 1000 } });

            expect(result.status).toBe('success');
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        });

        it.each([
            ['missing prompt count', { eval_count: 400 }],
            ['missing reply count', { prompt_eval_count: 500 }],
            ['non-numeric prompt count', { prompt_eval_count: 'many', eval_count: 400 }],
            ['null reply count', { prompt_eval_count: 500, eval_count: null }]
        ])('does not warn with %s', async (_label, counts) => {
            const env = createEnv({
                replies: [{ message: { role: 'assistant', content: 'Answer' }, ...counts }]
            });

            const result = await env.run({ options: { num_ctx: 1000 } });

            expect(result.status).toBe('success');
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        });

        it('does not warn for a cloud model', async () => {
            const env = createEnv({
                cachedModels: { model: { source: 'cloud' } },
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 500, eval_count: 400 }]
            });

            const result = await env.run({ options: { num_ctx: 1000 } });

            expect(result.status).toBe('success');
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        });

        it('does not warn after an overflow warning', async () => {
            const env = createEnv({
                fetchResponses: [
                    { ok: false, status: 400, body: { error: overflowError } },
                    { ok: true, status: 200 }
                ],
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 700, eval_count: 200 }]
            });

            const result = await env.run({ options: { num_ctx: 1000 } });

            expect(result.status).toBe('success');
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(overflowWarning, 'warning', sender.tab);
        });
    });

    describe('title request', () => {
        it('passes the request num_ctx and model to the title updater', async () => {
            const env = createEnv({ sessionOverrides: { titleGenerated: false }, replies: [finalReply('Answer')] });

            const result = await env.run({ options: { num_ctx: 1000 } });

            expect(result.status).toBe('success');
            expect(env.deps.generateAndUpdateSessionTitle).toHaveBeenCalledExactlyOnceWith('Prompt', 'session-1', sender.tab, 1000, 'model');
        });
    });

    describe('direct Ollama Cloud', () => {
        const directUrl = 'https://ollama.com/api/chat';

        it('refuses a missing key without sending the request and keeps the prompt in the session', async () => {
            const env = createEnv({ requestUrl: directUrl, laiOptions: { aiUrl: directUrl } });
            const cloudKey = { isDirect: () => true, has: vi.fn(async () => false), request: vi.fn() };
            env.deps.cloudKey = cloudKey;

            const result = await env.run({ userInput: 'Keep this prompt' });

            expect(result).toEqual({ status: 'error', message: 'Ollama Cloud needs an API key. Enter it in Options.' });
            expect(cloudKey.request).not.toHaveBeenCalled();
            expect(env.deps.fetch).not.toHaveBeenCalled();
            const saved = env.deps.saveSession.mock.calls.at(-1)?.[0];
            expect(saved?.messages).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'user', content: 'Keep this prompt' })
            ]));
        });

        it.each([401, 403])('reports a refused key for HTTP %s', async status => {
            const env = createEnv({ requestUrl: directUrl, laiOptions: { aiUrl: directUrl } });
            const response = {
                ok: false,
                status,
                statusText: 'Refused',
                clone: () => ({ text: async () => JSON.stringify({ error: 'unauthorized' }) }),
                json: async () => ({ error: 'unauthorized' })
            };
            const cloudKey = { isDirect: () => true, has: vi.fn(async () => true), request: vi.fn(async () => response) };
            env.deps.cloudKey = cloudKey;

            const result = await env.run({ userInput: 'Keep this prompt' });

            expect(result).toEqual({ status: 'error', message: 'Ollama Cloud refused the key. Check it in Options.' });
            expect(cloudKey.request).toHaveBeenCalledTimes(1);
            const saved = env.deps.saveSession.mock.calls.at(-1)?.[0];
            expect(saved?.messages).toEqual(expect.arrayContaining([
                expect.objectContaining({ role: 'user', content: 'Keep this prompt' })
            ]));
        });

        it('sends direct chat through cloudKey.request without the local context checks', async () => {
            const env = createEnv({
                requestUrl: directUrl,
                laiOptions: { aiUrl: directUrl },
                replies: [{ message: { role: 'assistant', content: 'Answer' }, prompt_eval_count: 900, eval_count: 100 }]
            });
            const cloudKey = {
                isDirect: () => true,
                has: vi.fn(async () => true),
                request: vi.fn((url, init) => env.deps.fetch(url, init))
            };
            env.deps.cloudKey = cloudKey;

            const result = await env.run({ options: { num_ctx: 1024 } });

            expect(result.status).toBe('success');
            expect(cloudKey.request).toHaveBeenCalledTimes(1);
            expect(env.sentBodies[0]).not.toHaveProperty('truncate');
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        });

        it('does not offer conversation history search without an embedding endpoint', async () => {
            const searchTool = { type: 'function', function: { name: 'search_conversation_history', parameters: { type: 'object', properties: {} } } };
            const otherTool = { type: 'function', function: { name: 'browse_url', parameters: { type: 'object', properties: {} } } };
            const env = createEnv({
                requestUrl: directUrl,
                laiOptions: { aiUrl: directUrl },
                tools: true,
                promptTools: [searchTool, otherTool],
                canUseTools: true
            });
            env.deps.cloudKey = {
                isDirect: () => true,
                has: vi.fn(async () => true),
                request: vi.fn((url, init) => env.deps.fetch(url, init))
            };

            const result = await env.run();

            expect(result.status).toBe('success');
            expect(env.sentBodies[0].tools.map(tool => tool.function.name)).toEqual(['browse_url']);
        });

        it('offers conversation history search when a separate embedUrl is set', async () => {
            const searchTool = { type: 'function', function: { name: 'search_conversation_history', parameters: { type: 'object', properties: {} } } };
            const env = createEnv({
                requestUrl: directUrl,
                laiOptions: { aiUrl: directUrl, embedUrl: 'http://localhost:11434/api/embed' },
                tools: true,
                promptTools: [searchTool],
                canUseTools: true
            });
            env.deps.cloudKey = {
                isDirect: () => true,
                has: vi.fn(async () => true),
                request: vi.fn((url, init) => env.deps.fetch(url, init))
            };

            const result = await env.run();

            expect(result.status).toBe('success');
            expect(env.sentBodies[0].tools.map(tool => tool.function.name)).toEqual(['search_conversation_history']);
        });
    });

    describe('isCloudModelRequest', () => {
        const loadIsCloudModelRequest = deps => new Function('deps', `with (deps) { ${contextCode}; return isCloudModelRequest; }`)(deps);

        it('treats every direct Ollama Cloud endpoint model as cloud', async () => {
            const isCloudModelRequest = loadIsCloudModelRequest({
                cloudKey: { isDirect: () => true },
                getCachedModelInfo: vi.fn()
            });

            await expect(isCloudModelRequest(['glm-5.4'], 'https://ollama.com/api/chat')).resolves.toBe(true);
        });
    });
});
