const mcpClient = (() => {
    const modern = '2026-07-28';
    const legacy = ['2025-11-25', '2025-06-18', '2025-03-26'];
    const requestOptions = { credentials: 'omit', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer' };
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const string = value => typeof value === 'string';
    class ProtocolError extends Error {
        constructor(code, detail) {
            super(code);
            this.detail = detail;
        }
    }
    const fail = (code, detail) => { throw new ProtocolError(code, detail); };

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

    async function read(response, sse, id, limit = 4 * 1024 * 1024) {
        const reader = response.body?.getReader();
        if (!reader) return '';
        const decoder = new TextDecoder();
        let size = 0, buffer = '', event = [];
        try {
            while (true) {
                const { done, value } = await reader.read();
                size += value?.byteLength || 0;
                if (size > limit) fail('too-large');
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

    function bearerChallenge(header) {
        const fields = {};
        let bearer = false;
        // A comma outside a quoted string separates parameters or starts another scheme.
        for (const [part] of (header || '').matchAll(/(?:[^",]|"(?:[^"\\]|\\.)*")+/g)) {
            let item = part.trim();
            const scheme = /^([^\s=]+)(?:\s+|$)/.exec(item);
            if (scheme && !item.slice(scheme[0].length).startsWith('=')) {
                if (bearer) break;
                bearer = scheme[1].toLowerCase() === 'bearer';
                item = item.slice(scheme[0].length);
            }
            if (!bearer) continue;
            const param = /^([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s"]+))$/.exec(item);
            if (!param) continue;
            const key = param[1].toLowerCase();
            if (!['resource_metadata', 'scope', 'error'].includes(key)) continue;
            if (Object.hasOwn(fields, key)) fail('malformed');
            fields[key] = param[3] ?? param[2].replace(/\\(.)/g, '$1');
        }
        return { resource_metadata: fields.resource_metadata, scope: fields.scope, insufficient_scope: fields.error === 'insufficient_scope' };
    }

    function headersFor(server, session) {
        const headers = { Accept: 'application/json, text/event-stream' };
        const token = server.oauth?.access || server.token;
        if (token) headers.Authorization = 'Bearer ' + token;
        if (session?.version) headers['MCP-Protocol-Version'] = session.version;
        if (session?.id) headers['Mcp-Session-Id'] = session.id;
        return headers;
    }

    async function close(server, session, transport) {
        if (!session?.id) return;
        const controller = new AbortController();
        let timer;
        const timeout = new Promise(resolve => {
            timer = setTimeout(() => {
                controller.abort();
                resolve();
            }, 2000);
        });
        try {
            const closing = transport(server.url, {
                ...requestOptions, method: 'DELETE', signal: controller.signal, headers: headersFor(server, session)
            }).then(response => response.body?.cancel());
            await Promise.race([closing, timeout]);
        } catch { /* The remote session may already have expired. */ }
        finally { clearTimeout(timer); }
    }

    function headerValue(value) {
        const text = String(value);
        if (!/[^\x20-\x7e]/.test(text) && text.trim() === text && !(text.startsWith('=?base64?') && text.endsWith('?='))) return text;
        let binary = '';
        for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
        return '=?base64?' + btoa(binary) + '?=';
    }

    function mirrorHeaders(headers, schema, args) {
        for (const [key, property] of Object.entries(schema.properties || {})) {
            if (!Object.hasOwn(args, key)) continue;
            const value = args[key];
            if (property['x-mcp-header']) headers['Mcp-Param-' + property['x-mcp-header']] = headerValue(value);
            if (object(value)) mirrorHeaders(headers, property, value);
        }
    }

    async function exchange(server, session, transport, signal, clientInfo, setSession, call, probe = false) {
        const deadline = AbortSignal.timeout(60000);
        let sequence = 0;
        async function request(method, params = {}) {
            const timeout = call ? deadline : AbortSignal.timeout(20000);
            const combined = AbortSignal.any([signal, deadline, timeout]);
            const notification = method === 'notifications/initialized';
            const id = notification ? undefined : ++sequence;
            const headers = headersFor(server, session);
            headers['Content-Type'] = 'application/json';
            if (session?.version === modern) {
                headers['Mcp-Method'] = method;
                if (method === 'tools/call') {
                    headers['Mcp-Name'] = headerValue(params.name);
                    mirrorHeaders(headers, call.tool.inputSchema, params.arguments);
                }
                params._meta = {
                    'io.modelcontextprotocol/protocolVersion': modern,
                    'io.modelcontextprotocol/clientInfo': clientInfo,
                    'io.modelcontextprotocol/clientCapabilities': {}
                };
            }
            let response, raw;
            try {
                combined.throwIfAborted();
                if (call) {
                    if (!call.check()) fail('stale');
                    if (method === 'tools/call') call.sent = true;
                }
                response = await transport(server.url, {
                    ...requestOptions, method: 'POST', headers, signal: combined,
                    body: JSON.stringify({ jsonrpc: '2.0', method, id, params })
                });
                if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
                    response.body?.cancel().catch(() => {});
                    fail('redirect');
                }
                if (probe) {
                    response.body?.cancel().catch(() => {});
                    return response.status === 401 ? bearerChallenge(response.headers.get('www-authenticate')) : {};
                }
                if (server.auth === 'oauth' && [401, 403].includes(response.status)) {
                    const challenge = bearerChallenge(response.headers.get('www-authenticate'));
                    if (call && response.status === 401 && !challenge.insufficient_scope) call.sent = false;
                    if (challenge.insufficient_scope || response.status === 401) {
                        response.body?.cancel().catch(() => {});
                        if (challenge.insufficient_scope) {
                            const scope = challenge.scope;
                            const safe = mcpOAuth.validScopes(scope) && ![server.oauth?.access, server.oauth?.refresh].some(t => t && scope.includes(t));
                            fail('insufficient-scope', safe ? scope.slice(0, 200) : '');
                        }
                        fail('auth-required');
                    }
                }
                if (notification && response.ok) {
                    response.body?.cancel().catch(() => {});
                    return;
                }
                const sse = response.ok && response.headers.get('content-type')?.split(';')[0].trim() === 'text/event-stream';
                raw = await read(response, sse, id);
                combined.throwIfAborted();
            } catch (error) {
                if (signal.aborted) fail('cancelled');
                if (combined.aborted) fail('timeout');
                if (error instanceof ProtocolError) throw error;
                fail('unreachable');
            }
            const status = response.status;
            if (status === 401) fail('auth-required');
            if (status === 403) {
                const html = /^text\/html\b/i.test(response.headers.get('content-type') || '');
                const rejected = !server.omitOrigin && !html && /(?<!cross-)\borigin\b/i.test(raw);
                fail(rejected ? 'origin-rejected' : 'forbidden');
            }
            if ([408, 429].includes(status)) fail('http', status);
            if (status === 404 && session?.id) {
                setSession(null);
                fail('expired', status);
            }
            let rpc;
            try { rpc = JSON.parse(raw); } catch { /* Legacy errors may be plain text. */ }
            if (server.oauth && rpc) {
                const secrets = [server.oauth.access, server.oauth.refresh].filter(Boolean).sort((a, b) => b.length - a.length);
                const mask = value => secrets.reduce((text, token) => text.replaceAll(token, '[token]'), value);
                rpc = JSON.parse(JSON.stringify(rpc), (key, value) => {
                    if (mask(key) !== key) fail('malformed');
                    return string(value) ? mask(value) : value;
                });
            }
            const code = rpc?.error?.code;
            if (method === 'server/discover') {
                const supported = rpc?.error?.data?.supported ?? rpc?.result?.supportedVersions;
                if (Array.isArray(supported) && !supported.includes(modern) && legacy.some(v => supported.includes(v))) {
                    fail('legacy');
                }
                if (code === -32022) fail('unsupported-version');
                const legacyStatus = status >= 400 && status < 500;
                if (code !== -32020 && code !== -32021 && (legacyStatus || rpc?.error)) fail('legacy');
            }
            if (method === 'initialize' && [404, 405].includes(status)) fail('unsupported-version');
            if (rpc?.error) {
                let detail = string(rpc.error.message) ? rpc.error.message.replace(/[\x00-\x1f\x7f-\x9f]/g, '') : '';
                if (server.token) detail = detail.replaceAll(server.token, '[token]');
                fail('server', detail.slice(0, 200));
            }
            if (!response.ok) fail('http', status);
            if (rpc?.jsonrpc !== '2.0' || rpc.id !== id || !object(rpc.result)) fail('malformed');
            if (method === 'initialize') {
                const version = rpc.result.protocolVersion;
                const sessionId = response.headers.get('Mcp-Session-Id');
                if (sessionId !== null && !/^[!-~]+$/.test(sessionId)) fail('malformed');
                session = { version, id: sessionId };
                setSession(session);
                if (!legacy.includes(version)) fail('unsupported-version');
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
            const complete = string(serverInfo?.name) && string(serverInfo.version);
            if ((!complete && session.version !== modern) || !object(info.capabilities)) fail('malformed');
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
            return { session, tools, protocolVersion: session.version, serverInfo: complete ? { name: serverInfo.name, version: serverInfo.version } : null };
        }

        if (probe) return request('server/discover');
        if (call) {
            if (!session) {
                if (server.protocolVersion === modern) session = { version: modern };
                else await initialise();
            }
            const execute = () => request('tools/call', { name: call.tool.name, arguments: call.args });
            try { return await execute(); }
            catch (reason) {
                if (reason.message !== 'expired' || !call.readOnly) throw reason;
                await initialise();
                return execute();
            }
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
    function challenge(server, transport, signal, clientInfo) {
        return exchange(server, { version: modern }, transport, signal, clientInfo, null, null, true);
    }
    return { discover: exchange, call: exchange, close, ProtocolError, challenge, read };
})();
