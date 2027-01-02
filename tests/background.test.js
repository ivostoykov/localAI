import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backgroundCode = fs.readFileSync(
    path.join(__dirname, '../src/background.js'),
    'utf-8'
);

const utilsCode = fs.readFileSync(
    path.join(__dirname, '../src/jslib/utils.js'),
    'utf-8'
);
const sessionVisibilityCode = ['isSessionContextMessage', 'isVisibleSessionMessage', 'getVisibleSessionMessages', 'getSessionTurnNumber']
    .map(name => utilsCode.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0]).join('\n');

// Extract only the pure functions we want to test
const processTextChunkCode = backgroundCode.match(/function processTextChunk\([\s\S]*?\n}\n/)[0];
const getLastConsecutiveUserRecordsCode = backgroundCode.match(/function getLastConsecutiveUserRecords\([\s\S]*?\n}\n/)[0];
const getLineNumberCode = 'function getLineNumber() { return "test:1"; }';
const isMessagePersistableCode = utilsCode.match(/function isMessagePersistable\([\s\S]*?\n}\n/)[0];
const sanitizeAssistantMessageForHistoryCode = backgroundCode.match(/function sanitizeAssistantMessageForHistory\([\s\S]*?\n}\n/)[0];
const normaliseStreamLineCode = backgroundCode.match(/function normaliseStreamLine\([\s\S]*?\n}\n/)[0];
const mergeStreamChunkBodyCode = backgroundCode.match(/function mergeStreamChunkBody\([\s\S]*?\n}\n/)[0];
const getStreamChunkUiPayloadCode = backgroundCode.match(/function getStreamChunkUiPayload\([\s\S]*?\n}\n/)[0];
const isUiReceiverUnavailableErrorCode = backgroundCode.match(/function isUiReceiverUnavailableError\([\s\S]*?\n}\n/)[0];
const sendStreamChunkToUiCode = backgroundCode.match(/async function sendStreamChunkToUi\([\s\S]*?\n}\n/)[0];
const consumeStreamResponseCode = backgroundCode.match(/async function consumeStreamResponse\([\s\S]*?\n}\n/)[0];
const parsePositiveIntegerCode = backgroundCode.match(/function parsePositiveInteger\([\s\S]*?\n}\n/)[0];
const automaticContextWindowLimitCode = backgroundCode.match(/const AUTOMATIC_CONTEXT_WINDOW_LIMIT = \d+;\nconst CONTEXT_NEARLY_FULL_RATIO = [\d.]+;\n/)[0];
const mcpContextWarningCode = backgroundCode.match(/const MCP_CONTEXT_WARNING_RATIO = [\d.]+;\n/)[0];
const formatMcpToolContextWarningCode = backgroundCode.match(/function formatMcpToolContextWarning\([\s\S]*?\n}\n/)[0];
const getMcpContextWindowCode = backgroundCode.match(/async function getMcpContextWindow\([\s\S]*?\n}\n/)[0];
const getAutomaticContextWindowCode = backgroundCode.match(/async function getAutomaticContextWindow\([\s\S]*?\n}\n/)[0];
const applyAutomaticModelOptionsCode = backgroundCode.match(/async function applyAutomaticModelOptions\([\s\S]*?\n}\n/)[0];
const handleResponseCode = backgroundCode.match(/async function handleResponse\([\s\S]*?\n}\n/)[0];
const handleStreamEndCode = backgroundCode.match(/async function handleStreamEnd\([\s\S]*?\n}\n/)[0];
const getLaiOptionsCode = backgroundCode.match(/async function getLaiOptions\([\s\S]*?\n}\n/)[0];

const generateAndUpdateSessionTitleCode = backgroundCode.match(/async function generateAndUpdateSessionTitle\([\s\S]*?\n}\n/)[0];
const normaliseGeneratedTitleCode = backgroundCode.match(/function normaliseGeneratedTitle\([\s\S]*?\n}\n/)[0];
const stripReasoningFromContentCode = backgroundCode.match(/function stripReasoningFromContent\([\s\S]*?\n}\n/)[0];
const generateSessionTitleCode = backgroundCode.match(/async function generateSessionTitle\([\s\S]*?\n}\n/)[0];
const resolveModelNameForRequestCode = backgroundCode.match(/async function resolveModelNameForRequest\([\s\S]*?\n}\n/)[0];
const modelCanThinkCode = backgroundCode.match(/async function modelCanThink\([\s\S]*?\n}\n/)[0];
const modelCanUseToolsCode = backgroundCode.match(/async function modelCanUseTools\([\s\S]*?\n}\n/)[0];
const validateModelInfoCacheCode = backgroundCode.match(/async function validateModelInfoCache\([\s\S]*?\n}\n/)[0];
const getOfferedToolNamesCode = backgroundCode.match(/function getOfferedToolNames\([\s\S]*?\n}\n/)[0];
const toolCallRejectionCode = ['getToolCallRejection', 'getRejectedToolCallMessage'].map(name => backgroundCode.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0]).join('\n');
const memorySource = fs.readFileSync(path.join(__dirname, '../src/background-memory.js'), 'utf-8');
const roleBoundaryCode = [
    memorySource.match(/const REFERENCE_MATERIAL_NOTICE = .*;\n/)[0],
    memorySource.match(/function formatReferenceMaterial\([\s\S]*?\n}\n/)[0],
    memorySource.match(/const REFERENCE_MESSAGES = new WeakSet\(\);\n/)[0],
    memorySource.match(/function createReferenceMessage\([\s\S]*?\n}\n/)[0],
    memorySource.match(/function isReferenceMessage\([\s\S]*?\n}\n/)[0],
    ...['selectSystemInstructions', 'enforceSystemRoleBoundary', 'normaliseModelReplyMessage']
        .map(name => backgroundCode.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0])
].join('\n');
const toolGateCode = `${backgroundCode.match(/const MAX_REJECTED_TOOL_ROUNDS = \d+;/)[0]}\n${parsePositiveIntegerCode}\n${getOfferedToolNamesCode}\n${toolCallRejectionCode}`;

const testFunctionsCode = `
${processTextChunkCode}
${getLastConsecutiveUserRecordsCode}
${getLineNumberCode}
${isMessagePersistableCode}
${sanitizeAssistantMessageForHistoryCode}
${normaliseStreamLineCode}
${mergeStreamChunkBodyCode}
${getStreamChunkUiPayloadCode}
${isUiReceiverUnavailableErrorCode}
${parsePositiveIntegerCode}
${automaticContextWindowLimitCode}
${mcpContextWarningCode}
${formatMcpToolContextWarningCode}
${getMcpContextWindowCode}
${getAutomaticContextWindowCode}
${applyAutomaticModelOptionsCode}
${handleResponseCode}
${handleStreamEndCode}
${sessionVisibilityCode}
${generateAndUpdateSessionTitleCode}
${normaliseGeneratedTitleCode}
${stripReasoningFromContentCode}
${resolveModelNameForRequestCode}
${modelCanThinkCode}
${modelCanUseToolsCode}
${validateModelInfoCacheCode}

return { processTextChunk, getLastConsecutiveUserRecords, getLineNumber, isMessagePersistable, sanitizeAssistantMessageForHistory, normaliseStreamLine, mergeStreamChunkBody, getStreamChunkUiPayload, isUiReceiverUnavailableError, parsePositiveInteger, formatMcpToolContextWarning, getMcpContextWindow, getAutomaticContextWindow, applyAutomaticModelOptions, handleResponse, handleStreamEnd, getVisibleSessionMessages, generateAndUpdateSessionTitle, normaliseGeneratedTitle, stripReasoningFromContent, resolveModelNameForRequest, modelCanThink, modelCanUseTools, validateModelInfoCache };
`;

