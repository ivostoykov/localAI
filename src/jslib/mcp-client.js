const mcpClient = (() => {
    const modern = '2026-07-28';
    const legacy = ['2025-11-25', '2025-06-18', '2025-03-26'];
    const requestOptions = { credentials: 'omit', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer' };
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const string = value => typeof value === 'string';
    const fail = code => { throw new Error(code); };

    function validHeaders(schema) {
        const names = new Set();
        function visit(node, reachable, property) {
            if (!node || typeof node !== 'object') return true;
            if (Object.hasOwn(node, 'x-mcp-header')) {
                const header = node['x-mcp-header'];
                if (!property || !string(header) || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header)
                    || !['integer', 'boolean', 'string'].includes(node.type) || names.has(header.toLowerCase())) return false;
                names.add(header.toLowerCase());
            }
            return Object.entries(node).every(([key, child]) => {
                if (reachable && key === 'properties' && object(child)) {
                    return Object.values(child).every(value => visit(value, true, true));
                }
                return visit(child, false, false);
            });
        }
        return visit(schema, true, false);
    }

    function parse(text) {
        try { return JSON.parse(text); } catch { fail('malformed'); }
    }

    async function read(response, sse, id) {
        const reader = response.body?.getReader();
        if (!reader) return '';
        const decoder = new TextDecoder();
        let size = 0, buffer = '', event = [];
        try {
            while (true) {
                const { done, value } = await reader.read();
                size += value?.byteLength || 0;
                if (size > 4 * 1024 * 1024) fail('too-large');
                buffer += decoder.decode(value, { stream: !done });
                if (sse) {
                    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
                    buffer = lines.pop();
                    for (const line of lines) {
                        if (line.startsWith('data:')) event.push(line.slice(5).replace(/^ /, ''));
                        if (!line && event.length) {
                            const data = event.join('\n');
                            event = [];
                            if (!data) continue;
                            const message = parse(data);
                            if (message?.id === id && !message.method) return data;
                        }
                    }
                }
                if (done) return sse ? '' : buffer;
            }
        } finally {
            reader.cancel().catch(() => {});
        }
    }

    function headersFor(server, session) {
        const headers = { Accept: 'application/json, text/event-stream' };
        if (server.token) headers.Authorization = 'Bearer ' + server.token;
        if (session?.version) headers['MCP-Protocol-Version'] = session.version;
        if (session?.id) headers['Mcp-Session-Id'] = session.id;
        return headers;
    }

    async function close(server, session, transport) {
        if (!session?.id) return;
        try {
            const response = await transport(server.url, {
                ...requestOptions, method: 'DELETE', signal: AbortSignal.timeout(2000), headers: headersFor(server, session)
            });
            await response.body?.cancel();
        } catch { /* The remote session may already have expired. */ }
    }

    async function discover(server, session, transport, signal, clientInfo) {
        const deadline = AbortSignal.timeout(60000);
        let sequence = 0;
        async function request(method, params = {}) {
            const timeout = AbortSignal.timeout(20000);
            const combined = AbortSignal.any([signal, deadline, timeout]);
            const notification = method === 'notifications/initialized';
            const id = notification ? undefined : ++sequence;
            const headers = headersFor(server, session);
            headers['Content-Type'] = 'application/json';
            if (session?.version === modern) {
                headers['Mcp-Method'] = method;
                params._meta = {
                    'io.modelcontextprotocol/protocolVersion': modern,
                    'io.modelcontextprotocol/clientInfo': clientInfo,
                    'io.modelcontextprotocol/clientCapabilities': {}
                };
            }
            let response, raw;
            try {
                combined.throwIfAborted();
                response = await transport(server.url, {
                    ...requestOptions, method: 'POST', headers, signal: combined,
                    body: JSON.stringify({ jsonrpc: '2.0', method, id, params })
                });
                if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
                    response.body?.cancel().catch(() => {});
                    fail('redirect');
                }
                const sse = response.ok && response.headers.get('content-type')?.split(';')[0].trim() === 'text/event-stream';
                raw = await read(response, sse, id);
                combined.throwIfAborted();
            } catch (error) {
                if (signal.aborted) fail('cancelled');
                if (combined.aborted) fail('timeout');
                if (['too-large', 'malformed', 'redirect'].includes(error?.message)) throw error;
                fail('unreachable');
            }
            const status = response.status;
            if (status === 401) fail('auth-required');
            if (status === 403) fail(/origin/i.test(raw) ? 'origin-rejected' : 'forbidden');
            if (status === 404 && session?.id) fail('expired');
            let rpc;
            try { rpc = JSON.parse(raw); } catch { /* Legacy errors may be plain text. */ }
            const code = rpc?.error?.code;
            if (method === 'server/discover' && (status === 400 || status === 404 || code === -32601)) {
                if (code === -32022) fail('unsupported-version');
                if (code === -32020 || code === -32021) fail('server');
                fail('legacy');
            }
            if (method === 'initialize' && [404, 405].includes(status)) fail('unsupported-version');
            if (rpc?.error) fail('server');
            if (!response.ok) fail('http');
            if (notification && status === 202) return;
            if (rpc?.jsonrpc !== '2.0' || rpc.id !== id || !object(rpc.result)) fail('malformed');
            if (method === 'initialize') {
                const version = rpc.result.protocolVersion;
                if (!legacy.includes(version)) fail('unsupported-version');
                const sessionId = response.headers.get('Mcp-Session-Id');
                if (sessionId !== null && !/^[!-~]+$/.test(sessionId)) fail('malformed');
                session = { version, id: sessionId };
            }
            return rpc.result;
        }

        async function initialise() {
            session = null;
            const info = await request('initialize', { protocolVersion: legacy[0], capabilities: {}, clientInfo });
            await request('notifications/initialized');
            return info;
        }

        async function catalogue(info) {
            const serverInfo = info._meta?.['io.modelcontextprotocol/serverInfo'] ?? info.serverInfo;
            if (info.supportedVersions !== undefined && !Array.isArray(info.supportedVersions)) fail('malformed');
            if (session.version === modern && info.supportedVersions && !info.supportedVersions.includes(modern)) {
                fail('unsupported-version');
            }
            if (!string(serverInfo?.name) || !string(serverInfo.version) || !object(info.capabilities)) fail('malformed');
            const tools = [], names = new Set(), cursors = new Set();
            let cursor, size = 0, count = 0;
            session.hasTools = Boolean(info.capabilities.tools);
            if (session.hasTools) {
                do {
                    if (cursors.size >= 50) fail('too-large');
                    const page = await request('tools/list', { cursor });
                    if (!Array.isArray(page.tools)) fail('malformed');
                    count += page.tools.length;
                    size += new TextEncoder().encode(JSON.stringify(page.tools)).length;
                    if (count > 1000 || size > 8 * 1024 * 1024) fail('too-large');
                    for (const item of page.tools) {
                        if (!string(item?.name) || !item.name.trim() || !object(item.inputSchema) || !validHeaders(item.inputSchema)) continue;
                        const { name, title, description, inputSchema, annotations } = item;
                        if (names.has(name)) fail('malformed');
                        names.add(name);
                        tools.push({ name, title: string(title) ? title : '', description: string(description) ? description : '',
                            inputSchema, annotations: object(annotations) ? annotations : {} });
                    }
                    cursor = page.nextCursor;
                    if (cursor === undefined) break;
                    if (!string(cursor) || cursors.has(cursor)) fail('malformed');
                    cursors.add(cursor);
                } while (true);
            }
            return { session, tools, protocolVersion: session.version, serverInfo: { name: serverInfo.name, version: serverInfo.version } };
        }

        try {
            if (session && session.version !== modern) {
                return await catalogue({ serverInfo: server.serverInfo, capabilities: session.hasTools ? { tools: {} } : {} });
            }
            session = { version: modern };
            let info;
            try { info = await request('server/discover'); }
            catch (error) {
                if (error.message !== 'legacy') throw error;
                info = await initialise();
            }
            return await catalogue(info);
        } catch (error) {
            if (error.message !== 'expired') throw error;
            return catalogue(await initialise());
        }
    }
    return { discover, close };
})();
