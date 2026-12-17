// @vitest-environment node
import { readFileSync } from 'node:fs';
import { vi, it, expect, beforeEach } from 'vitest';

const source = readFileSync('src/jslib/user-scripts.js', 'utf8');
const script = { name: 'Scan_1', description: 'Scan', source: 'return params;' };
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
it('accepts only whole test commands with object arguments', () => {
    expect(lib.command('/script Scan_1')).toEqual({ name: 'Scan_1', params: {} });
    expect(lib.command('/script Scan_1 {"n":2}').params.n).toBe(2);
    for (const text of ['go /script x', '/script x {} now', '/script x []']) expect(() => lib.command(text)).toThrow();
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
    expect(lib.outside([{ role: 'system' }, { role: 'user' }], [])).toBe(false);
    expect(lib.outside([{ role: 'user' }, { role: 'user' }], [])).toBe(true);
    expect(lib.outside([{ role: 'user' }], [{}])).toBe(true);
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