const executeTestFunctions = new Function(testFunctionsCode);
const loadConsumeStreamResponse = new Function('deps', `with (deps) { ${normaliseStreamLineCode}\n${mergeStreamChunkBodyCode}\n${getStreamChunkUiPayloadCode}\n${isUiReceiverUnavailableErrorCode}\n${sendStreamChunkToUiCode}\n${consumeStreamResponseCode}; return consumeStreamResponse; }`);
const loadTitleGeneration = new Function('deps', `with (deps) {
${normaliseGeneratedTitleCode}
${stripReasoningFromContentCode}
${parsePositiveIntegerCode}
${generateSessionTitleCode}
return { generateSessionTitle };
}`);

let processTextChunk, getLastConsecutiveUserRecords, getLineNumber, isMessagePersistable, sanitizeAssistantMessageForHistory, normaliseStreamLine, mergeStreamChunkBody, getStreamChunkUiPayload, isUiReceiverUnavailableError, parsePositiveInteger, formatMcpToolContextWarning, getMcpContextWindow, getAutomaticContextWindow, applyAutomaticModelOptions, handleResponse, handleStreamEnd, getVisibleSessionMessages, generateAndUpdateSessionTitle, normaliseGeneratedTitle, stripReasoningFromContent, resolveModelNameForRequest, modelCanThink, modelCanUseTools, validateModelInfoCache;

