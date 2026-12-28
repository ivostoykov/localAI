// @vitest-environment node
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';

const source = ['client', 'servers'].map(name => readFileSync('src/jslib/mcp-' + name + '.js', 'utf8')).join('\n');
const options = { id: 'local', url: 'chrome-extension://local/options.html' };
const base = { name: 'Test', url: 'https://example.org/mcp', auth: 'none', omitOrigin: false };
const info = { serverInfo: { name: 'CRM', version: '1' }, capabilities: { tools: {} } };
const tool = { name: 'find', inputSchema: {} };
const json = (id, result, headers) => Response.json({ jsonrpc: '2.0', id, result }, { headers });
let fetch, api, db, send, restart;
beforeEach(() => {
    db = new IDBFactory();
    api = {
        runtime: { id: 'local', getURL: path => 'chrome-extension://local/' + path, getManifest: () => ({ version: '1' }) },
        declarativeNetRequest: { updateSessionRules: vi.fn(), getSessionRules: async () => [] },
        storage: { local: { set: vi.fn() } }
    };
    fetch = vi.fn(async (_, init) => {
        const { method, id } = JSON.parse(init.body);
        return json(id, method === 'server/discover' ? info : { tools: [tool] });
    });
    restart = () => {
        const handle = new Function('chrome', 'indexedDB', 'fetch', 'isOptionsPageSender', source + '\nreturn mcpMessage;')
            (api, db, fetch, sender => sender.url.startsWith(options.url));
        send = (action, data, sender = options) => handle({ action: 'mcp' + action, ...data }, sender);
    };
    restart();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const save = async changes => (await send('Save', { server: { ...base, ...changes } })).server;
const connect = async changes => send('Connect', await save(changes));

it.each([[{ name: ' ' }, 'invalid-name'], ...['http://example.org','ftp://localhost','https://u@x','https://x#','http://127.example.org'].map(url => [{ url }, 'invalid-url']),
    [{ auth: 'bearer', url: 'http://localhost' }, 'invalid-url'], [{ auth: 'bearer', token: 'bad token' }, 'invalid-token']])('rejects %j', async (server, code) => {
    expect((await send('Save', { server: { ...base, ...server } })).error.code).toBe(code);
});
it.each(['localhost','127.2.3.4','[::1]'])('accepts loopback %s', async host => {
    expect((await save({ url: 'http://' + host })).id).toBeTruthy();
});
it('refuses other senders and unknown ids', async () => {
    for (const sender of [{ ...options, id: 'other' }, { ...options, url: base.url }, { ...options, url: 'chrome-extension://local/sidebar.html' }]) {
        expect((await send('List', {}, sender)).error.code).toBe('forbidden');
    }
    expect((await send('Connect', { id: 'missing' })).error.code).toBe('not-found');
});
it('isolates identical names, replaces catalogues and retains the last success on failure', async () => {
    const a = (await connect()).server;
    const b = (await connect({ url: base.url + '2' })).server;
    expect(a.tools[0].name).toBe('find');
    fetch.mockImplementation(async (_, init) => json(JSON.parse(init.body).id, { ...info, tools: [{ ...tool, name: 'new' }] }));
    expect((await send('Refresh', a)).server.tools[0].name).toBe('new');
    fetch.mockRejectedValue(new Error());
    expect((await send('Refresh', a)).error.code).toBe('unreachable');
    fetch.mockClear();
    restart();
    expect((await send('List')).servers.map(s => [s.status,s.tools[0].name])).toEqual([['error','new'],['connected','find']]);
    expect(fetch).not.toHaveBeenCalled();
    await send('Disconnect', b);
    expect((await send('Refresh', b)).error).toBeTruthy();
    expect(await send('Remove', b)).toEqual({ removed: true });
    expect(fetch).not.toHaveBeenCalled();
});
it('keeps bearer credentials private and clears them on disconnect or URL change', async () => {
    const token = 'secret-TEST';
    const logs = ['debug','error','log','warn'].map(key => vi.spyOn(console,key));
    const a = await save({ auth: 'bearer', token });
    const b = await save({ ...a, name: 'renamed', token: '' });
    expect(b.hasToken).toBe(true);
    const reply = await send('Connect', b);
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + token);
    expect(JSON.stringify([a,b,reply,await send('List'),logs.map(l => l.mock.calls)])).not.toContain(token);
    expect(api.storage.local.set).not.toHaveBeenCalled();
    expect((await send('Disconnect', a)).server.hasToken).toBe(false);
    expect((await send('Connect', a)).error.code).toBe('token-required');
    await save({ ...a, token });
    expect((await save({ ...a, url: base.url + '2' })).hasToken).toBe(false);
});
it.each(['Connect','Refresh'])('cancels %s and rejects late results', async action => {
    const a = action === 'Connect' ? await save() : (await connect()).server;
    const started = Promise.withResolvers();
    const late = Promise.withResolvers();
    fetch.mockImplementationOnce(() => { started.resolve(); return late.promise; });
    const pending = send(action, a);
    await started.promise;
    await send('Disconnect', a);
    late.resolve(json(1, info));
    expect((await pending).error.code).toBe('cancelled');
    expect((await send('List')).servers[0].status).toBe('disconnected');
});
it('scopes Origin removal and fails closed', async () => {
    const dnr = api.declarativeNetRequest.updateSessionRules;
    const a = (await connect({ omitOrigin: true })).server;
    const rule = dnr.mock.calls.flatMap(([x]) => x.addRules || [])[0];
    expect(rule.condition).toMatchObject({ initiatorDomains: ['local'], tabIds: [-1], resourceTypes: ['xmlhttprequest'] });
    await save({ ...a, omitOrigin: false });
    expect(dnr.mock.calls.at(-1)[0].removeRuleIds).toContain(rule.id);
    fetch.mockClear();
    dnr.mockRejectedValue(new Error());
    expect((await connect({ omitOrigin: true })).error.code).toBe('origin-rule');
    expect(fetch).not.toHaveBeenCalled();
});
it.each([[401,'auth-required'],[403,'forbidden'],[403,'origin-rejected','Origin'],[500,'http'],[302,'redirect'],[200,'malformed'],[200,'too-large','a'.repeat(4194305)]])('maps %s to %s', async (status,code,body) => {
    fetch.mockImplementation(async () => new Response(body, { status, headers: { 'Content-Type': 'application/json' } }));
    expect((await connect()).error.code).toBe(code);
});

it.each(['2025-03-26','2025-06-18','2025-11-25','2024-11-05'])('negotiates %s', async protocolVersion => {
    let count = 0;
    fetch.mockImplementation(async (_, init) => {
        if (init.method === 'DELETE') return new Response(null);
        const { method, id } = JSON.parse(init.body);
        if (method === 'server/discover') return new Response(null, { status: 400 });
        if (method === 'initialize') return json(id, { ...info, protocolVersion }, { 'Mcp-Session-Id': String(++count) });
        if (method === 'notifications/initialized') return new Response(null, { status: 202 });
        if (init.headers['Mcp-Session-Id'] === '1') return new Response(null, { status: 404 });
        return json(id, { tools: [tool] });
    });
    const result = await connect();
    if (protocolVersion === '2024-11-05') return expect(result.error.code).toBe('unsupported-version');
    expect(result.server.protocolVersion).toBe(protocolVersion);
    expect(count).toBe(2);
    await send('Disconnect', result.server);
    expect(fetch.mock.calls.at(-1)[1]).toMatchObject({ method: 'DELETE', headers: { 'Mcp-Session-Id': '2' } });
});

function pages(generate) {
    fetch.mockImplementation(async (_, init) => {
        const { method, id, params } = JSON.parse(init.body);
        if (method === 'server/discover') return json(id, info);
        return json(id, generate(id, params.cursor));
    });
}
it.each([
    [() => ({ tools: [tool,tool] }), 'malformed'],
    [() => ({ tools: [], nextCursor: '' }), 'malformed'],
    [id => ({ tools: [], nextCursor: String(id) }), 'too-large'],
    [() => ({ tools: Array(1001).fill({}) }), 'too-large'],
    [id => ({ tools: [{ ...tool, name: String(id), description: 'a'.repeat(3000000) }], nextCursor: String(id) }), 'too-large']
])('limits discovery %#', async (generate, code) => {
    pages(generate);
    expect((await connect()).error.code).toBe(code);
});
it('supports empty cursors, filters invalid headers, drops incomplete tools and hides schemas', async () => {
    const header = { type: 'string', 'x-mcp-header': 'test' };
    const schemas = [header, { items: header }, { properties: { a: header, b: { ...header, 'x-mcp-header': 'Test' } } },
        { properties: { a: { ...header, type: 'number' } } }, { properties: { a: { ...header, 'x-mcp-header': 'bad value' } } }];
    pages((id, cursor) => cursor === '' ? { tools: [tool] } : {
        tools: [null, {}, { name: 'a' }, ...schemas.map(inputSchema => ({ ...tool, inputSchema }))], nextCursor: ''
    });
    expect((await connect()).server.tools).toEqual([{ name: 'find', title: '', description: '' }]);
});
it('reads SSE across chunks, ignores notifications and stops at the result', async () => {
    fetch.mockImplementation(async (_, init) => {
        const { method, id, params } = JSON.parse(init.body);
        expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer' });
        expect(init.headers['Mcp-Method']).toBe(method);
        expect(params._meta['io.modelcontextprotocol/protocolVersion']).toBe('2026-07-28');
        const result = method === 'server/discover' ? info : { tools: [tool] };
        const data = 'data: {"method":"notice"}\r\n\r\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\r\n\r\n';
        return new Response(new ReadableStream({ start(controller) {
            for (const c of data) controller.enqueue(new TextEncoder().encode(c));
        } }), { headers: { 'Content-Type': 'text/event-stream' } });
    });
    expect((await connect()).server.tools).toHaveLength(1);
});
it('reports server errors safely', async () => {
    fetch.mockResolvedValue(Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32020, message: 'private' } }));
    expect((await connect()).error.code).toBe('server');
});
it('reports storage failure', async () => {
    db.open = () => { throw new Error('private'); };
    expect((await send('List')).error.code).toBe('storage');
});
it('times out requests and recovers interrupted work after restart', async () => {
    const started = Promise.withResolvers();
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 20000 ? timeout.signal : new AbortController().signal);
    fetch.mockImplementation(async (_, { signal }) => {
        started.resolve();
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    });
    const pending = connect();
    await started.promise;
    restart();
    expect((await send('List')).servers[0].error.code).toBe('cancelled');
    timeout.abort();
    expect((await pending).error.code).toBe('timeout');
});

