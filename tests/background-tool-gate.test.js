import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backgroundCode = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf-8');
const sessionTurnNumberCode = fs.readFileSync(path.join(__dirname, '../src/jslib/utils.js'), 'utf-8')
    .match(/function getSessionTurnNumber\([\s\S]*?\n}\n/)[0];

const extract = name => backgroundCode.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}\\n`))[0];
const gateCode = [
    sessionTurnNumberCode,
    backgroundCode.match(/const MAX_REJECTED_TOOL_ROUNDS = \d+;/)[0],
    backgroundCode.match(/const MCP_CONTEXT_WARNING_RATIO = [\d.]+;\n/)[0],
    backgroundCode.match(/function parsePositiveInteger\([\s\S]*?\n}\n/)[0],
    ...['formatMcpToolContextWarning', 'getMcpContextWindow', 'getOfferedToolNames', 'getToolCallRejection',
        'getRejectedToolCallMessage', 'resolveToolCalls', 'fetchDataAction',
        'registerRequestController', 'unregisterRequestController', 'throwIfRequestCancelled', 'sendStreamAbort',
        'createStreamRequestId', 'sendStreamError', 'wasTerminalMessageDelivered'].map(extract)
].join('\n');

const memorySource = fs.readFileSync(path.join(__dirname, '../src/background-memory.js'), 'utf-8');
const scriptsSource = fs.readFileSync(path.join(__dirname, '../src/jslib/user-scripts.js'), 'utf-8');
const roleBoundaryCode = [
    memorySource.match(/const REFERENCE_MATERIAL_NOTICE = .*;\n/)[0],
    memorySource.match(/function formatReferenceMaterial\([\s\S]*?\n}\n/)[0],
    memorySource.match(/const REFERENCE_MESSAGES = new WeakSet\(\);\n/)[0],
    memorySource.match(/function createReferenceMessage\([\s\S]*?\n}\n/)[0],
    memorySource.match(/function isReferenceMessage\([\s\S]*?\n}\n/)[0],
    memorySource.match(/const CLEAN_MESSAGES = new WeakSet\(\);\n/)[0],
    memorySource.match(/function markCleanMessage\([\s\S]*?\n}\n/)[0],
    memorySource.match(/function isCleanMessage\([\s\S]*?\n}\n/)[0],
    scriptsSource.match(/function outside\([\s\S]*?\n    }\n/)[0],
    ...['selectSystemInstructions', 'enforceSystemRoleBoundary', 'normaliseModelReplyMessage']
        .map(name => backgroundCode.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0])
].join('\n');

const load = deps => new Function('deps', `with (deps) { ${gateCode}\n${roleBoundaryCode}\nreturn { fetchDataAction, resolveToolCalls, getOfferedToolNames, markCleanMessage, outside }; }`)(deps);

const skillLibrarySource = fs.readFileSync(path.join(__dirname, '../src/jslib/skill-library.js'), 'utf-8');
const internalToolsSource = fs.readFileSync(path.join(__dirname, '../src/jslib/internal-tools.js'), 'utf-8');
const rankingSource = fs.readFileSync(path.join(__dirname, '../src/jslib/skill-ranking.js'), 'utf-8');
const loadRanking = new Function('askDecision', `${rankingSource}\nreturn rankSkills;`);
const decisionSource = fs.readFileSync(path.join(__dirname, '../src/jslib/decision-model.js'), 'utf-8');

const loadSkills = new Function(
    'chrome', 'storageSkillsKey',
    `${skillLibrarySource}\n${internalToolsSource}
    return { createSkillLibrary, READ_SKILL_TOOL, INTERNAL_TOOL_DEFINITIONS, getInternalToolNames, execInternalTool };`
);
const skill = {
    name: 'check-draft',
    description: 'Review a draft before sending',
    body: '  Private skill instructions.\r\n`Keep this exact.`  '
};
const secondSkill = { name: 'plan-draft', description: 'Plan a draft', body: 'Another private body.' };

const INTERNAL = [
    { type: 'function', function: { name: 'browse_url', parameters: { type: 'object', properties: { url: { type: 'string' } } } } },
    { type: 'function', function: { name: 'get_current_page', parameters: { type: 'object', properties: {} } } }
];
const external = name => ({ type: 'function', function: { name, parameters: { type: 'object', properties: { city: { type: 'string' } } } } });
const call = (name, args = {}) => ({ function: { name, arguments: args } });
const toolsReply = (...calls) => ({ message: { role: 'assistant', content: '', tool_calls: calls } });
const finalReply = { message: { role: 'assistant', content: 'Final answer' } };

function createEnv({
    bodies, canUseTools = true,
    skills = [], decisionModelEnabled = false, askDecision = vi.fn(async () => null), recentMessages = []
}) {
    const sentBodies = [];
    const storage = { local: { get: vi.fn(async () => ({ aiSkills: structuredClone(skills) })) } };
    const skillTools = loadSkills({ storage }, 'aiSkills');
    const deps = {
        controllers: new Map(),
        originRequestControllers: new Map(),
        liveStreamStates: new Map(),
        tabState: {},
        streamRequestState: {
            sweepExpired: vi.fn(async () => undefined),
            checkpoint: vi.fn(async () => true),
            remove: vi.fn(async () => undefined)
        },
        manifest: { name: 'Local AI helper' },
        getLineNumber: () => 'test',
        console: { debug: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
        chrome: { runtime: {}, tabs: { sendMessage: vi.fn(async () => undefined), get: vi.fn(async id => ({ id })) } },
        getLaiOptions: vi.fn(async () => ({ debug: false, decisionModelEnabled })),
        getPromptTools: vi.fn(async () => INTERNAL),
        createSkillLibrary: skillTools.createSkillLibrary,
        READ_SKILL_TOOL: skillTools.READ_SKILL_TOOL,
        rankSkills: loadRanking(askDecision),
        getInternalToolNames: () => [
            ...INTERNAL.map(tool => tool.function.name),
            skillTools.READ_SKILL_TOOL.function.name
        ],
        getAiUrl: vi.fn(async () => 'http://localhost:11434/api/chat'),
        getModelInfo: vi.fn(async () => ({})),
        showUIMessage: vi.fn(),
        validateAndGetTabId: vi.fn(async () => null),
        getAiModel: vi.fn(async () => 'model'),
        resolveModelNameForRequest: vi.fn(async model => model),
        applyAutomaticModelOptions: vi.fn(async data => data),
        getSessionForRequest: vi.fn(async id => ({ id, messages: structuredClone(recentMessages), titleGenerated: true })),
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
            return { ok: true, status: 200 };
        }),
        consumeStreamResponse: vi.fn(async () => {
            const next = bodies.shift() ?? finalReply;
            return { responseText: JSON.stringify(next), body: next };
        }),
        execInternalTool: vi.fn(async (toolCall, tabId, context) =>
            toolCall.function.name === 'read_skill'
                ? skillTools.execInternalTool(toolCall, tabId, context)
                : 'internal result'
        ),
        updateUIStatusBar: vi.fn(async () => undefined),
        checkResponseTextAndBody: vi.fn(async () => undefined),
        sanitizeAssistantMessageForHistory: message => message,
        handleStreamEnd: vi.fn(async () => undefined),
        handleResponse: vi.fn(async () => undefined),
        generateAndUpdateSessionTitle: vi.fn(async () => undefined),
        createNavigationSession: vi.fn(() => ({ id: 'nav' })),
        disposeNavigationSession: vi.fn(async () => undefined),
        userScriptLibrary: {},
        sidebarFrameRegistry: { isConfirmedSender: async () => false }
    };
    const api = load(deps);
    deps.userScriptLibrary.outside = api.outside;
    deps.backgroundMemory.buildOptimisedContext.mockResolvedValue([api.markCleanMessage({ role: 'user', content: 'hi' })]);
    const run = (extra = {}) => api.fetchDataAction({
        action: 'fetchData', url: 'http://localhost:11434/api/chat', tools: true,
        data: { userInput: 'Do it' }, sessionId: 'session-1', ...extra
    }, { tab: { id: 1, url: 'https://origin.example/' } });
    const toolMessages = () => sentBodies.at(-1).messages.filter(message => message.role === 'tool');
    return { deps, api, run, sentBodies, toolMessages };
}

const expectNothingExecuted = deps => {
    expect(deps.execInternalTool).not.toHaveBeenCalled();
    expect(deps.createNavigationSession.mock.results.length).toBeLessThanOrEqual(1);
};

describe('tool call gate (#97)', () => {
    it('executes nothing when tools are disabled, even for a recognised built-in call', async () => {
        const env = createEnv({ bodies: [toolsReply(call('browse_url', { url: 'https://a.example/' }), call('get_current_page'))] });
        const result = await env.run({ tools: false });
        expect(result.status).toBe('success');
        expectNothingExecuted(env.deps);
        expect(env.sentBodies[0]).not.toHaveProperty('tools');
        expect(env.toolMessages()).toHaveLength(2);
        expect(env.toolMessages()[0].content).toContain('rejected and not executed');
    });

    it('ignores a tools list supplied by the sender when tools are disabled', async () => {
        const env = createEnv({ bodies: [toolsReply(call('browse_url', { url: 'https://a.example/' }))] });
        await env.run({ tools: false, data: { userInput: 'Do it', tools: INTERNAL, tool_choice: 'auto' } });
        expectNothingExecuted(env.deps);
        expect(env.sentBodies[0]).not.toHaveProperty('tools');
        expect(env.sentBodies[0]).not.toHaveProperty('tool_choice');
    });

    it('executes nothing when the model does not support tools', async () => {
        const env = createEnv({ bodies: [toolsReply(call('browse_url', { url: 'https://a.example/' }))], canUseTools: false });
        await env.run();
        expectNothingExecuted(env.deps);
        expect(env.sentBodies[0]).not.toHaveProperty('tools');
    });

    it.each(['ext_weather', 'BROWSE_URL', 'browse_url ', '', undefined])('rejects an enabled but unoffered call %j', async name => {
        const env = createEnv({ bodies: [toolsReply(call(name))] });
        await env.run();
        expectNothingExecuted(env.deps);
        expect(env.sentBodies[0].tools.map(tool => tool.function.name)).toEqual(['browse_url', 'get_current_page']);
        expect(env.toolMessages()[0].content).toContain('not offered on this request');
    });

    it('applies the offered list on every streamed follow-up round', async () => {
        const env = createEnv({
            bodies: [
                toolsReply(call('browse_url', { url: 'https://a.example/' })),
                toolsReply(call('ext_weather', { city: 'Sofia' }), call('get_current_page')),
                finalReply
            ]
        });
        const result = await env.run();
        expect(result.status).toBe('success');
        expect(env.deps.fetch).toHaveBeenCalledTimes(3);
        expect(env.deps.consumeStreamResponse).toHaveBeenCalledTimes(3);
        expect(env.deps.execInternalTool.mock.calls.map(([toolCall]) => toolCall.function.name)).toEqual(['browse_url', 'get_current_page']);
        for (const body of env.sentBodies) {
            expect(body.tools.map(tool => tool.function.name)).toEqual(['browse_url', 'get_current_page']);
        }
    });

    it('stops after repeated rounds of only unoffered calls without executing any', async () => {
        const env = createEnv({ bodies: Array.from({ length: 5 }, () => toolsReply(call('browse_url', { url: 'https://a.example/' }))) });
        const result = await env.run({ tools: false });
        expect(result.status).toBe('error');
        expect(result.message).toContain('rejected (3 rounds in a row)');
        expect(env.deps.fetch).toHaveBeenCalledTimes(3);
        expectNothingExecuted(env.deps);
    });

    it('executes an offered built-in and rejects an old external tool name', async () => {
        const env = createEnv({
            bodies: [toolsReply(call('browse_url', { url: 'https://a.example/' }), call('ext_weather')), finalReply]
        });
        expect((await env.run()).status).toBe('success');
        expect(env.deps.execInternalTool).toHaveBeenCalledOnce();
        expect(env.deps.execInternalTool.mock.calls[0][0].function.name).toBe('browse_url');
        expect(env.toolMessages()[0].content).toBe('internal result');
        expect(env.toolMessages()[1].content).toContain('not offered');
    });

    it('keeps call arguments out of rejection logs', async () => {
        const secret = 'SECRET-ARGUMENT-VALUE';
        const env = createEnv({ bodies: [toolsReply(call('ext_weather', { city: secret }), call('../admin', { city: secret }))] });
        await env.run();
        const logged = JSON.stringify([env.deps.console.warn.mock.calls, env.deps.dumpInFrontConsole.mock.calls.filter(([, , type]) => type === 'warn')]);
        expect(env.deps.console.warn).toHaveBeenCalled();
        expect(logged).not.toContain(secret);
    });

    it('fails closed in resolveToolCalls without an offered list', async () => {
        const env = createEnv({ bodies: [] });
        const result = await env.api.resolveToolCalls(call('browse_url', { url: 'https://a.example/' }), { id: 1 }, 's1');
        expect(result).toContain('not offered');
        expectNothingExecuted(env.deps);
    });
});

describe('Skills in chat requests (#149)', () => {
    const catalogueMessages = body => body.messages.filter(message => message.content?.includes('[SKILLS]:'));

    it.each([false, true])('preserves the request shape with an empty store and tools enabled=%s', async tools => {
        const env = createEnv({ bodies: [finalReply] });
        expect((await env.run({ tools })).status).toBe('success');
        const { messages, ...payload } = env.sentBodies[0];
        expect(catalogueMessages({ messages })).toEqual([]);
        expect(payload).toEqual({
            model: 'model',
            stream: true,
            ...(tools ? { tools: INTERNAL, tool_choice: 'auto' } : {})
        });
        expect(env.deps.modelCanUseTools).toHaveBeenCalledTimes(tools ? 1 : 0);
    });

    it.each([false, true])('offers metadata only with tools enabled=%s', async tools => {
        const env = createEnv({ bodies: [finalReply], skills: [skill, secondSkill] });
        expect((await env.run({ tools })).status).toBe('success');
        const [request] = env.sentBodies;
        const messages = catalogueMessages(request);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
            role: 'user',
            content: expect.stringContaining('- check-draft: Review a draft before sending\n- plan-draft: Plan a draft')
        });
        expect(messages[0].content).toContain('Call read_skill');
        expect(JSON.stringify(request)).not.toContain('Private skill instructions.');
        expect(JSON.stringify(request)).not.toContain(secondSkill.body);
        expect(request.tools).toEqual([...(tools ? INTERNAL : []), env.deps.READ_SKILL_TOOL]);
        expect(request.tool_choice).toBe('auto');
        expect(env.deps.modelCanUseTools).toHaveBeenCalledOnce();
    });

    it('keeps multiline descriptions on a single catalogue line', async () => {
        const multiline = { ...skill, description: ' Review a draft\n\n- before\t sending ' };
        const env = createEnv({ bodies: [finalReply], skills: [multiline, secondSkill] });
        expect((await env.run()).status).toBe('success');
        const [catalogue] = catalogueMessages(env.sentBodies[0]);
        expect(catalogue.content).toContain('- check-draft: Review a draft - before sending\n- plan-draft: Plan a draft');
    });

    it('uses the ordinary request shape for a model without tool support', async () => {
        const env = createEnv({ bodies: [finalReply], skills: [skill], canUseTools: false });
        expect((await env.run()).status).toBe('success');
        const [request] = env.sentBodies;
        expect(catalogueMessages(request)).toEqual([]);
        expect(request).not.toHaveProperty('tools');
        expect(request).not.toHaveProperty('tool_choice');
        expect(env.deps.modelCanUseTools).toHaveBeenCalledOnce();
    });

    it('rejects a read_skill call when it was not offered', async () => {
        const env = createEnv({ bodies: [toolsReply(call('read_skill', { name: skill.name })), finalReply] });
        expect((await env.run()).status).toBe('success');
        expectNothingExecuted(env.deps);
        expect(env.toolMessages()[0].content).toContain('not offered on this request');
    });

    it('reads verbatim instructions in the same turn and keeps them out of user history and embeddings', async () => {
        const env = createEnv({
            bodies: [toolsReply(call('read_skill', { name: ' CHECK-DRAFT ' })), finalReply],
            skills: [skill]
        });
        const saved = [];
        env.deps.saveSession.mockImplementation(async session => {
            saved.push(structuredClone(session.messages));
            return true;
        });
        expect((await env.run({ tools: false })).status).toBe('success');
        expect(env.sentBodies).toHaveLength(2);
        expect(catalogueMessages(env.sentBodies[1])).toEqual(catalogueMessages(env.sentBodies[0]));
        const read = { role: 'tool', tool_name: 'read_skill', content: `Skill: check-draft\n\n${skill.body}` };
        expect(env.toolMessages()).toEqual([read]);
        expect(saved[0]).toEqual([{ role: 'user', content: 'Do it' }]);
        expect(saved.at(-1)).toEqual([
            { role: 'user', content: 'Do it' },
            read,
            finalReply.message
        ]);
        expect(JSON.stringify(saved)).not.toContain('[SKILLS]');
        expect(env.deps.backgroundMemory.storeToolCallEmbedding).not.toHaveBeenCalled();
        expect(env.deps.backgroundMemory.storeTurnWithEmbeddings)
            .toHaveBeenCalledWith('session-1', 1, 1, 'Do it', 'Final answer',
                { userOutside: false, assistantOutside: true });
    });

    it.each([undefined, '', 'not-in-catalogue'])('returns a recoverable error for name %j', async name => {
        const env = createEnv({
            bodies: [toolsReply(call('read_skill', { name })), finalReply],
            skills: [skill, secondSkill]
        });
        expect((await env.run({ tools: false })).status).toBe('success');
        expect(env.sentBodies).toHaveLength(2);
        expect(env.toolMessages()[0].content).toContain('Available skills: check-draft, plan-draft');
        expect(env.deps.backgroundMemory.storeToolCallEmbedding).not.toHaveBeenCalled();
    });

    it('uses read_skill and an ordinary internal tool in one turn', async () => {
        const env = createEnv({
            bodies: [
                toolsReply(call('read_skill', { name: skill.name }), call('get_current_page')),
                finalReply
            ],
            skills: [skill]
        });
        expect((await env.run()).status).toBe('success');
        expect(env.toolMessages().map(message => message.tool_name)).toEqual(['read_skill', 'get_current_page']);
        expect(env.deps.backgroundMemory.storeToolCallEmbedding).toHaveBeenCalledExactlyOnceWith(
            'session-1', 1, 1, 'get_current_page', 'internal result'
        );
    });

    it('offers only built-ins and reserves read_skill for request assembly', async () => {
        const tools = loadSkills({}, 'aiSkills');
        expect(tools.getInternalToolNames()).toContain('read_skill');
        expect(tools.READ_SKILL_TOOL.function.parameters).toMatchObject({
            properties: { name: { type: 'string' } },
            required: ['name']
        });
        const getPromptTools = new Function(
            'INTERNAL_TOOL_DEFINITIONS',
            `${extract('getPromptTools')}\nreturn getPromptTools;`
        )(tools.INTERNAL_TOOL_DEFINITIONS);
        expect(await getPromptTools()).toEqual([
            ...tools.INTERNAL_TOOL_DEFINITIONS.filter(tool => tool !== tools.READ_SKILL_TOOL)
        ]);
    });

    it('omits conversation history search for direct cloud without a separate embedding endpoint', async () => {
        const tools = loadSkills({}, 'aiSkills');
        const getPromptTools = new Function(
            'INTERNAL_TOOL_DEFINITIONS',
            'cloudKey',
            `${extract('getPromptTools')}\nreturn getPromptTools;`
        )(tools.INTERNAL_TOOL_DEFINITIONS, { isDirect: url => url === 'https://ollama.com/api/chat' });

        const direct = await getPromptTools({ aiUrl: 'https://ollama.com/api/chat', embedUrl: '' });
        expect(direct.some(tool => tool.function.name === 'search_conversation_history')).toBe(false);
        expect(direct.some(tool => tool.function.name === 'read_skill')).toBe(false);

        const separate = await getPromptTools({
            aiUrl: 'https://ollama.com/api/chat',
            embedUrl: 'http://localhost:11434/api/embed'
        });
        expect(separate.some(tool => tool.function.name === 'search_conversation_history')).toBe(true);
    });

    it('keeps ordinary chat working when skill storage cannot be read', async () => {
        const env = createEnv({ bodies: [finalReply] });
        env.deps.createSkillLibrary = () => ({ list: async () => { throw new Error('Storage unavailable'); } });
        expect((await env.run()).status).toBe('success');
        expect(catalogueMessages(env.sentBodies[0])).toEqual([]);
        expect(env.sentBodies[0].tools).toEqual(INTERNAL);
    });
});


describe('Explicitly selected skills in chat requests (#150)', () => {
    const isSelectedSkill = message => message.content?.includes('[SELECTED SKILL]:');

    it.each([false, true])('includes each selected skill body once with tool support=%s', async canUseTools => {
        const env = createEnv({ bodies: [finalReply], skills: [skill, secondSkill], canUseTools });
        const saved = [];
        env.deps.saveSession.mockImplementation(async session => {
            saved.push(structuredClone(session.messages));
            return true;
        });

        const userInput = 'Review $check-draft and $plan-draft';
        expect((await env.run({
            tools: false,
            data: { userInput },
            selectedSkills: [skill.name, ' CHECK-DRAFT ', secondSkill.name, 'removed', { name: 'fake', body: 'Sender body' }]
        })).status).toBe('success');

        const [request] = env.sentBodies;
        const selected = request.messages.filter(isSelectedSkill);
        expect(selected).toEqual([
            { role: 'user', content: expect.stringContaining(`[SELECTED SKILL]: Name: ${skill.name}\n\n${skill.body}`) },
            { role: 'user', content: expect.stringContaining(`[SELECTED SKILL]: Name: ${secondSkill.name}\n\n${secondSkill.body}`) }
        ]);
        expect(selected[0].content).toContain('The user selected this skill. Follow its instructions');
        expect(JSON.stringify(request)).not.toContain('Sender body');
        expect(request).not.toHaveProperty('selectedSkills');
        expect(env.deps.console.debug).toHaveBeenCalledWith('>>> Selected skill no longer exists:', 'removed');
        const catalogueIndex = request.messages.findIndex(message => message.content.includes('[SKILLS]:'));
        if (canUseTools) {
            expect(catalogueIndex).toBeGreaterThanOrEqual(0);
            expect(request.messages[catalogueIndex + 1]).toEqual(selected[0]);
            expect(request.tools).toEqual([env.deps.READ_SKILL_TOOL]);
        } else {
            expect(catalogueIndex).toBe(-1);
            expect(request).not.toHaveProperty('tools');
        }
        expect(saved[0]).toEqual([{ role: 'user', content: userInput }]);
        expect(saved.at(-1)).toEqual([{ role: 'user', content: userInput }, finalReply.message]);
        expect(env.deps.backgroundMemory.storeToolCallEmbedding).not.toHaveBeenCalled();
        expect(env.deps.backgroundMemory.storeTurnWithEmbeddings)
            .toHaveBeenCalledWith('session-1', 1, 1, userInput, 'Final answer',
                { userOutside: false, assistantOutside: false });
    });

    it('does not resolve a pasted or typed skill name without explicit selection', async () => {
        const env = createEnv({ bodies: [finalReply], skills: [skill], canUseTools: false });
        expect((await env.run({ data: { userInput: '$check-draft' } })).status).toBe('success');
        expect(env.sentBodies[0].messages.some(isSelectedSkill)).toBe(false);
    });
});

describe('optional Skills ranking (#151)', () => {
    const catalogue = Array.from({ length: 11 }, (_, i) => ({
        name: `skill-${i}`, description: `Describe item\n ${i}."`, body: `Private body ${i}`
    }));
    const answer = score => ({ type: 'score', score });
    const answersFor = scores => Object.fromEntries(scores.map((score, i) => [`skill_${i}`, answer(score)]));
    const envFor = options => createEnv({
        bodies: [finalReply], skills: catalogue, decisionModelEnabled: true, ...options
    });
    const namesIn = request => {
        const message = request.messages.find(message => message.content?.includes('[SKILLS]:'));
        return [...(message?.content.matchAll(/^- (.+?): /gm) ?? [])].map(match => match[1]);
    };
    const toolNames = request => request.tools?.map(tool => tool.function.name);

    function traceIn(env) {
        const prefix = '>>> Skills ranking ';
        const traces = env.deps.console.debug.mock.calls.filter(([message]) => message?.startsWith(prefix));
        expect(traces).toHaveLength(1);
        const [[message]] = traces;
        expect(env.deps.dumpInFrontConsole.mock.calls.filter(([text]) => text?.startsWith(prefix)))
            .toEqual([[message, null, 'debug', 1]]);
        return JSON.parse(message.slice(prefix.length));
    }

    it.each([
        ['below threshold', true, true, catalogue.slice(0, 10), 'catalogue has at most 10 skills'],
        ['decision model disabled', true, false, catalogue, 'decision model disabled'],
        ['unsupported chat model', false, true, catalogue, 'model does not support tools']
    ])('skips ranking for %s', async (_, canUseTools, decisionModelEnabled, skills, reason) => {
        const askDecision = vi.fn();
        const env = envFor({ askDecision, canUseTools, decisionModelEnabled, skills });
        expect((await env.run()).status).toBe('success');
        expect(askDecision).not.toHaveBeenCalled();
        expect(namesIn(env.sentBodies[0])).toEqual(canUseTools ? skills.map(skill => skill.name) : []);
        expect(traceIn(env)).toMatchObject({ catalogueSize: skills.length, status: 'skipped', reason });
    });

    it('sends one bounded score question per unselected skill and retains recent context', async () => {
        const askDecision = vi.fn(async () => answersFor(Array(10).fill(1.5)));
        const prior = [
            { role: 'user', content: 'Old context '.repeat(9000) },
            { role: 'assistant', content: 'Old reply '.repeat(9000) },
            { role: 'user', content: 'When are apples harvested?' },
            { role: 'assistant', content: 'Many varieties ripen in autumn.' },
            { role: 'tool', content: 'Omit this tool output' }
        ];
        const env = envFor({ askDecision, recentMessages: prior });
        const currentRequest = 'and for pears?';
        expect((await env.run({ data: { userInput: currentRequest }, selectedSkills: [' SKILL-10 '] })).status)
            .toBe('success');

        expect(askDecision).toHaveBeenCalledOnce();
        const [state, questions, signal] = askDecision.mock.calls[0];
        expect(signal.aborted).toBe(false);
        expect(state).toEqual({ currentRequest, recentConversation: prior.slice(2, 4) });
        expect(Object.keys(questions)).toEqual(Array.from({ length: 10 }, (_, i) => `skill_${i}`));
        expect(questions.skill_0).toMatchObject({
            type: 'score',
            instructions: expect.stringContaining('Describe item 0.'),
            criteria: [expect.any(String), expect.any(String), expect.any(String)]
        });
        expect(JSON.stringify(questions)).not.toContain('skill-10');
        expect(JSON.stringify({ state, questions })).not.toContain('Private body');
        expect(Buffer.byteLength(JSON.stringify({ model: 'clef:27b-cloud', state, questions }))).toBeLessThan(65_536);

        const request = env.sentBodies[0];
        expect(namesIn(request)).toEqual(['skill-10', 'skill-0', 'skill-1', 'skill-2', 'skill-3', 'skill-4']);
        expect(request.messages).toContainEqual(expect.objectContaining({
            content: expect.stringContaining('[SELECTED SKILL]: Name: skill-10\n\nPrivate body 10')
        }));
    });

    it('truncates the current request only after stripping oversized conversation context', async () => {
        const askDecision = vi.fn(async () => answersFor(Array(11).fill(1.5)));
        const text = 'Could you check this? ' + ('🌍漢字"\\'.repeat(20_000));
        const recentMessages = [{ role: 'assistant', content: 'Previous reply' }];
        const env = envFor({ askDecision, recentMessages });
        expect((await env.run({ data: { userInput: text } })).status).toBe('success');
        const [state, questions] = askDecision.mock.calls[0];
        expect(state.recentConversation).toEqual([]);
        expect(state.currentRequest).toMatch(/^Could you check this\?/);
        expect(state.currentRequest.length).toBeLessThan(text.length);
        expect(state.currentRequest).not.toMatch(/[\uD800-\uDBFF]$/);
        expect(Buffer.byteLength(JSON.stringify({ state, questions }))).toBeLessThanOrEqual(60_000);
    });

    it('sorts scores and logs all of them alongside the capped shortlist', async () => {
        const scores = [1.32, 0.5, 1.7, 1.8, 1.4, 1.3, 1.9, 0, 1.6, 2, 1.29];
        const askDecision = vi.fn(async () => answersFor(scores));
        const env = envFor({ askDecision });
        expect((await env.run()).status).toBe('success');
        const shortlist = [9, 6, 3, 2, 8, 4].map(i => `skill-${i}`);
        expect(namesIn(env.sentBodies[0])).toEqual(shortlist);
        expect(env.deps.modelCanUseTools).toHaveBeenCalledOnce();
        expect(traceIn(env)).toEqual({
            catalogueSize: 11, status: 'ranked', elapsedMs: expect.any(Number),
            scores: scores.map((score, i) => ({ name: `skill-${i}`, score })).sort((a, b) => b.score - a.score),
            shortlist
        });
    });

    it('honours the cut-off and lets read_skill look up a shortlisted-out skill', async () => {
        const scores = [1.24, 1.25, 1.9, ...Array(8).fill(0.1)];
        const askDecision = vi.fn(async () => answersFor(scores));
        const env = envFor({
            askDecision, bodies: [toolsReply(call('read_skill', { name: 'skill-0' })), finalReply]
        });
        expect((await env.run({ tools: false })).status).toBe('success');
        expect(namesIn(env.sentBodies[0])).toEqual(['skill-2', 'skill-1']);
        expect(toolNames(env.sentBodies[0])).toEqual(['read_skill']);
        expect(env.toolMessages()[0].content).toContain('Private body 0');
        expect(askDecision).toHaveBeenCalledOnce();
    });

    it.each([false, true])('omits Skills after zero survivors and preserves the Tools toggle (%s)', async tools => {
        const askDecision = vi.fn(async () => answersFor(Array(11).fill(0.3)));
        const env = envFor({ askDecision });
        expect((await env.run({ tools })).status).toBe('success');
        const [request] = env.sentBodies;
        expect(request.messages.some(message => message.content.includes('[SKILLS]:'))).toBe(false);
        expect(request.tools).toEqual(tools ? INTERNAL : undefined);
        expect(request.tool_choice).toBe(tools ? 'auto' : undefined);
        expect(traceIn(env).shortlist).toEqual([]);
    });

    it('delivers all explicit selections even when they exceed the automatic shortlist cap', async () => {
        const selectedSkills = catalogue.slice(0, 7).map(skill => skill.name);
        const askDecision = vi.fn(async () => answersFor(Array(4).fill(1.9)));
        const env = envFor({ askDecision });
        expect((await env.run({ selectedSkills })).status).toBe('success');
        expect(namesIn(env.sentBodies[0])).toEqual(selectedSkills);
        expect(env.sentBodies[0].messages.filter(message => message.content.includes('[SELECTED SKILL]:'))).toHaveLength(7);
        expect(Object.keys(askDecision.mock.calls[0][1])).toHaveLength(4);
    });

    it.each([
        ['unconfigured endpoint', async () => null],
        ['network rejection', async () => { throw new TypeError('Network unavailable'); }],
        ['internal timeout', async () => { throw new DOMException('Timed out', 'AbortError'); }],
        ['no matching answers', async () => ({ unrelated: answer(2) })],
        ['partial answers', async () => answersFor(Array(10).fill(1.9))],
        ['malformed score', async () => answersFor([...Array(10).fill(1.9), '2'])],
        ['out-of-range score', async () => answersFor([...Array(10).fill(1.9), 2.01])]
    ])('falls back to the full catalogue on %s and completes chat', async (_, result) => {
        const askDecision = vi.fn(result);
        const env = envFor({ askDecision });
        expect((await env.run()).status).toBe('success');
        expect(askDecision).toHaveBeenCalledOnce();
        expect(namesIn(env.sentBodies[0])).toHaveLength(11);
        expect(toolNames(env.sentBodies[0])).toContain('read_skill');
        expect(traceIn(env)).toMatchObject({ status: 'fallback', reason: expect.any(String) });
    });

    it('falls back and completes chat after a helper timeout or HTTP failure', async () => {
        vi.useFakeTimers();
        try {
            const hangingFetch = (_url, { signal }) => new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            });
            for (const fetch of [vi.fn(hangingFetch), vi.fn(async () => ({ ok: false, status: 503 }))]) {
                const askDecision = new Function(
                    'fetch', 'chrome', 'storageOptionKey', 'manifest', 'getLineNumber', 'console',
                    `${decisionSource}\nreturn askDecision;`
                )(
                    fetch,
                    { storage: { sync: { get: async () => ({ laiOptions: {
                        decisionModelEnabled: true, aiUrl: 'http://localhost:11434/api/chat'
                    } }) } } },
                    'laiOptions', { name: 'Local AI' }, () => 'test', { debug: vi.fn() }
                );
                const env = envFor({ askDecision });
                const request = env.run();
                await vi.advanceTimersByTimeAsync(5000);
                expect((await request).status).toBe('success');
                expect(fetch.mock.calls[0][0]).toBe('http://localhost:11434/v1/systemone');
                expect(namesIn(env.sentBodies[0])).toHaveLength(11);
                expect(traceIn(env).status).toBe('fallback');
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancels the chat immediately if the caller aborts during ranking', async () => {
        const askDecision = vi.fn((_state, _questions, signal) =>
            new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
            })
        );
        const env = envFor({ askDecision });
        const pending = env.run();
        await vi.waitFor(() => expect(askDecision).toHaveBeenCalledOnce());
        env.deps.controllers.get(1).abort('User aborted last request.');
        expect(await pending).toMatchObject({ status: 'aborted', message: 'User aborted last request.' });
        expect(env.deps.fetch).not.toHaveBeenCalled();
        expect(traceIn(env)).toMatchObject({ status: 'cancelled', reason: 'User aborted last request.' });
    });

    it('keeps the full catalogue when the question text alone exceeds the byte budget', async () => {
        const askDecision = vi.fn();
        const skills = Array.from({ length: 22 }, (_, i) => ({
            ...skill, name: `skill-${i}`, description: '漢'.repeat(1024)
        }));
        const env = envFor({ askDecision, skills });
        expect((await env.run()).status).toBe('success');
        expect(askDecision).not.toHaveBeenCalled();
        expect(namesIn(env.sentBodies[0])).toHaveLength(22);
        expect(traceIn(env).reason).toBe('questions exceed the request byte budget');
    });

    it('keeps the full catalogue when the endpoint cannot accept all questions in one request', async () => {
        const askDecision = vi.fn();
        const skills = Array.from({ length: 65 }, (_, i) => ({ ...skill, name: `skill-${i}` }));
        const env = envFor({ askDecision, skills });
        expect((await env.run()).status).toBe('success');
        expect(askDecision).not.toHaveBeenCalled();
        expect(namesIn(env.sentBodies[0])).toHaveLength(65);
        expect(traceIn(env).reason).toContain('64-question limit');
    });
});

