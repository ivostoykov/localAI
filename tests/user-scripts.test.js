// @vitest-environment node
import { readFileSync } from 'node:fs';
import { vi, it, expect, beforeEach } from 'vitest';

const source = readFileSync('src/jslib/user-scripts.js', 'utf8');
const script = { name: 'Scan_1', description: 'Scan', source: 'return params;' };
const inactiveText = 'Scripts are enabled but inactive. In Options → Scripts, tick Enable scripts to grant the permission. In Chrome, also turn on Allow User Scripts in the extension details.';
const disabledText = 'Scripts are disabled. Turn on Enable scripts in Options → Scripts.';
const call = (params = {}) => ({ function: { name: 'Scan_1_js', arguments: params } });
const area = data => ({
    data, get: async () => structuredClone(data),
    set: async patch => Object.assign(data, structuredClone(patch))
});
let api, lib, ask, context, local, session;
beforeEach(() => {
    local = area({ scriptsEnabled: true, scripts: [script] });
    session = area({});
    api = {
        tabs: { get: async () => context.tab },
        runtime: { getURL: () => 'chrome-extension://id/' },
        permissions: { contains: async () => true },
        storage: { local, session, sync: area({}) },
        userScripts: { execute: vi.fn(async () => [{ result: '42' }]) }
    };
    lib = new Function('chrome', 'navigator', source + '\nreturn userScriptLibrary;')(api, { locks: { request: (_, fn) => fn() } });
    ask = vi.fn(async () => 'always');
    context = { tab: { id: 8, url: 'https://example.org/a' }, sessionId: 's', named: new Set(['Scan_1']), ask };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
async function run(params = {}) {
    const [job] = await lib.prepare([call(params)], context);
    return lib.run_script(job);
}
it('recognises exact library names outside inline and fenced code', () => {
    expect([...lib.names('!Scan_1, !other a!B `!B`\n~~~js\n!B\n~~~', [script, { name: 'B' }])]).toEqual(['Scan_1']);
    expect([...lib.names('```js\n!Scan_1\n```', [script])]).toEqual([]);
});
it('explains inactive and disabled scripts unchanged for preparation and /script', async () => {
    api.permissions.contains = async () => false;
    expect((await lib.prepare([call()], context))[0].error).toBe(inactiveText);
    expect((await lib.test(script.name, {}, context)).error).toBe(inactiveText);

    local.data.scriptsEnabled = false;
    api.permissions.contains = async () => true;
    expect((await lib.prepare([call()], context))[0].error).toBe(disabledText);
    expect((await lib.test(script.name, {}, context)).error).toBe(disabledText);
});

it('detects a named library script only when scripts are enabled but unavailable', async () => {
    api.permissions.contains = async () => false;
    expect(await lib.namesWhenUnavailable('!Scan_1')).toBe(true);
    expect(await lib.namesWhenUnavailable('a !Scan_1 b')).toBe(true);
    expect(await lib.namesWhenUnavailable('`!Scan_1`')).toBe(false);
    expect(await lib.namesWhenUnavailable('```js\n!Scan_1\n```')).toBe(false);
    expect(await lib.namesWhenUnavailable('!Other')).toBe(false);

    local.data.scriptsEnabled = false;
    expect(await lib.namesWhenUnavailable('!Scan_1')).toBe(false);
    local.data.scriptsEnabled = true;
    api.permissions.contains = async () => true;
    expect(await lib.namesWhenUnavailable('!Scan_1')).toBe(false);
});

it('accepts only whole test commands with object arguments', () => {
    expect(lib.command('/script Scan_1')).toEqual({ name: 'Scan_1', params: {} });
    expect(lib.command('/script Scan_1 {"n":2}').params.n).toBe(2);
    expect(lib.command('/script !Scan_1 {"n":2}')).toEqual({ name: 'Scan_1', params: { n: 2 } });
    for (const text of ['/script !!x', '/script ! x', 'go /script x', '/script x {} now', '/script x []']) expect(() => lib.command(text)).toThrow();
});
it('validates names and only offers available scripts', async () => {
    for (const name of ['', ' a', 'a.', 'a'.repeat(62)]) expect(() => lib.validate([{ ...script, name }])).toThrow();
    expect((await lib.tools())[0].function).toMatchObject({ name: 'Scan_1_js', parameters: { type: 'object' } });
    api.permissions.contains = async () => false;
    expect(await lib.tools()).toEqual([]);
    api.permissions.contains = async () => true;
    delete api.userScripts;
    expect(await lib.tools()).toEqual([]);
});
it('uses a single once-only decision by default and executes in the top frame', async () => {
    ask.mockResolvedValue('once');
    const jobs = await lib.prepare([call(), call({ x: 1 })], context);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].remember).toBe(false);
    for (const job of jobs) expect((await lib.run_script(job)).content).toContain('42');
    expect(api.userScripts.execute.mock.calls[0][0]).toMatchObject({ world: 'USER_SCRIPT', target: { tabId: 8, frameIds: [0] } });
    await run();
    expect(ask).toHaveBeenCalledTimes(2);
});
it.each(['session', 'always'])('binds %s to source and clean named requests', async decision => {
    ask.mockResolvedValue(decision);
    await lib.remember(true);
    await run();
    await run();
    expect(ask).toHaveBeenCalledTimes(1);
    expect((decision === 'session' ? session : local).data.scriptGrants.Scan_1).toHaveLength(64);
    context.outside = true;
    await run();
    context.outside = false;
    local.data.scripts[0].source += ' ';
    await run();
    await lib.replace([script]);
    await run();
    await lib.remember(false);
    expect(local.data.scriptGrants).toEqual({});
    expect(session.data.scriptGrants).toEqual({});
    expect(ask).toHaveBeenCalledTimes(4);
});
it('never honours remembered grants on Firefox or for model picks', async () => {
    await lib.remember(true);
    await run();
    context.named.clear();
    await run();
    expect(ask.mock.calls.at(-1)[0].remember).toBe(false);
    context.named.add(script.name);
    api.runtime.getURL = () => 'moz-extension://id/';
    ask.mockResolvedValue('session');
    await run();
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls.at(-1)[0].remember).toBe(false);
    expect(session.data.scriptGrants).toBeUndefined();
});
it('rejects unknown scripts, invalid params, refusal and oversized results', async () => {
    for (const value of [[], null, 'code', { s: 'x'.repeat(70000) }]) expect((await run(value)).error).toBeTruthy();
    ask.mockResolvedValue('cancel');
    expect((await run()).error).toBeTruthy();
    expect(api.userScripts.execute).not.toHaveBeenCalled();
    ask.mockResolvedValue('once');
    api.userScripts.execute.mockResolvedValue([{ result: JSON.stringify('x'.repeat(70000)) }]);
    expect((await run()).error).toBeTruthy();
    await lib.replace([]);
    expect((await run()).error).toMatch(/unknown/i);
});
it('tracks context by provenance and logs user tests without storing results', async () => {
    const clean = message => message.clean === true;
    expect(lib.outside([{ role: 'system', clean: true }, { role: 'user', clean: true }], [], clean)).toBe(false);
    expect(lib.outside([{ role: 'user', clean: true }, { role: 'user' }], [], clean)).toBe(true);
    expect(lib.outside([{ role: 'user', clean: true }], [{}], clean)).toBe(true);
    expect(lib.outside([{ role: 'user' }, { role: 'user' }], [])).toBe(true);
    await lib.test(script.name, { s: 'x'.repeat(2000) }, context);
    expect(ask).not.toHaveBeenCalled();
    const [entry] = await lib.log();
    expect(entry.origin).toBe('user');
    expect(entry.params.length).toBeLessThanOrEqual(1024);
    expect(entry).not.toHaveProperty('result');
    local.data.scriptLog = Array(1100).fill(entry);
    expect(await lib.log()).toHaveLength(1000);
    local.data.scriptLog = [{ ...entry, time: '2000-01-01' }];
    expect(await lib.log()).toEqual([]);
});
it('refuses the whole batch on cancel including previously granted scripts', async () => {
    await lib.save({ ...script, name: 'other' }, '');
    await lib.remember(true);
    await run();
    ask.mockResolvedValue('cancel');
    const jobs = await lib.prepare([call(), { function: { name: 'other_js', arguments: {} } }], context);
    for (const job of jobs) expect((await lib.run_script(job)).error).toMatch(/refused/);
    expect(api.userScripts.execute).toHaveBeenCalledTimes(1);
});
it('refuses late decisions and invalidates pending requests after an import', async () => {
    vi.useFakeTimers();
    try {
        ask.mockImplementation(async ({ expires }) => {
            expect(expires - Date.now()).toBe(300000);
            vi.setSystemTime(expires);
            return 'once';
        });
        expect((await run()).error).toMatch(/expired/);
        ask.mockResolvedValue('once');
        const [job] = await lib.prepare([call()], context);
        await lib.replace([script]);
        expect((await lib.run_script(job)).error).toMatch(/changed/);
        expect(api.userScripts.execute).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
});
it('preserves grants for unrelated saves and drops them on edit even after reverting', async () => {
    await lib.remember(true);
    await run();
    await lib.save({ ...script, name: 'other' }, '');
    await run();
    expect(ask).toHaveBeenCalledTimes(1);
    await lib.save({ ...script, source: 'return 0;' }, script.name);
    await lib.save(script, script.name);
    await run();
    expect(ask).toHaveBeenCalledTimes(2);
});
it('does not execute parameters as source or let an unavailable switch expose tools', async () => {
    const params = JSON.parse('{"text":"\`); throw Error();//","__proto__":{"a":1}}');
    api.userScripts.execute.mockImplementation(async ({ js }) => [{ result: await new Function('return ' + js[0].code)() }]);
    const result = await lib.test(script.name, params, context);
    expect(result.content).toContain(JSON.stringify(params));
    api.userScripts.getScripts = async () => { throw Error('switch off'); };
    expect(await lib.tools()).toEqual([]);
    expect(await lib.namesWhenUnavailable('!Scan_1')).toBe(true);
});

it('accepts a consent response only from the extension popup and expires unanswered requests', async () => {
    const source = readFileSync('src/jslib/script-consent.js', 'utf8');
    const onRemoved = { addListener: vi.fn(), removeListener: vi.fn() };
    api.windows = { create: vi.fn(async () => ({ id: 5 })), onRemoved };
    api.runtime = { id: 'id', getURL: path => 'chrome-extension://id/' + path };
    const { askScriptConsent, scriptConsentMessage } = new Function('chrome',
        source + '\nreturn { askScriptConsent, scriptConsentMessage };')(api);
    vi.useFakeTimers();
    try {
        const expires = Date.now() + 300000;
        const signal = new AbortController().signal;
        const pending = askScriptConsent({ expires }, signal);
        const { url } = api.windows.create.mock.calls[0][0];
        expect(scriptConsentMessage({ id: 'id', url: url + 'other' }, 'always')).toBeNull();
        expect(scriptConsentMessage({ id: 'other', url }, 'once')).toBeNull();
        expect(scriptConsentMessage({ id: 'id', url })).toEqual({ expires });
        scriptConsentMessage({ id: 'id', url }, 'once');
        expect(await pending).toBe('once');
        expect(scriptConsentMessage({ id: 'id', url })).toBeNull();
        const expired = askScriptConsent({ expires }, signal);
        await vi.advanceTimersByTimeAsync(300000);
        expect(await expired).toBe('cancel');
        expect(onRemoved.removeListener).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
});
it('refuses a run if the tab navigates during consent', async () => {
    ask.mockResolvedValue('once');
    const [job] = await lib.prepare([call()], context);
    api.tabs.get = async () => ({ ...context.tab, url: 'https://other.example/' });
    expect((await lib.run_script(job)).error).toMatch(/navigated/);
    expect(api.userScripts.execute).not.toHaveBeenCalled();
});

it('explains strict JSON with a script-specific example and only flags keys outside strings', () => {
    const example = 'Parameters must be strict JSON with quoted keys, for example: /script Scan_1 {"mode":"data"}';
    const parse = json => lib.command('/script Scan_1 ' + json).params;
    for (const json of ['{mode: "data"}', '{"x":1, mode: "data"}']) {
        expect(() => parse(json)).toThrowError(new Error('Keys must be in double quotes. ' + example));
    }
    for (const json of ['{"mode":', '{"mode":"{key: x}",', '{"mode":"unfinished, key:']) {
        expect(() => parse(json)).toThrowError(new Error(example));
    }
    expect(parse('{"mode":"data"}')).toEqual({ mode: 'data' });
    expect(() => parse('[]')).toThrow('must be a JSON object');
});

it('closes the MCP consent window when the reply is stopped or the window expires', async () => {
    const source = readFileSync('src/jslib/script-consent.js', 'utf8');
    api.windows = { create: vi.fn(async () => ({ id: 8 })), remove: vi.fn(async () => {}),
        onRemoved: { addListener: vi.fn(), removeListener: vi.fn() } };
    api.runtime = { id: 'id', getURL: path => 'chrome-extension://id/' + path };
    const ask = new Function('chrome', source + '\nreturn askScriptConsent;')(api);
    vi.useFakeTimers();
    try {
        for (const stop of [true,false]) {
            const controller = new AbortController();
            const pending = ask({ kind: 'mcp', expires: Date.now() + 300000 }, controller.signal, 'mcp-consent.html');
            await Promise.resolve();
            if (stop) controller.abort();
            else await vi.advanceTimersByTimeAsync(300000);
            expect(await pending).toBe('cancel');
        }
        expect(api.windows.create.mock.calls[0][0].url).toContain('mcp-consent.html?request=');
        expect(api.windows.remove).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
});