it('reads modern server metadata and rejects incompatible versions', async () => {
    const modern = { capabilities: info.capabilities, supportedVersions: ['2026-07-28'],
        _meta: { 'io.modelcontextprotocol/serverInfo': info.serverInfo } };
    fetch.mockResolvedValueOnce(json(1, modern));
    expect((await connect()).server.serverInfo).toEqual(info.serverInfo);
    fetch.mockResolvedValueOnce(json(1, { ...modern, supportedVersions: ['unknown'] }));
    expect((await connect()).error.code).toBe('unsupported-version');
});
it('does not retry a recognised modern error as a legacy request', async () => {
    fetch.mockResolvedValueOnce(Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32022 } }, { status: 400 }));
    expect((await connect()).error.code).toBe('unsupported-version');
    expect(fetch).toHaveBeenCalledTimes(1);
});
it('ends a session on Origin change, clears tools on endpoint or account change', async () => {
    const a = (await connect({ omitOrigin: true })).server;
    const b = await save({ ...a, omitOrigin: false });
    expect(b.status).toBe('disconnected');
    expect(b.tools).toHaveLength(1);
    expect((await save({ ...b, auth: 'bearer' })).tools).toHaveLength(0);
    const c = (await connect()).server;
    expect((await save({ ...c, url: 'https://other.example' })).tools).toHaveLength(0);
});