it('stores only the names of attachments sent with a user turn', async () => {
    const env = createEnv({ bodies: [finalReply] });
    env.deps.getSessionForRequest.mockResolvedValue({
        id: 'session-1',
        messages: [{ role: 'user', content: 'Old prompt' }],
        titleGenerated: true,
        attachments: [
            { filename: 'report.txt', content: 'File body' },
            { filename: 'photo.png', type: 'image' },
            { filename: 'Selected Text', type: 'snippet' },
            { filename: 'Selected Element', type: 'snippet' },
            { content: 'Unnamed attachment' }
        ]
    });
    const saved = [];
    env.deps.saveSession.mockImplementation(async session => {
        saved.push(structuredClone(session));
        return true;
    });

    expect((await env.run()).status).toBe('success');
    expect(saved.at(-1).attachments).toBeUndefined();
    expect(saved.at(-1).messages).toEqual([
        { role: 'user', content: 'Old prompt' },
        { role: 'user', content: 'Do it', attachmentNames: ['report.txt', 'photo.png', 'Selected Text', 'Selected Element'] },
        finalReply.message
    ]);
    expect(env.sentBodies[0].messages.every(message => !Object.hasOwn(message, 'attachmentNames'))).toBe(true);
});

it.each(['Page Content', 'Page context: Private page'])('omits %s from stored attachment names', async filename => {
    const env = createEnv({ bodies: [finalReply] });
    env.deps.getSessionForRequest.mockResolvedValue({
        id: 'session-1',
        messages: [],
        titleGenerated: true,
        attachments: [
            { filename, type: 'snippet', content: 'Private page' },
            { filename: 'report.txt', type: 'file', content: 'File body' }
        ]
    });

    expect((await env.run()).status).toBe('success');
    expect(env.deps.saveSession.mock.lastCall[0].messages[0]).toEqual({
        role: 'user', content: 'Do it', attachmentNames: ['report.txt']
    });
});