describe('background.js', () => {
    beforeEach(() => {
        const exports = executeTestFunctions();
        processTextChunk = exports.processTextChunk;
        getLastConsecutiveUserRecords = exports.getLastConsecutiveUserRecords;
        getLineNumber = exports.getLineNumber;
        isMessagePersistable = exports.isMessagePersistable;
        sanitizeAssistantMessageForHistory = exports.sanitizeAssistantMessageForHistory;
        normaliseStreamLine = exports.normaliseStreamLine;
        mergeStreamChunkBody = exports.mergeStreamChunkBody;
        getStreamChunkUiPayload = exports.getStreamChunkUiPayload;
        isUiReceiverUnavailableError = exports.isUiReceiverUnavailableError;
        parsePositiveInteger = exports.parsePositiveInteger;
        formatMcpToolContextWarning = exports.formatMcpToolContextWarning;
        getMcpContextWindow = exports.getMcpContextWindow;
        getAutomaticContextWindow = exports.getAutomaticContextWindow;
        applyAutomaticModelOptions = exports.applyAutomaticModelOptions;
        handleResponse = exports.handleResponse;
        handleStreamEnd = exports.handleStreamEnd;
        getVisibleSessionMessages = exports.getVisibleSessionMessages;
        generateAndUpdateSessionTitle = exports.generateAndUpdateSessionTitle;
        normaliseGeneratedTitle = exports.normaliseGeneratedTitle;
        stripReasoningFromContent = exports.stripReasoningFromContent;
        resolveModelNameForRequest = exports.resolveModelNameForRequest;
        modelCanThink = exports.modelCanThink;
        modelCanUseTools = exports.modelCanUseTools;
        validateModelInfoCache = exports.validateModelInfoCache;
    });

    describe('isUiReceiverUnavailableError', () => {
        it.each([
            'Could not establish connection. Receiving end does not exist.',
            'The message port closed before a response was received.',
            'Receiving end does not exist',
            'Message manager disconnected',
            'The page keeping the extension port is moved into back/forward cache, so the message channel is closed.'
        ])('recognises %s', (message) => {
            expect(isUiReceiverUnavailableError(new Error(message))).toBe(true);
        });

        it('does not hide other delivery errors', () => {
            expect(isUiReceiverUnavailableError(new Error('Permission denied'))).toBe(false);
        });
    });

    describe('consumeStreamResponse', () => {
        const weather = city => ({ function: { name: 'weather', arguments: { city } } });

        it.each([
            { groups: [['Paris'], ['London']] },
            { groups: [['Paris'], ['Paris']] },
            { groups: [['Paris', 'London'], ['Rome']] }
        ])('keeps all tool calls in order for $groups', async ({ groups }) => {
            const lines = groups.map(group => JSON.stringify({ message: { tool_calls: group.map(weather) } }));
            const consume = loadConsumeStreamResponse({});
            const { body } = await consume(new Response(lines.join('\n')), 0);
            expect(body.message.tool_calls).toEqual(groups.flat().map(weather));
        });

        it.each([
            { error: 'model failed', expected: 'model failed', trailing: false },
            { error: 'model failed', expected: 'model failed', trailing: true },
            { error: { message: 'overloaded' }, expected: 'overloaded', trailing: false },
            { error: { code: 503 }, expected: '{"code":503}', trailing: false }
        ])('stops before delivering $error (trailing $trailing)', async ({ error, expected, trailing }) => {
            const cancel = vi.fn();
            const onChunk = vi.fn();
            const sendMessage = vi.fn();
            const consume = loadConsumeStreamResponse({ chrome: { tabs: { sendMessage }, runtime: {} } });
            const response = { body: new ReadableStream({
                start(controller) {
                    const lines = '{"message":{"content":"partial"}}\n' + JSON.stringify({ error });
                    controller.enqueue(new TextEncoder().encode(lines + (trailing ? '' : '\n')));
                    if (trailing) controller.close();
                },
                cancel
            }) };

            await expect(consume(response, 1, true, null, 'request-1', onChunk)).rejects.toThrow(new Error(expected));
            if (!trailing) expect(cancel).toHaveBeenCalledOnce();
            expect(onChunk).toHaveBeenCalledOnce();
            expect(onChunk.mock.calls[0][0].contentDelta).toBe('partial');
            expect(sendMessage).toHaveBeenCalledOnce();
            expect(sendMessage.mock.calls[0][1].contentDelta).toBe('partial');
        });

        it('continues and merges every chunk when the receiver disappears', async () => {
            const encoder = new TextEncoder();
            let cancelled = 0;
            const response = {
                body: new ReadableStream({
                    start(controller) {
                        controller.enqueue(encoder.encode('{"model":"m","message":{"content":"one"}}\n{"model":"m","message":{"content":" two"}}\n{"model":"m","message":{"content":" three"},"done":true}\n'));
                        controller.close();
                    },
                    cancel() { cancelled++; }
                })
            };
            const onChunk = vi.fn(async () => undefined);
            const sendMessage = vi.fn(async () => { throw new Error('Could not establish connection. Receiving end does not exist.'); });
            const consumeStreamResponse = loadConsumeStreamResponse({
                chrome: { tabs: { sendMessage }, runtime: {} },
                manifest: { name: 'Test' },
                getLineNumber: () => 'test',
                console: { debug: vi.fn(), warn: vi.fn() }
            });

            const result = await consumeStreamResponse(response, 1, false, null, 'request-1', onChunk);

            expect(result.body.message.content).toBe('one two three');
            expect(result.body.message).not.toHaveProperty('tool_calls');
            expect(onChunk).toHaveBeenCalledTimes(3);
            expect(sendMessage).toHaveBeenCalledTimes(3);
            expect(cancelled).toBe(0);
        });

        it('delivers chunks again when a receiver returns with the same request id', async () => {
            const encoder = new TextEncoder();
            const response = { body: new ReadableStream({ start(c) { c.enqueue(encoder.encode('{"message":{"content":"a"}}\n{"message":{"content":"b"}}\n{"message":{"content":"c"},"done":true}\n')); c.close(); } }) };
            let call = 0;
            const sendMessage = vi.fn(async () => { if (++call < 3) throw new Error('Receiving end does not exist'); });
            const consume = loadConsumeStreamResponse({ chrome: { tabs: { sendMessage }, runtime: {} }, manifest: {}, getLineNumber: () => '', console: { debug: vi.fn() } });
            await expect(consume(response, 1, false, null, 'request-2')).resolves.toMatchObject({ body: { message: { content: 'abc' } } });
            expect(sendMessage.mock.calls[2][1].requestId).toBe('request-2');
        });

        it('cancels the reader for a genuine send error', async () => {
            const encoder = new TextEncoder(); let cancelled = 0;
            const response = { body: new ReadableStream({ start(c) { c.enqueue(encoder.encode('{"message":{"content":"a"}}\n')); }, cancel() { cancelled++; } }) };
            const consume = loadConsumeStreamResponse({ chrome: { tabs: { sendMessage: vi.fn(async () => { throw new Error('Permission denied'); }) }, runtime: {} }, manifest: {}, getLineNumber: () => '', console: { debug: vi.fn() } });
            await expect(consume(response, 1, false, null, 'request-3')).rejects.toThrow('Permission denied');
            expect(cancelled).toBe(1);
        });

        it('rejects malformed NDJSON', async () => {
            const encoder = new TextEncoder();
            const response = { body: new ReadableStream({ start(c) { c.enqueue(encoder.encode('not-json\n')); c.close(); } }) };
            const consume = loadConsumeStreamResponse({ chrome: { tabs: { sendMessage: vi.fn() }, runtime: {} }, manifest: {}, getLineNumber: () => '', console: { debug: vi.fn() } });
            await expect(consume(response, 1, false, null, 'request-4')).rejects.toThrow();
        });

        it('logs a missing receiver once per request', async () => {
            const encoder = new TextEncoder(); const debug = vi.fn();
            const response = { body: new ReadableStream({ start(c) { c.enqueue(encoder.encode('{"message":{"content":"a"}}\n{"message":{"content":"b"},"done":true}\n')); c.close(); } }) };
            const consume = loadConsumeStreamResponse({ chrome: { tabs: { sendMessage: vi.fn(async () => { throw new Error('Receiving end does not exist'); }) }, runtime: {} }, manifest: {}, getLineNumber: () => '', console: { debug } });
            await consume(response, 1, false, null, 'request-5');
            expect(debug).toHaveBeenCalledTimes(1);
        });

        it('continues when Chrome closes a bfcache message channel', async () => {
            const encoder = new TextEncoder();
            const response = { body: new ReadableStream({ start(c) { c.enqueue(encoder.encode('{"message":{"content":"a"}}\n{"message":{"content":"b"},"done":true}\n')); c.close(); } }) };
            const consume = loadConsumeStreamResponse({
                chrome: { tabs: { sendMessage: vi.fn(async () => { throw new Error('The page keeping the extension port is moved into back/forward cache, so the message channel is closed.'); }) }, runtime: {} },
                manifest: {}, getLineNumber: () => '', console: { debug: vi.fn() }
            });
            await expect(consume(response, 1, false, null, 'bfcache-request')).resolves.toMatchObject({ body: { message: { content: 'ab' } } });
        });
    });

    describe('terminal stream delivery', () => {
        it('does not show a receiver-unavailable terminal delivery error', async () => {
            global.showUIMessage = vi.fn();
            global.chrome = { tabs: { sendMessage: vi.fn(async () => { throw new Error('Receiving end does not exist'); }) }, runtime: {} };
            await handleStreamEnd({}, 1, '', false, 'id', { id: 1 });
            expect(global.showUIMessage).not.toHaveBeenCalled();
        });

        it('reports another terminal delivery failure against the originating tab', async () => {
            global.showUIMessage = vi.fn();
            global.chrome = { tabs: { sendMessage: vi.fn(async () => { throw new Error('Permission denied'); }) }, runtime: {} };
            await handleResponse({}, 1, 'id', { id: 1 });
            expect(global.showUIMessage).toHaveBeenCalledWith('Permission denied', 'error', { id: 1 });
        });
    });

    describe('processTextChunk', () => {
        it('wraps multiple JSON objects in array', () => {
            const chunk = '{"model":"test"}\n{"model":"test2"}';
            const result = processTextChunk(chunk);

            expect(result).toBe('[{"model":"test"},\n{"model":"test2"}]');
        });

        it('removes data: prefix', () => {
            const chunk = 'data: {"test":"value"}';
            const result = processTextChunk(chunk);

            expect(result).toBe('{"test":"value"}');
        });

        it('removes data: [DONE] suffix', () => {
            const chunk = '{"test":"value"}\ndata: [DONE]';
            const result = processTextChunk(chunk);

            expect(result).toBe('{"test":"value"}');
        });

        it('wraps multiple data: prefixed objects', () => {
            const chunk = 'data: {"a":1}\ndata: {"b":2}';
            const result = processTextChunk(chunk);

            expect(result).toBe('[{"a":1},{"b":2}]');
        });

        it('returns unchanged for simple text', () => {
            const chunk = '{"simple":"json"}';
            const result = processTextChunk(chunk);

            expect(result).toBe('{"simple":"json"}');
        });
    });

    describe('getLastConsecutiveUserRecords', () => {
        it('returns empty string for empty array', () => {
            const result = getLastConsecutiveUserRecords([]);

            expect(result).toBe('');
        });

        it('returns empty string when last message not user', () => {
            const messages = [
                { role: 'user', content: 'Hello' },
                { role: 'assistant', content: 'Hi' }
            ];
            const result = getLastConsecutiveUserRecords(messages);

            expect(result).toBe('');
        });

        it('returns last user message', () => {
            const messages = [
                { role: 'user', content: 'Hello' }
            ];
            const result = getLastConsecutiveUserRecords(messages);

            expect(result).toBe('Hello');
        });

        it('returns multiple consecutive user messages', () => {
            const messages = [
                { role: 'assistant', content: 'Hi' },
                { role: 'user', content: 'First' },
                { role: 'user', content: 'Second' },
                { role: 'user', content: 'Third' }
            ];
            const result = getLastConsecutiveUserRecords(messages);

            expect(result).toBe('First\nSecond\nThird');
        });

        it('stops at first non-user message', () => {
            const messages = [
                { role: 'user', content: 'Before' },
                { role: 'assistant', content: 'Middle' },
                { role: 'user', content: 'After1' },
                { role: 'user', content: 'After2' }
            ];
            const result = getLastConsecutiveUserRecords(messages);

            expect(result).toBe('After1\nAfter2');
        });

        it('handles messages with no content', () => {
            const messages = [
                { role: 'user', content: '' },
                { role: 'user', content: 'Text' }
            ];
            const result = getLastConsecutiveUserRecords(messages);

            expect(result).toBe('\nText');
        });
    });

    describe('getVisibleSessionMessages', () => {
        it('keeps visible user and assistant messages only', () => {
            const result = getVisibleSessionMessages([
                { role: 'system', content: 'System instructions' },
                { role: 'user', content: '[PAGE CONTENT]:\nPage text' },
                { role: 'user', content: '[ATTACHMENT SNIPPET]:\nSelected text' },
                { role: 'user', content: 'User prompt' },
                { role: 'assistant', content: 'Assistant reply' },
                { role: 'assistant', content: 'Tool request', tool_calls: [{ function: { name: 'tool' } }] },
                { role: 'tool', content: 'Tool result' }
            ]);

            expect(result).toEqual([
                { role: 'user', content: 'User prompt' },
                { role: 'assistant', content: 'Assistant reply' }
            ]);
        });
    });

    describe('sanitizeAssistantMessageForHistory', () => {
        it('removes thinking field from message', () => {
            const message = {
                role: 'assistant',
                content: 'Response content',
                thinking: 'Internal reasoning'
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result).toEqual({
                role: 'assistant',
                content: 'Response content'
            });
            expect(result.thinking).toBeUndefined();
        });

        it('preserves content and tool_calls', () => {
            const message = {
                role: 'assistant',
                content: 'Response',
                thinking: 'Thinking',
                tool_calls: [{ id: '1', function: { name: 'test' } }]
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result.content).toBe('Response');
            expect(result.tool_calls).toHaveLength(1);
            expect(result.thinking).toBeUndefined();
        });

        it('returns null when message has only thinking', () => {
            const message = {
                role: 'assistant',
                thinking: 'Only thinking, no content'
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result).toBeNull();
        });

        it('returns message when it has content', () => {
            const message = {
                role: 'assistant',
                content: 'Valid content'
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result).toEqual({
                role: 'assistant',
                content: 'Valid content'
            });
        });

        it('returns message when it has tool_calls', () => {
            const message = {
                role: 'assistant',
                tool_calls: [{ id: '1', function: { name: 'test' } }]
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result.tool_calls).toHaveLength(1);
        });

        it('returns null when content is empty string', () => {
            const message = {
                role: 'assistant',
                content: '',
                thinking: 'Some thinking'
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result).toBeNull();
        });

        it('returns null when content is whitespace only', () => {
            const message = {
                role: 'assistant',
                content: '   \n  \t  ',
                thinking: 'Some thinking'
            };

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result).toBeNull();
        });

        it('handles empty message object', () => {
            const message = {};

            const result = sanitizeAssistantMessageForHistory(message);

            expect(result).toBeNull();
        });

        it('does not mutate original message', () => {
            const message = {
                role: 'assistant',
                content: 'Content',
                thinking: 'Thinking'
            };
            const originalThinking = message.thinking;

            sanitizeAssistantMessageForHistory(message);

            expect(message.thinking).toBe(originalThinking);
        });
    });

    describe('stream helpers', () => {
        it('normalises data-prefixed lines and skips done markers', () => {
            expect(normaliseStreamLine('data: {"a":1}')).toBe('{"a":1}');
            expect(normaliseStreamLine('data: [DONE]')).toBe('');
            expect(normaliseStreamLine('   ')).toBe('');
        });

        it('merges streamed content and thinking into one body', () => {
            const merged = mergeStreamChunkBody({}, {
                model: 'phi4:latest',
                message: {
                    role: 'assistant',
                    content: 'Hello',
                    thinking: 'Thinking'
                },
                done: false
            });

            const mergedAgain = mergeStreamChunkBody(merged, {
                message: {
                    content: ' world',
                    thinking: ' more'
                },
                done: true,
                done_reason: 'stop'
            });

            expect(mergedAgain.model).toBe('phi4:latest');
            expect(mergedAgain.message.content).toBe('Hello world');
            expect(mergedAgain.message.thinking).toBe('Thinking more');
            expect(mergedAgain.done).toBe(true);
            expect(mergedAgain.done_reason).toBe('stop');
        });

        it('builds UI payload from streamed chunk deltas', () => {
            const payload = getStreamChunkUiPayload({
                model: 'phi4:latest',
                message: {
                    content: 'Hi',
                    thinking: 'Let me think'
                }
            }, '{"model":"phi4:latest"}');

            expect(payload).toEqual({
                model: 'phi4:latest',
                contentDelta: 'Hi',
                thinkingDelta: 'Let me think',
                rawChunk: '{"model":"phi4:latest"}'
            });
        });
    });

    describe('parsePositiveInteger', () => {
        it('returns a positive integer for integer input', () => {
            expect(parsePositiveInteger(4096)).toBe(4096);
        });

        it('floors decimal input', () => {
            expect(parsePositiveInteger('4096.9')).toBe(4096);
        });

        it('returns null for empty or invalid input', () => {
            expect(parsePositiveInteger('')).toBe(null);
            expect(parsePositiveInteger('abc')).toBe(null);
            expect(parsePositiveInteger(0)).toBe(null);
        });
    });

    describe('formatMcpToolContextWarning', () => {
        it('states the tool count, estimate and share without calling it a limit', () => {
            expect(formatMcpToolContextWarning(14, 20800, 16250)).toBe(
                "MCP: 14 ticked tools use about 5,200 tokens, 32% of this model's context. All of them are still sent. Untick tools you do not need to leave more room for the conversation."
            );
        });

        it('handles one tool', () => {
            expect(formatMcpToolContextWarning(1, 5200, 5000)).toBe(
                "MCP: 1 ticked tool uses about 1,300 tokens, 26% of this model's context. It is still sent. Untick tools you do not need to leave more room for the conversation."
            );
        });

        it('warns only above a quarter of the context and stays quiet at or below it or when unknown', () => {
            expect(formatMcpToolContextWarning(2, 396, 400)).toBe('');
            expect(formatMcpToolContextWarning(2, 400, 400)).toBe('');
            expect(formatMcpToolContextWarning(2, 420, 400)).toContain('26%');
            expect(formatMcpToolContextWarning(2, 800, 400)).toContain('50%');
            expect(formatMcpToolContextWarning(2, 800, 0)).toBe('');
            expect(formatMcpToolContextWarning(2, 800, 'unknown')).toBe('');
        });
    });

    describe('getMcpContextWindow', () => {
        beforeEach(() => {
            global.getModelInfo = vi.fn();
            global.console = { debug: vi.fn() };
            global.manifest = { name: 'Test' };
        });

        it('prefers an explicit request context size', async () => {
            expect(await getMcpContextWindow('8192', 'model', 'http://localhost')).toBe(8192);
            expect(global.getModelInfo).not.toHaveBeenCalled();
        });

        it('uses the model contextWindow for cloud models without num_ctx', async () => {
            global.getModelInfo.mockResolvedValue({ source: 'cloud', contextWindow: 131072 });
            expect(await getMcpContextWindow(null, 'gpt-oss:120b-cloud', 'https://ollama.com')).toBe(131072);
            expect(global.getModelInfo).toHaveBeenCalledWith('gpt-oss:120b-cloud', false, 'https://ollama.com');
        });

        it('gives no context size when model info is unknown or fails', async () => {
            global.getModelInfo.mockResolvedValue({ error: 'missing' });
            expect(await getMcpContextWindow(null, 'model', 'https://ollama.com')).toBeNull();
            global.getModelInfo.mockRejectedValue(new Error('offline'));
            expect(await getMcpContextWindow(null, 'model', 'https://ollama.com')).toBeNull();
        });
    });

    describe('getAutomaticContextWindow', () => {
        beforeEach(() => {
            global.getModelInfo = vi.fn();
            global.console = {
                error: vi.fn()
            };
            global.manifest = { name: 'Test' };
        });

        it('returns local model context window when available', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'local',
                contextWindow: 8192
            });

            const result = await getAutomaticContextWindow('phi4:latest');

            expect(result).toBe(8192);
        });

        it('caps a larger local model window at the automatic limit', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'local',
                contextWindow: 131072
            });

            const result = await getAutomaticContextWindow('phi4:latest');

            expect(result).toBe(16384);
        });

        it('returns null for cloud models', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'cloud',
                contextWindow: 131072
            });

            const result = await getAutomaticContextWindow('gpt-oss:120b-cloud');

            expect(result).toBe(null);
        });

        it('returns null when model info is missing or invalid', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'local',
                contextWindow: 0
            });

            const result = await getAutomaticContextWindow('broken-model');

            expect(result).toBe(null);
        });
    });

    describe('applyAutomaticModelOptions', () => {
        beforeEach(() => {
            global.getModelInfo = vi.fn();
            global.console = {
                error: vi.fn()
            };
            global.manifest = { name: 'Test' };
        });

        it('preserves explicitly provided num_ctx', async () => {
            const requestData = {
                options: {
                    num_ctx: '2048',
                    temperature: 0.2
                }
            };

            const result = await applyAutomaticModelOptions(requestData, 'phi4:latest');

            expect(result.options.num_ctx).toBe(2048);
            expect(global.getModelInfo).not.toHaveBeenCalled();
        });

        it('injects automatic num_ctx for local models when absent', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'local',
                contextWindow: 32768
            });
            const requestData = {
                options: {
                    temperature: 0.2
                }
            };

            const result = await applyAutomaticModelOptions(requestData, 'phi4:latest');

            expect(result.options.num_ctx).toBe(16384);
            expect(result.options.temperature).toBe(0.2);
        });

        it('keeps a smaller local model window below the automatic limit', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'local',
                contextWindow: 8192
            });
            const requestData = {};

            const result = await applyAutomaticModelOptions(requestData, 'phi4:latest');

            expect(result.options.num_ctx).toBe(8192);
        });

        it('keeps an explicit num_ctx above the automatic limit', async () => {
            const requestData = { options: { num_ctx: 131072 } };

            const result = await applyAutomaticModelOptions(requestData, 'phi4:latest');

            expect(result.options.num_ctx).toBe(131072);
            expect(global.getModelInfo).not.toHaveBeenCalled();
        });

        it('does not inject num_ctx for cloud models', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'cloud',
                contextWindow: 131072
            });
            const requestData = {
                options: {
                    temperature: 0.2
                }
            };

            const result = await applyAutomaticModelOptions(requestData, 'gpt-oss:120b-cloud');

            expect(result.options.num_ctx).toBeUndefined();
            expect(result.options.temperature).toBe(0.2);
        });

        it('leaves request data unchanged when no options are resolved', async () => {
            global.getModelInfo.mockResolvedValue({
                source: 'local',
                contextWindow: null
            });
            const requestData = {};

            const result = await applyAutomaticModelOptions(requestData, 'phi4:latest');

            expect(result.options).toBeUndefined();
        });
    });

    describe('handleResponse', () => {
        beforeEach(() => {
            global.chrome = {
                runtime: {
                    lastError: null
                },
                tabs: {
                    sendMessage: vi.fn().mockResolvedValue(undefined)
                }
            };
            global.showUIMessage = vi.fn();
            global.console = {
                debug: vi.fn(),
                error: vi.fn()
            };
            global.manifest = { name: 'Test' };
        });

        it('keeps reply totals outside the model payload in either delivery mode', async () => {
            const body = { message: { content: 'Answer' } };
            const tokens = { input: 23, output: 4 };
            await handleResponse(body, 1, 'a', null, tokens);
            await handleStreamEnd(body, 1, '', false, 'b', null, tokens);
            for (const [, message] of global.chrome.tabs.sendMessage.mock.calls) {
                expect(message.replyTokens).toEqual(tokens);
                expect(JSON.parse(message.response)).toEqual(body);
            }
        });

        it('sends a single streamEnd message with the final response payload', async () => {
            await handleResponse({ message: { content: 'Hello' } }, 123);

            expect(global.chrome.tabs.sendMessage).toHaveBeenCalledTimes(1);
            expect(global.chrome.tabs.sendMessage).toHaveBeenCalledWith(123, {
                action: 'streamEnd',
                requestId: '',
                response: JSON.stringify({ message: { content: 'Hello' } })
            }, { frameId: 0 });
        });

        it('sends an empty streamEnd message when no response data exists', async () => {
            await handleResponse('', 123);

            expect(global.chrome.tabs.sendMessage).toHaveBeenCalledTimes(1);
            expect(global.chrome.tabs.sendMessage).toHaveBeenCalledWith(123, {
                action: 'streamEnd',
                requestId: ''
            }, { frameId: 0 });
        });
    });

    describe('normaliseGeneratedTitle', () => {
        it('keeps a plain short title', () => {
            expect(normaliseGeneratedTitle('Browser session summary')).toBe('Browser session summary');
        });

        it('strips labels, punctuation, and extra words', () => {
            expect(normaliseGeneratedTitle('Title: Review the model-picker, please.')).toBe('Review the model-picker please');
        });

        it('uses the first non-empty line only', () => {
            expect(normaliseGeneratedTitle('\nModel list refresh\nExtra explanation')).toBe('Model list refresh');
        });
    });

    describe('stripReasoningFromContent', () => {
        it('keeps the text after an unpaired closing think tag', () => {
            expect(stripReasoningFromContent('The user wants a session title\n</think>\nNginx reverse proxy Node websockets')).toBe('\nNginx reverse proxy Node websockets');
        });

        it('keeps the title after paired think tags', () => {
            expect(stripReasoningFromContent('<think>Reasoning</think>Database migrations')).toBe('Database migrations');
        });

        it('discards unclosed reasoning', () => {
            expect(stripReasoningFromContent('<think>Reasoning without an answer')).toBe('');
        });

        it('keeps plain title content unchanged', () => {
            expect(stripReasoningFromContent('Browser session summary')).toBe('Browser session summary');
        });

        it('uses the last closing think tag', () => {
            expect(stripReasoningFromContent('First</think>Ignored</think>Final title')).toBe('Final title');
        });
    });

    describe('generateSessionTitle', () => {
        const createTitleGenerator = (response, overrides = {}) => {
            const fetch = vi.fn(async () => ({ json: async () => response }));
            const console = { debug: vi.fn(), error: vi.fn() };
            const { generateSessionTitle } = loadTitleGeneration({
                getAiUrl: async () => 'http://localhost:11434/api/chat',
                getTitleGenerator: async () => null,
                getAiModel: async () => 'glm-5.3-flash:cloud',
                resolveModelNameForRequest: async model => model,
                modelCanThink: async () => true,
                dumpInFrontConsole: async () => undefined,
                getLineNumber: () => 'test:1',
                manifest: { name: 'Test' },
                fetch,
                console,
                ...overrides
            });
            return { generateSessionTitle, fetch, console };
        };

        it('strips leaked reasoning and sends the supported title options', async () => {
            const { generateSessionTitle, fetch } = createTitleGenerator({
                message: {
                    content: 'The user wants a session title for the prompt about nginx.\n</think>\nNginx reverse proxy Node websockets'
                },
                done_reason: 'stop'
            });

            const title = await generateSessionTitle('Configure nginx reverse proxy for Node websockets');
            const body = JSON.parse(fetch.mock.calls[0][1].body);

            expect(title).toBe('Nginx reverse proxy Node websockets');
            expect(body.options.num_predict).toBe(512);
            expect(body.options.max_tokens).toBeUndefined();
            expect(body.think).toBe(false);
        });

        it('carries the chat num_ctx when the title model is the chat model', async () => {
            const { generateSessionTitle, fetch } = createTitleGenerator({
                message: { content: 'Nginx reverse proxy' },
                done_reason: 'stop'
            }, {
                getTitleGenerator: async () => 'llama3.2:latest',
                getAiModel: async () => 'llama3.2:latest',
                modelCanThink: async () => false
            });

            await generateSessionTitle('Configure nginx', undefined, { numCtx: 16384, chatModel: 'llama3.2:latest' });
            const body = JSON.parse(fetch.mock.calls[0][1].body);

            expect(body.options.num_ctx).toBe(16384);
        });

        it('sends the title request through cloudKey.request', async () => {
            const cloudKey = {
                request: vi.fn(async () => ({
                    json: async () => ({ message: { content: 'Nginx reverse proxy' }, done_reason: 'stop' })
                }))
            };
            const { generateSessionTitle, fetch } = createTitleGenerator(undefined, { cloudKey });

            await generateSessionTitle('Configure nginx');

            expect(cloudKey.request).toHaveBeenCalledTimes(1);
            expect(fetch).not.toHaveBeenCalled();
        });

        it('does not carry num_ctx when the title model is a different model', async () => {
            const { generateSessionTitle, fetch } = createTitleGenerator({
                message: { content: 'Nginx reverse proxy' },
                done_reason: 'stop'
            }, {
                getTitleGenerator: async () => 'other-model:latest',
                getAiModel: async () => 'llama3.2:latest',
                modelCanThink: async () => false
            });

            await generateSessionTitle('Configure nginx', undefined, { numCtx: 16384, chatModel: 'llama3.2:latest' });
            const body = JSON.parse(fetch.mock.calls[0][1].body);

            expect(body.options.num_ctx).toBeUndefined();
        });

        it('rejects a title response truncated at the output limit', async () => {
            const { generateSessionTitle, console } = createTitleGenerator({
                message: { content: 'A partial title' },
                done_reason: 'length'
            });

            await expect(generateSessionTitle('A prompt')).resolves.toBeNull();
            expect(console.debug).toHaveBeenCalledWith(expect.stringContaining('glm-5.3-flash:cloud'));
        });
    });

    describe('generateAndUpdateSessionTitle', () => {
        beforeEach(() => {
            global.console = {
                error: vi.fn()
            };
            global.queueSessionMutation = vi.fn(async (mutation) => mutation());
        });

        it('updates the requested session by id', async () => {
            let sessions = [
                {
                    id: 'session-1',
                    title: 'New session',
                    messages: [{ role: 'user', content: 'First prompt' }]
                },
                {
                    id: 'session-2',
                    title: 'Current session',
                    messages: [{ role: 'user', content: 'Other prompt' }]
                }
            ];
            global.generateSessionTitle = vi.fn(async () => 'Generated topic');
            global.getAllSessions = vi.fn(async () => sessions);
            global.setAllSessions = vi.fn(async updatedSessions => {
                sessions = updatedSessions;
                return true;
            });
            global.getActiveSession = vi.fn();

            const result = await generateAndUpdateSessionTitle('First prompt', 'session-1', { id: 123 });

            expect(result).toBe(true);
            expect(global.generateSessionTitle).toHaveBeenCalledWith('First prompt', { id: 123 });
            expect(global.getActiveSession).not.toHaveBeenCalled();
            expect(sessions[0]).toMatchObject({
                id: 'session-1',
                title: 'Generated topic',
                titleGenerated: true
            });
            expect(sessions[1].title).toBe('Current session');
        });

        it('does not overwrite a session that was manually renamed while the title was generated', async () => {
            const sessions = [
                {
                    id: 'session-1',
                    title: 'Manual title',
                    titleManual: true,
                    messages: [{ role: 'user', content: 'First prompt' }]
                }
            ];
            global.generateSessionTitle = vi.fn(async () => 'Generated topic');
            global.getAllSessions = vi.fn(async () => sessions);
            global.setAllSessions = vi.fn(async () => true);

            const result = await generateAndUpdateSessionTitle('First prompt', 'session-1', { id: 123 });

            expect(result).toBe(false);
            expect(global.setAllSessions).not.toHaveBeenCalled();
            expect(sessions[0].title).toBe('Manual title');
        });
    });

    describe('modelCanThink', () => {
        beforeEach(() => {
            global.getModelInfo = vi.fn();
            global.console = {
                error: vi.fn()
            };
            global.manifest = { name: 'Test' };
        });

        it('returns true when model has thinking capability', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['completion', 'thinking', 'tools']
            });

            const result = await modelCanThink('test-model');

            expect(result).toBe(true);
            expect(global.getModelInfo).toHaveBeenCalledWith('test-model');
        });

        it('returns false when model does not have thinking capability', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['completion', 'tools']
            });

            const result = await modelCanThink('test-model');

            expect(result).toBe(false);
        });

        it('handles case-insensitive capability check', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['THINKING']
            });

            const result = await modelCanThink('test-model');

            expect(result).toBe(true);
        });

        it('returns false when modelName is empty', async () => {
            const result = await modelCanThink('');

            expect(result).toBe(false);
            expect(global.getModelInfo).not.toHaveBeenCalled();
        });

        it('returns false when modelName is null', async () => {
            const result = await modelCanThink(null);

            expect(result).toBe(false);
        });

        it('returns false when getModelInfo returns error', async () => {
            global.getModelInfo.mockResolvedValue({
                error: 'Model not found'
            });

            const result = await modelCanThink('invalid-model');

            expect(result).toBe(false);
        });

        it('returns false when getModelInfo throws error', async () => {
            global.getModelInfo.mockRejectedValue(new Error('Network error'));

            const result = await modelCanThink('test-model');

            expect(result).toBe(false);
            expect(global.console.error).toHaveBeenCalled();
        });

        it('returns false when capabilities is undefined', async () => {
            global.getModelInfo.mockResolvedValue({});

            const result = await modelCanThink('test-model');

            expect(result).toBe(false);
        });

        it('returns false when capabilities is empty array', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: []
            });

            const result = await modelCanThink('test-model');

            expect(result).toBe(false);
        });
    });

    describe('modelCanUseTools', () => {
        beforeEach(() => {
            global.getModelInfo = vi.fn();
            global.dumpInFrontConsole = vi.fn();
            global.updateUIStatusBar = vi.fn();
            global.console = {
                error: vi.fn()
            };
            global.manifest = { name: 'Test' };
        });

        it('returns true when model has tools capability', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['completion', 'tools']
            });

            const result = await modelCanUseTools('test-model', { id: 123 });

            expect(result).toBe(true);
            expect(global.getModelInfo).toHaveBeenCalledWith('test-model');
        });

        it('returns false when model does not have tools capability', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['completion']
            });

            const result = await modelCanUseTools('test-model', { id: 123 });

            expect(result).toBe(false);
        });

        it('handles case-insensitive capability check', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['TOOLS']
            });

            const result = await modelCanUseTools('test-model', { id: 123 });

            expect(result).toBe(true);
        });

        it('returns false when modelName is empty', async () => {
            const result = await modelCanUseTools('', { id: 123 });

            expect(result).toBe(false);
            expect(global.getModelInfo).not.toHaveBeenCalled();
        });

        it('returns false when getModelInfo returns error', async () => {
            global.getModelInfo.mockResolvedValue({
                error: 'Model not found'
            });

            const result = await modelCanUseTools('invalid-model', { id: 123 });

            expect(result).toBe(false);
        });

        it('logs to console when model supports tools', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: ['tools']
            });

            await modelCanUseTools('test-model', { id: 123 });

            expect(global.dumpInFrontConsole).toHaveBeenCalled();
            expect(global.updateUIStatusBar).toHaveBeenCalled();
        });

        it('logs to console when model does not support tools', async () => {
            global.getModelInfo.mockResolvedValue({
                capabilities: []
            });

            await modelCanUseTools('test-model', { id: 123 });

            expect(global.dumpInFrontConsole).toHaveBeenCalled();
            expect(global.updateUIStatusBar).toHaveBeenCalled();
        });

        it('returns false when getModelInfo throws error', async () => {
            global.getModelInfo.mockRejectedValue(new Error('Network error'));

            const result = await modelCanUseTools('test-model', { id: 123 });

            expect(result).toBe(false);
            expect(global.console.error).toHaveBeenCalled();
        });
    });

    describe('validateModelInfoCache', () => {
        beforeEach(() => {
            global.console = { debug: vi.fn(), error: vi.fn() };
            global.manifest = { name: 'Test' };
        });

        it('defers to the remembered failure instead of forcing a re-probe on worker start', async () => {
            global.getOptions = vi.fn().mockResolvedValue({
                aiModel: 'deepseek-v4-flash:0731-cloud',
                aiUrl: 'http://127.0.0.1:11434/api/chat'
            });
            global.getCachedModelInfo = vi.fn().mockResolvedValue(null);
            global.getModelInfo = vi.fn().mockResolvedValue({ error: '410 Gone' });

            await validateModelInfoCache();

            expect(global.getModelInfo).toHaveBeenCalledTimes(1);
            expect(global.getModelInfo).toHaveBeenCalledWith('deepseek-v4-flash:0731-cloud');
        });

        it('does not probe when the model info is already cached', async () => {
            global.getOptions = vi.fn().mockResolvedValue({
                aiModel: 'llama3.2:latest',
                aiUrl: 'http://127.0.0.1:11434/api/chat'
            });
            global.getCachedModelInfo = vi.fn().mockResolvedValue({ modelName: 'llama3.2:latest' });
            global.getModelInfo = vi.fn();

            await validateModelInfoCache();

            expect(global.getModelInfo).not.toHaveBeenCalled();
        });

        it('swallows a failed probe so start-up continues', async () => {
            global.getOptions = vi.fn().mockResolvedValue({
                aiModel: 'retired-model',
                aiUrl: 'http://127.0.0.1:11434/api/chat'
            });
            global.getCachedModelInfo = vi.fn().mockResolvedValue(null);
            global.getModelInfo = vi.fn().mockRejectedValue(new Error('410 Gone'));

            await expect(validateModelInfoCache()).resolves.toBeUndefined();
        });

        it('skips validation when no model or endpoint is configured', async () => {
            global.getOptions = vi.fn().mockResolvedValue({});
            global.getCachedModelInfo = vi.fn();
            global.getModelInfo = vi.fn();

            await validateModelInfoCache();

            expect(global.getCachedModelInfo).not.toHaveBeenCalled();
            expect(global.getModelInfo).not.toHaveBeenCalled();
        });
    });

    describe('resolveModelNameForRequest', () => {
        beforeEach(() => {
            global.getModelInfo = vi.fn();
            global.dumpInFrontConsole = vi.fn();
            global.console = {
                debug: vi.fn(),
                error: vi.fn()
            };
            global.manifest = { name: 'Test' };
        });

        it('returns the resolved model name when an alias was mapped', async () => {
            global.getModelInfo.mockResolvedValue({
                resolvedModelName: 'deepseek-v3.1:671b-cloud'
            });

            const result = await resolveModelNameForRequest('deepseek-v3.1:671b', false, { id: 123 });

            expect(result).toBe('deepseek-v3.1:671b-cloud');
            expect(global.dumpInFrontConsole).toHaveBeenCalled();
        });

        it('throws when model info resolution fails', async () => {
            global.getModelInfo.mockResolvedValue({
                error: 'Model not found'
            });

            await expect(resolveModelNameForRequest('missing-model')).rejects.toThrow('Model not found');
        });
    });
});