it('authenticates to a protected HTTPS fixture and follows paginated SSE results', async () => {
    const { fixture } = await import('./fixtures/mcp/server.mjs');
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { request } = await import('node:https');
    const { once } = await import('node:events');
    const dir = mkdtempSync(join(tmpdir(), 'localai-mcp-'));
    const cert = join(dir, 'cert.pem'), key = join(dir, 'key.pem');
    let server;
    try {
        execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
            '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert], { stdio: 'ignore' });
        server = fixture({ cert, key, token: 'fixture-only', sse: true, 'tool-count': 30, 'page-size': 4 });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const url = 'https://127.0.0.1:' + server.address().port + '/mcp';
        fetch.mockImplementation((endpoint, init) => new Promise((resolve, reject) => {
            const req = request(endpoint, { method: init.method, headers: init.headers, ca: readFileSync(cert), signal: init.signal },
                res => resolve(new Response(res, { status: res.statusCode, headers: res.headers })));
            req.on('error', reject);
            req.end(init.body);
        }));
        expect((await connect({ url })).error.code).toBe('auth-required');
        const reply = await connect({ url, auth: 'bearer', token: 'fixture-only' });
        expect(reply.server.tools).toHaveLength(30);
        expect(JSON.stringify(reply)).not.toContain('fixture-only');
    } finally {
        server?.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

it('rejects repeated expiry after one session retry', async () => {
    fetch.mockImplementation(async (_, init) => {
        const { method, id } = JSON.parse(init.body);
        if (method === 'server/discover') return new Response(null, { status: 400 });
        if (method === 'initialize') return json(id, { ...info, protocolVersion: '2025-11-25' }, { 'Mcp-Session-Id': String(id) });
        if (method === 'notifications/initialized') return new Response(null, { status: 202 });
        return new Response(null, { status: 404 });
    });
    expect((await connect()).error.code).toBe('http');
    expect(fetch).toHaveBeenCalledTimes(7);
});
it('does not silently omit Origin on a second connection to the same URL', async () => {
    const first = (await connect({ omitOrigin: true })).server;
    const second = await save({ name: 'other' });
    fetch.mockClear();
    expect((await send('Connect', second)).error.message).toMatch(/same URL/);
    expect(fetch).not.toHaveBeenCalled();
    await send('Disconnect', first);
    expect((await send('Connect', second)).server.status).toBe('connected');
});
it('limits the whole operation independently of per-request timeouts', async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 60000 ? deadline.signal : new AbortController().signal);
    fetch.mockImplementationOnce(async () => { deadline.abort(); return json(1, info); });
    expect((await connect()).error.code).toBe('timeout');
    expect(fetch).toHaveBeenCalledTimes(1);
});
it('does not restore a removed server on late completion', async () => {
    const started = Promise.withResolvers(), late = Promise.withResolvers();
    const row = await save({ omitOrigin: true });
    fetch.mockImplementationOnce(() => { started.resolve(); return late.promise; });
    const pending = send('Connect', row);
    await started.promise;
    await send('Remove', row);
    late.resolve(json(1, info));
    expect((await pending).error.code).toBe('cancelled');
    expect((await send('List')).servers).toEqual([]);
    expect(api.declarativeNetRequest.updateSessionRules.mock.calls.at(-1)[0].addRules).toEqual([]);
});

function legacyServer(probe, acknowledgement = 202, list = id => json(id, { tools: [] })) {
    fetch.mockImplementation(async (_, init) => {
        if (init.method === 'DELETE') return new Response(null);
        const { method, id } = JSON.parse(init.body);
        if (method === 'server/discover') return probe;
        if (method === 'initialize') return json(id, { ...info, protocolVersion: '2025-11-25' }, { 'Mcp-Session-Id': 'active' });
        if (method === 'notifications/initialized') return new Response(null, { status: acknowledgement });
        return list(id);
    });
}
it.each([-32600,-32602,-32000,405,422])('tries legacy discovery after %s', async code => {
    legacyServer(code < 0 ? Response.json({ jsonrpc: '2.0', id: 1, error: { code } }) : new Response(null, { status: code }));
    expect((await connect()).server.protocolVersion).toBe('2025-11-25');
});
it.each([408,429,503])('reports HTTP %s without retrying', async status => {
    fetch.mockResolvedValueOnce(new Response(null, { status }));
    expect((await connect()).error.message).toContain(String(status));
    expect(fetch).toHaveBeenCalledTimes(1);
});
it.each([true,false])('uses advertised legacy versions on error=%s', async error => {
    const supported = ['2025-06-18'];
    legacyServer(error ? Response.json({ error: { code: -32022, data: { supported } } }, { status: 400 })
        : json(1, { ...info, supportedVersions: supported }));
    expect((await connect()).server.status).toBe('connected');
});
it.each([200,204])('accepts notification status %i', async status => {
    legacyServer(new Response(null, { status: 400 }), status);
    expect((await connect()).server.status).toBe('connected');
});
it.each([undefined,{ name: 'only' }])('accepts incomplete modern metadata %#', async serverInfo => {
    fetch.mockResolvedValueOnce(json(1, { ...info, serverInfo }));
    expect((await connect()).server).toMatchObject({ status: 'connected', serverInfo: null });
});
it.each([['text/html','Origin',false],['text/plain','cross-origin',false],['text/plain','original',false],
    ['application/json','Invalid Origin',true]])('avoids false Origin advice %#', async (type, body, omitOrigin) => {
    fetch.mockResolvedValueOnce(new Response(body, { status: 403, headers: { 'Content-Type': type } }));
    expect((await connect({ omitOrigin })).error.code).toBe('forbidden');
});
it('sanitises and bounds the RPC diagnostic before saving it', async () => {
    const token = 'token-235';
    const message = 'Bad\nvalue ' + token + ' ' + token + '\u0001' + 'x'.repeat(250);
    fetch.mockResolvedValueOnce(Response.json({ error: { code: -32021, message } }));
    const result = await connect({ auth: 'bearer', token });
    expect(result.error.message).toContain('Badvalue [token] [token]');
    expect(result.error.message).not.toContain('x'.repeat(180));
    expect(JSON.stringify([result,await send('List')])).not.toContain(token);
});
it('allows ordinary tool text containing a short token', async () => {
    pages(() => ({ tools: [{ ...tool, description: 'Run a test' }] }));
    expect((await connect({ auth: 'bearer', token: 'test' })).server.status).toBe('connected');
});
it('waits for DELETE before removing the Origin rule', async () => {
    legacyServer(new Response(null, { status: 400 }));
    const row = (await connect({ omitOrigin: true })).server;
    const order = [];
    fetch.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        order.push('delete');
        return new Response(null);
    });
    api.declarativeNetRequest.updateSessionRules.mockImplementation(() => order.push('rule'));
    await send('Disconnect', row);
    expect(order).toEqual(['delete','rule']);
});
it.each([true,false])('closes a newly allocated session on cancellation=%s', async cancel => {
    const started = Promise.withResolvers(), late = Promise.withResolvers();
    legacyServer(new Response(null, { status: 400 }), 202, () => { started.resolve(); return late.promise; });
    const row = await save({ omitOrigin: true });
    const pending = send('Connect', row);
    await started.promise;
    if (cancel) {
        expect((await send('Connect', row)).error.message).toMatch(/already running/);
        await send('Disconnect', row);
    }
    late.resolve(new Response('invalid'));
    expect((await pending).error.code).toBe(cancel ? 'cancelled' : 'malformed');
    expect(fetch.mock.calls.at(-1)[1]).toMatchObject({ method: 'DELETE', headers: { 'Mcp-Session-Id': 'active' } });
});
it('classifies excessive schema nesting as malformed', async () => {
    const deep = '{"a":'.repeat(15000) + '{}' + '}'.repeat(15000);
    fetch.mockResolvedValueOnce(json(1, info)).mockResolvedValueOnce(new Response(
        '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"deep","inputSchema":' + deep + '}]}}'));
    expect((await connect()).error.code).toBe('malformed');
});
it.each([408,429])('does not retry HTTP %i with advertised versions', async status => {
    fetch.mockResolvedValueOnce(Response.json({ error: { code: -32022, data: { supported: ['2025-03-26'] } } }, { status }));
    expect((await connect()).error.message).toContain(String(status));
    expect(fetch).toHaveBeenCalledTimes(1);
});
it('cancels the acknowledgement body without parsing it', async () => {
    const cancel = vi.fn();
    fetch.mockResolvedValueOnce(new Response(null, { status: 400 }))
        .mockResolvedValueOnce(json(2, { ...info, protocolVersion: '2025-11-25' }))
        .mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
    expect((await connect()).server.status).toBe('connected');
    expect(cancel).toHaveBeenCalledOnce();
});
it('limits the rule removal wait when a closing request stalls', async () => {
    legacyServer(new Response(null, { status: 400 }));
    const row = (await connect({ omitOrigin: true })).server;
    const started = Promise.withResolvers();
    fetch.mockImplementationOnce(() => { started.resolve(); return new Promise(() => {}); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const disconnect = send('Disconnect', row);
    await started.promise;
    await vi.advanceTimersByTimeAsync(2000);
    expect((await disconnect).server.status).toBe('disconnected');
}, 1000);