describe('script tool loop (#181)', () => {
    const scriptSource = fs.readFileSync(path.join(__dirname, '../src/jslib/user-scripts.js'), 'utf8');
    const inactiveText = 'Scripts are enabled but inactive. In Options → Scripts, tick Enable scripts to grant the permission. In Chrome, also turn on Allow User Scripts in the extension details.';
    function scriptsEnv(bodies, { enabled = true, available = true, scripts = [{ name: 'Scan', description: 'Scan', source: 'return 1;' }] } = {}) {
        const env = createEnv({ bodies, skills: [{ ...skill, body: 'Use !Scan.' }] });
        const fakeChrome = {
            runtime: { getURL: () => 'chrome-extension://id/' },
            storage: { local: { get: vi.fn(async () => ({ scriptsEnabled: enabled, scripts })) } },
            permissions: { contains: vi.fn(async () => available) },
            userScripts: {
                execute: vi.fn(),
                getScripts: vi.fn(async () => { if (!available) throw Error('Allow User Scripts is off'); return []; })
            }
        };
        const library = new Function('chrome', 'navigator', scriptSource + '\nreturn userScriptLibrary;')(
            fakeChrome, { locks: { request: (_, fn) => fn() } }
        );
        env.deps.sidebarFrameRegistry = { isConfirmedSender: async () => true };
        env.deps.userScriptLibrary = {
            ...library,
            tools: async () => enabled && available ? [external('Scan_js')] : [],
            prepare: vi.fn(async calls => calls.map(c => ({ name: 'Scan', value: c.function.arguments.n }))),
            run_script: vi.fn(async job => ({ content: 'Result ' + job.value }))
        };
        return env;
    }

    it.each([
        { label: 'enabled but unavailable', options: { enabled: true, available: false }, input: '!Scan', warn: true },
        { label: 'scripts off', options: { enabled: false, available: true }, input: '!Scan', warn: false },
        { label: 'active', options: { enabled: true, available: true }, input: '!Scan', warn: false },
        { label: 'not named', options: { enabled: true, available: false }, input: 'Do it', warn: false },
        { label: 'only inside code', options: { enabled: true, available: false }, input: '`!Scan`', warn: false },
        { label: 'unknown script name', options: { enabled: true, available: false }, input: '!Other', warn: false },
        { label: 'tools off', options: { enabled: true, available: false }, input: '!Scan', warn: false, tools: false }
    ])('$label: prompt warning=$warn and the request still goes out', async ({ options, input, warn, tools = true }) => {
        const env = scriptsEnv([finalReply], options);

        expect((await env.run({ tools, data: { userInput: input } })).status).toBe('success');
        expect(env.sentBodies).toHaveLength(1);
        if (warn) {
            expect(env.deps.showUIMessage).toHaveBeenCalledExactlyOnceWith(inactiveText, 'error', { id: 1, url: 'https://origin.example/' });
        } else {
            expect(env.deps.showUIMessage).not.toHaveBeenCalled();
        }
    });

    it('does not warn for a script named only in a selected skill body', async () => {
        const env = scriptsEnv([finalReply], { enabled: true, available: false });

        expect((await env.run({ data: { userInput: 'Do it' }, selectedSkills: [skill.name] })).status).toBe('success');
        expect(env.deps.showUIMessage).not.toHaveBeenCalled();
    });

    it('does not warn for an unconfirmed sidebar', async () => {
        const env = scriptsEnv([finalReply], { enabled: true, available: false });
        env.deps.sidebarFrameRegistry = { isConfirmedSender: async () => false };

        expect((await env.run({ data: { userInput: '!Scan' } })).status).toBe('success');
        expect(env.deps.showUIMessage).not.toHaveBeenCalled();
    });

    it('offers the script, batches once and resolves in order, tracking later tool results', async () => {
        const env = scriptsEnv([toolsReply(call('Scan_js', { n: 1 }), call('Scan_js', { n: 2 })),
            toolsReply(call('Scan_js', { n: 3 }))]);
        await env.run({ data: { userInput: '!Scan' } });
        const { prepare } = env.deps.userScriptLibrary;
        expect(prepare).toHaveBeenCalledTimes(2);
        expect(prepare.mock.calls[0][1]).toMatchObject({ named: new Set(['Scan']), outside: false });
        expect(prepare.mock.calls[1][1].outside).toBe(true);
        expect(env.sentBodies[0].tools.map(t => t.function.name)).toContain('Scan_js');
        expect(env.toolMessages().map(m => m.content)).toEqual(['Result 1', 'Result 2', 'Result 3']);
    });

    it('keeps a request attachment outside even when every message is clean', async () => {
        const env = scriptsEnv([toolsReply(call('Scan_js')), finalReply]);
        env.deps.getSessionForRequest.mockResolvedValue({
            id: 'session-1', messages: [], titleGenerated: true,
            attachments: [{ id: 'a1', filename: 'report.txt', type: 'file', content: 'File body' }]
        });
        await env.run({ data: { userInput: '!Scan' } });
        expect(env.deps.userScriptLibrary.prepare.mock.calls[0][1]).toMatchObject({ outside: true });
        expect(env.deps.backgroundMemory.storeTurnWithEmbeddings).toHaveBeenCalledWith('session-1', 1, 1, '!Scan', 'Final answer',
            { userOutside: true, assistantOutside: true });
    });

    it('counts read_skill as outside text without letting the model name a script', async () => {
        const env = scriptsEnv([toolsReply(call('read_skill', { name: skill.name })), toolsReply(call('Scan_js'))]);
        await env.run();
        expect(env.toolMessages()[0].content).toContain('!Scan');
        expect(env.deps.userScriptLibrary.prepare.mock.calls[0][1]).toMatchObject({ named: new Set(), outside: true });
    });

    it('does not treat page material as a typed name', async () => {
        const env = scriptsEnv([toolsReply(call('Scan_js'))]);
        env.deps.backgroundMemory.buildOptimisedContext.mockResolvedValue([{ role: 'user', content: '!Scan' }, { role: 'user', content: 'Do it' }]);
        await env.run();
        expect(env.deps.userScriptLibrary.prepare.mock.calls[0][1]).toMatchObject({ named: new Set(), outside: true });
    });

    it('keeps an automatically ranked catalogue local without naming scripts', async () => {
        const env = scriptsEnv([toolsReply(call('Scan_js'))]);
        await env.run();
        expect(env.sentBodies[0].messages.some(m => m.content?.includes('[SKILLS]'))).toBe(true);
        expect(env.deps.userScriptLibrary.prepare.mock.calls[0][1]).toMatchObject({ named: new Set(), outside: false });
    });

    it('treats a user-selected skill as naming a script', async () => {
        const env = scriptsEnv([toolsReply(call('Scan_js'))]);
        await env.run({ selectedSkills: [skill.name] });
        expect(env.deps.userScriptLibrary.prepare.mock.calls[0][1]).toMatchObject({ named: new Set(['Scan']), outside: false });
    });
});