describe('getLaiOptions defaults', () => {
    const loadGetLaiOptions = getOptions => new Function('getOptions', 'manifest', 'getLineNumber',
        `const console = { error: () => {} }; ${getLaiOptionsCode}; return getLaiOptions;`
    )(getOptions, { name: 'Test' }, () => 'test');

    it('defaults closeOnClickOut to false', async () => {
        const getLaiOptions = loadGetLaiOptions(async () => ({}));

        expect((await getLaiOptions()).closeOnClickOut).toBe(false);
    });

    it('defaults aiUrl to the local Ollama chat endpoint when missing', async () => {
        const getLaiOptions = loadGetLaiOptions(async () => ({}));

        expect((await getLaiOptions()).aiUrl).toBe('http://localhost:11434/api/chat');
    });

    it('keeps a deliberately empty aiUrl', async () => {
        const getLaiOptions = loadGetLaiOptions(async () => ({ aiUrl: '' }));

        expect((await getLaiOptions()).aiUrl).toBe('');
    });

    it('keeps a stored closeOnClickOut true', async () => {
        const getLaiOptions = loadGetLaiOptions(async () => ({ closeOnClickOut: true }));

        expect((await getLaiOptions()).closeOnClickOut).toBe(true);
    });
});

describe('prompt last-page data (#63)', () => {
    const sessionsCode = fs.readFileSync(path.join(__dirname, '../src/jslib/sessions.js'), 'utf-8');
    const fetchDataActionCode = backgroundCode.match(/async function fetchDataAction\([\s\S]*?\n}\n/)[0];

    function setup() {
        const records = { aiSessions: [{ id: 'shared', titleGenerated: true, messages: [], lastPage: { domain: 'old.example', title: 'Old' } }] };
        const snapshots = [];
        const chrome = {
            storage: { local: {
                get: vi.fn(async () => structuredClone(records)),
                set: vi.fn(async data => {
                    Object.assign(records, structuredClone(data));
                    snapshots.push(structuredClone(data.aiSessions));
                })
            } }
        };
        const deps = {
            console: { debug: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
            chrome, allSessionsStorageKey: 'aiSessions', manifest: { name: 'localAI' }, getLineNumber: () => 'test',
            createSkillLibrary: () => ({ list: async () => [] }),
            getLaiOptions: async () => ({}), getAiModel: async () => 'model',
            resolveModelNameForRequest: async value => value, applyAutomaticModelOptions: async () => {},
            getSessionForRequest: async id => structuredClone(records.aiSessions.find(session => session.id === id)),
            backgroundMemory: {
                buildOptimisedContext: vi.fn(async () => [{ role: 'user', content: 'Prompt' }]),
                getContext: async () => null, storeTurnWithEmbeddings: vi.fn()
            },
            showUIMessage: vi.fn(), dumpInFrontConsole: vi.fn(), updateUIStatusBar: vi.fn(),
            createStreamRequestId: () => 'request', registerRequestController: vi.fn(), unregisterRequestController: vi.fn(),
            throwIfRequestCancelled: async () => {}, liveStreamStates: new Map(), streamRequestState: null,
            validateAndGetTabId: async () => null,
            createNavigationSession: () => ({}), disposeNavigationSession: vi.fn(),
            fetch: vi.fn(async () => ({ status: 200, ok: true })),
            consumeStreamResponse: async () => ({ body: { message: { role: 'assistant', content: 'Answer' } }, responseText: 'Answer' }),
            checkResponseTextAndBody: vi.fn(), sanitizeAssistantMessageForHistory: value => value,
            handleStreamEnd: vi.fn(), wasTerminalMessageDelivered: () => false,
            sessionSaveFailedMessage: 'Save failed',
            sendStreamError: async (tabId, requestId, message) => { throw new Error(message); }
        };
        const sessions = new Function('deps', `with (deps) { ${sessionsCode}; return { saveSession }; }`)(deps);
        deps.saveSession = vi.fn(sessions.saveSession);
        const run = new Function('deps', `with (deps) { ${toolGateCode}\n${roleBoundaryCode}\n${sessionVisibilityCode}\n${fetchDataActionCode}; return fetchDataAction; }`)(deps);
        const prompt = (tab, extra = {}) => run({
            action: 'fetchData', sessionId: 'shared', url: 'http://localhost/api/chat',
            data: { userInput: 'Prompt' }, ...extra
        }, { tab });
        return { records, snapshots, deps, prompt };
    }

    it('saves only hostname and trimmed sender title in the existing prompt save', async () => {
        const env = setup();
        await env.prompt({ id: 1, url: 'https://sub.example.com:8443/path?q=secret#fragment', title: '  Page title  ' }, {
            lastPage: { domain: 'forged.example', title: 'Forged' },
            tab: { url: 'https://forged.example/', title: 'Forged' }
        });
        expect(env.snapshots[0][0]).toMatchObject({
            messages: [{ role: 'user', content: 'Prompt' }],
            lastPage: { domain: 'sub.example.com', title: 'Page title' }
        });
        expect(env.snapshots).toHaveLength(2);
        expect(env.deps.saveSession).toHaveBeenCalledTimes(2);
        expect(env.snapshots[1][0].messages).toHaveLength(2);
        expect(env.deps.fetch).toHaveBeenCalledOnce();
        expect(JSON.stringify(env.records)).not.toContain('secret');
    });

    it('replaces the page on navigation and a subsequent prompt from another tab', async () => {
        const env = setup();
        await env.prompt({ id: 1, url: 'https://first.example/', title: 'First' });
        await env.prompt({ id: 1, url: 'http://next.example/path', title: 'Next' });
        expect(env.records.aiSessions[0].lastPage).toEqual({ domain: 'next.example', title: 'Next' });
        await env.prompt({ id: 2, url: 'https://other.example/', title: 'Other tab' });
        expect(env.records.aiSessions[0].lastPage).toEqual({ domain: 'other.example', title: 'Other tab' });
    });

    it.each([undefined, '', 'not a URL', 'file:///tmp/page.html', 'about:blank', 'chrome://settings', 'ftp://example.com']) (
        'removes stale lastPage for URL %j, ignoring request metadata', async url => {
            const env = setup();
            await env.prompt({ id: 1, url }, { lastPage: { domain: 'forged.example', title: 'Forged' } });
            expect(env.snapshots[0][0]).not.toHaveProperty('lastPage');
            expect(env.records.aiSessions[0]).not.toHaveProperty('lastPage');
        }
    );

    it('removes lastPage for a sender without a tab', async () => {
        const env = setup();
        await env.prompt(undefined);
        expect(env.snapshots[0][0]).not.toHaveProperty('lastPage');
    });

    it('uses an empty title when the sender title is missing', async () => {
        const env = setup();
        await env.prompt({ id: 1, url: 'https://example.com/' });
        expect(env.records.aiSessions[0].lastPage).toEqual({ domain: 'example.com', title: '' });
    });

    it('sends a typed placeholder to the model unchanged and without a page attachment', async () => {
        const env = setup();
        await env.prompt({ id: 1, url: 'https://example.com/' }, { data: { userInput: 'Summarise @{{page}}' } });

        const [, message, , , pageContent, attachments, pageHash] = env.deps.backgroundMemory.buildOptimisedContext.mock.calls[0];
        expect(message).toBe('Summarise @{{page}}');
        expect(pageContent).toBeNull();
        expect(pageHash).toBeNull();
        expect(attachments.some(attachment => attachment?.cmd === 'page')).toBe(false);
        expect(env.snapshots[0][0].messages[0]).toEqual({ role: 'user', content: 'Summarise @{{page}}' });
    });
});

describe('balance requests (#258)', () => {
    it('only serves a confirmed sidebar and ignores caller-supplied addresses', async () => {
        const code = backgroundCode.match(/async function handleRuntimeMessage\([\s\S]*?\n}/)[0];
        const registry = { isConfirmedSender: async sender => sender.confirmed };
        const current = vi.fn(async () => ({ cloud: false }));
        const handle = new Function('sidebarFrameRegistry', 'cloudUsage', code + ';return handleRuntimeMessage;')(registry, { current });
        const request = { action: 'getCloudUsage', url: 'https://other.example' };
        expect(await handle(request, {})).toEqual({ error: 'Unconfirmed sidebar.' });
        expect(current).not.toHaveBeenCalled();
        expect(await handle(request, { confirmed: true })).toEqual({ cloud: false });
        expect(current).toHaveBeenCalledExactlyOnceWith();
    });

    it('invalidates balances on endpoint changes without resetting the throttle', async () => {
        const code = backgroundCode.match(/chrome.storage.onChanged.addListener\(async \(changes, areaName\) => \{[\s\S]*?\n}\);/)[0];
        const remove = vi.fn();
        const addListener = vi.fn();
        new Function('chrome', 'storageOptionKey', code)({ storage: { onChanged: { addListener }, session: { remove } } }, 'laiOptions');
        const listener = addListener.mock.calls[0][0];
        await listener({ laiOptions: { oldValue: { aiUrl: 'a' }, newValue: { aiUrl: 'a' } } }, 'sync');
        expect(remove).not.toHaveBeenCalled();
        await listener({ laiOptions: { oldValue: { aiUrl: 'a' }, newValue: { aiUrl: 'b' } } }, 'sync');
        expect(remove).toHaveBeenCalledExactlyOnceWith(['usageResult', 'usageTicket']);
    });
});