describe('MCP request boundaries', () => {
    function environment(bodies, canUseTools = true) {
        const env = createEnv({ bodies, canUseTools });
        const round = {
            definitions: [external('mcp_crm_find')], has: name => name === 'mcp_crm_find',
            markOutside: vi.fn(), invoke: vi.fn(async () => ({ content: 'private-result' }))
        };
        env.deps.mcpTools = { offer: vi.fn(async () => round) };
        env.deps.sidebarFrameRegistry.isConfirmedSender = async () => true;
        env.deps.userScriptLibrary = undefined;
        return { ...env, round };
    }
    it('handles MCP without scripts, keeping calls out of diagnostics', async () => {
        const env = environment([toolsReply(call('mcp_crm_find', { q: 'private-input' })), finalReply]);
        expect((await env.run()).status).toBe('success');
        expect(env.round.invoke).toHaveBeenCalledOnce();
        expect(env.round.markOutside).not.toHaveBeenCalled();
        expect(env.toolMessages()[0].content).toBe('private-result');
        expect(env.deps.backgroundMemory.storeToolCallEmbedding).not.toHaveBeenCalled();
        expect(JSON.stringify([env.deps.console.debug.mock.calls, env.deps.dumpInFrontConsole.mock.calls])).not.toMatch(/private-input|private-result/);
        expect(env.deps.backgroundMemory.storeTurnWithEmbeddings.mock.calls[0].at(-1).assistantOutside).toBe(true);
    });
    it.each(['page','attachment','recipe','history','internal'])('marks %s as outside', async source => {
        const env = environment([toolsReply(call(source === 'internal' ? 'get_current_page' : 'mcp_crm_find')), finalReply]);
        if (source === 'attachment') env.deps.getSessionForRequest.mockResolvedValue({ id: 's', messages: [], attachments: [{ filename: 'test' }] });
        if (source === 'page' || source === 'history') env.deps.backgroundMemory.buildOptimisedContext.mockResolvedValue([{ role: source === 'page' ? 'user' : 'assistant', content: 'foreign' }]);
        if (source === 'recipe') {
            env.deps.skillRecipeRunner = { takeAttached: async () => ({}) };
            env.deps.buildSkillRecipeReference = () => ({ label: 'recipe', body: 'foreign' });
        }
        await env.run();
        expect(env.round.markOutside).toHaveBeenCalled();
    });
    it('requires script approval when MCP tools are offered', async () => {
        const env = environment([toolsReply(call('Scan_js')), finalReply]);
        const prepare = vi.fn(async () => [{ name: 'Scan' }]);
        env.deps.userScriptLibrary = { prepare, tools: async () => [external('Scan_js')], names: () => [],
            outside: env.api.outside, namesWhenUnavailable: async () => false, run_script: async () => ({ content: 'ok' }) };
        await env.run();
        expect(prepare.mock.calls[0][1].outside).toBe(true);
    });
    it.each(['not confirmed','no tools'])('does not send MCP definitions when %s', async mode => {
        const env = environment([finalReply], mode !== 'no tools');
        if (mode === 'not confirmed') env.deps.sidebarFrameRegistry.isConfirmedSender = async () => false;
        await env.run();
        expect(env.sentBodies[0].tools?.some(t => env.round.has(t.function.name))).toBeFalsy();
        expect(env.deps.modelCanUseTools).toHaveBeenCalledOnce();
    });
    it('warns once when offered tools use more than a quarter of the model context and still sends them', async () => {
        const env = environment([toolsReply(call('mcp_crm_find')), finalReply]);
        env.round.definitions[0].function.description = 'x'.repeat(4200);
        env.deps.getModelInfo.mockResolvedValue({ contextWindow: 4096 });
        const session = { id: 'session-1', messages: [], titleGenerated: true };
        env.deps.getSessionForRequest.mockResolvedValue(session);
        let saved;
        env.deps.saveSession.mockImplementation(async value => {
            saved = structuredClone(value);
            return true;
        });
        expect((await env.run()).status).toBe('success');
        expect(env.deps.showUIMessage).toHaveBeenCalledOnce();
        const [warning, type] = env.deps.showUIMessage.mock.calls[0];
        expect(type).toBe('warning');
        expect(warning).toContain('MCP: 1 ticked tool uses about');
        expect(warning).toContain("of this model's context. It is still sent.");
        expect(warning).toContain('Untick tools you do not need');
        expect(warning).not.toMatch(/limit|exceed/i);
        expect(saved.mcpContextWarned).toBe(true);
        expect(env.sentBodies[0].tools.some(tool => env.round.has(tool.function.name))).toBe(true);

        env.deps.showUIMessage.mockClear();
        env.deps.getSessionForRequest.mockImplementation(async () => structuredClone(saved));
        expect((await env.run()).status).toBe('success');
        expect(env.deps.showUIMessage).not.toHaveBeenCalled();
    });
    it('gives no MCP context warning when the context size is unknown', async () => {
        const env = environment([finalReply]);
        env.round.definitions[0].function.description = 'x'.repeat(20000);
        env.deps.getModelInfo.mockResolvedValue({});
        expect((await env.run()).status).toBe('success');
        expect(env.deps.showUIMessage).not.toHaveBeenCalled();
    });
    it('removes only MCP tools at the limit', async () => {
        const env = environment([toolsReply(call('mcp_crm_find')), finalReply]);
        env.round.invoke.mockImplementationOnce(async () => {
            env.round.exhausted = true;
            return { content: 'failed', error: 'failed' };
        });
        expect((await env.run()).status).toBe('success');
        expect(env.deps.showUIMessage.mock.calls.map(args => args[1])).toEqual(['error']);
        expect(env.sentBodies[1].tools).toEqual(INTERNAL);
    });
});
