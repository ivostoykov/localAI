const mcpMessage = (() => {
    const messages = {
        'unsupported-tool': 'This tool uses an unsupported schema. Choose another tool.',
        'invalid-permission': 'This permission is invalid. Choose a listed permission.',
        'invalid-name': 'The server name is missing. Enter a name.',
        'invalid-url': 'The server URL is invalid. Use HTTPS or loopback HTTP without credentials or a fragment. Bearer authentication requires HTTPS.',
        'invalid-token': 'The authentication details are invalid. Use a bearer token containing printable ASCII characters without spaces.',
        'token-required': 'No bearer token is saved. Save one before connecting.',
        'auth-required': 'The server refused the sign-in (HTTP 401). Check the authentication method and bearer token.',
        'origin-rejected': 'The server rejected the Origin header (HTTP 403). Check whether the server accepts requests from this extension.',
        forbidden: 'Access was refused (HTTP 403). Check the permissions for this server.',
        unreachable: 'The server could not be reached. Check the server address and network connection.',
        timeout: 'The server took too long to reply. Try again.',
        redirect: 'The server redirected the request. Enter the final server URL directly.',
        'too-large': 'The response exceeded the size or pagination limit. Reduce the catalogue size and try again.',
        malformed: 'The server returned an invalid response. Check that the endpoint supports MCP.',
        'unsupported-version': 'The endpoint does not support a compatible MCP version. Check the URL path and Streamable HTTP support.',
        http: 'The HTTP request failed. Check the endpoint and try again.',
        server: 'The server reported an MCP error. Check the server configuration and try again.',
        cancelled: 'The request was cancelled. Connect again when ready.',
        'not-found': 'The server was not found. Select a saved server.',
        'origin-rule': 'The browser could not install or remove the Origin rule. Check host access and try again.',
        storage: 'The browser could not read or save server data. Check local storage and try again.'
    };
    function failure(code, detail) {
        if (code === 'origin-conflict') return { code: 'origin-rule',
            message: 'Another server with the same URL uses the opposite Origin setting. Disconnect it or use the same setting.' };
        if (code === 'busy') return { code: 'cancelled',
            message: 'A connection or refresh is already running. Wait for it to finish or disconnect.' };
        if (code === 'http') return { code, message: `The request failed (HTTP ${detail}). Check the endpoint and try again.` };
        if (code === 'server' && detail) return { code,
            message: `The server reported an MCP error “${detail}”. Check the server configuration and try again.` };
        if (!Object.hasOwn(messages, code)) code = 'storage';
        return { code, message: messages[code] };
    }

    const sessions = new Map(), pending = new Map();
    const running = new Set();
    let database, records, switches;

    function abortCalls(id, sessionId) {
        for (const job of running) {
            if (job.id === id && (!sessionId || job.sessionId === sessionId)) job.controller.abort();
        }
    }

    function active(id, sessionId) {
        return !switches.get(sessionId)?.includes(id);
    }

    async function transaction(mode, action, table = 'servers') {
        return new Promise((resolve, reject) => {
            const tx = database.transaction(table, mode);
            tx.onabort = () => reject(new Error('storage'));
            const request = action(tx.objectStore(table));
            tx.oncomplete = () => resolve(request.result);
        });
    }

    async function load() {
        if (records) return;
        database = await new Promise((resolve, reject) => {
            const open = indexedDB.open('LocalAIMcp', 2);
            open.onupgradeneeded = event => {
                if (!event.oldVersion) open.result.createObjectStore('servers', { keyPath: 'id' });
                open.result.createObjectStore('conversations');
            };
            open.onerror = () => reject(new Error('storage'));
            open.onsuccess = () => resolve(open.result);
        });
        const rows = await transaction('readonly', store => store.getAll());
        switches = new Map(await transaction('readonly', store => store.get('switches'), 'conversations'));
        const recovered = new Map();
        for (const row of rows.sort((a, b) => a.order - b.order)) {
            if (row.status === 'connecting') {
                row.status = 'error';
                row.error = failure('cancelled');
                if (row.omitOrigin) {
                    try { await rule(row, false); } catch { row.error = failure('origin-rule'); }
                }
                await transaction('readwrite', store => store.put(row));
            }
            row.permission ??= 'ask';
            recovered.set(row.id, row);
        }
        records = recovered;
    }

    async function put(row) {
        await transaction('readwrite', store => store.put(row));
        records.set(row.id, row);
    }

    function view(row) {
        const { id, name, url, auth, omitOrigin, status, protocolVersion, serverInfo, toolsUpdatedAt, error } = row;
        return { id, name, url, auth, omitOrigin, status, protocolVersion, serverInfo, toolsUpdatedAt, error,
            permission: row.permission, hasToken: Boolean(row.token), tools: mcpTools.views(row) };
    }

    function settings(input, old) {
        if (typeof input?.name !== 'string' || !input.name.trim()) throw new Error('invalid-name');
        const { auth, omitOrigin = false } = input;
        if (!['none', 'bearer'].includes(auth)) throw new Error('invalid-token');
        let url;
        try { url = new URL(input.url); } catch { throw new Error('invalid-url'); }
        const local = ['localhost', '[::1]'].includes(url.hostname) || /^127(\.\d+){3}$/.test(url.hostname);
        if (url.username || url.password || url.href.includes('#') ||
            !(url.protocol === 'https:' || (url.protocol === 'http:' && local && auth === 'none'))) throw new Error('invalid-url');
        const changed = old?.auth !== auth || old?.url !== url.href;
        let token = '';
        if (auth === 'bearer') {
            token = input.token ?? '';
            if (typeof token !== 'string' || /[^!-~]/.test(token)) throw new Error('invalid-token');
            if (!token && !changed) token = old.token;
        }
        const reset = changed || token !== old?.token;
        const row = old || { id: crypto.randomUUID(), order: (Array.from(records.values()).at(-1)?.order || 0) + 1,
            revision: 0, ruleId: Math.max(0, ...Array.from(records.values(), item => item.ruleId)) + 1 };
        return {
            ...row, name: input.name.trim(), auth, token, url: url.href, omitOrigin: omitOrigin === true,
            ...(reset && { permission: 'ask', tools: [], serverInfo: null, protocolVersion: null, toolsUpdatedAt: null, revision: row.revision + 1 }),
            ...((reset || old?.omitOrigin !== (omitOrigin === true)) && { status: 'disconnected', error: null })
        };
    }

    async function rule(row, install) {
        const id = row.ruleId;
        const addRules = [];
        if (install) {
            const regexFilter = '^' + row.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
            addRules.push({
                id, action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Origin', operation: 'remove' }] },
                condition: { regexFilter, isUrlFilterCaseSensitive: true, tabIds: [-1], resourceTypes: ['xmlhttprequest'],
                    initiatorDomains: [new URL(chrome.runtime.getURL('/')).hostname] }
            });
        }
        try { await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id], addRules }); }
        catch { throw new Error('origin-rule'); }
    }

    async function closeSession(row) {
        const session = sessions.get(row.id);
        sessions.delete(row.id);
        const closing = mcpClient.close(row, session, fetch);
        if (row.omitOrigin) await closing;
    }

    async function stop(row) {
        abortCalls(row.id);
        pending.get(row.id)?.abort();
        pending.delete(row.id);
        await closeSession(row);
        if (row.omitOrigin) {
            try { await rule(row, false); }
            catch {
                const failed = { ...row, token: '', status: 'error', error: failure('origin-rule') };
                await put(failed);
                throw new Error('origin-rule');
            }
        }
    }

    // Serialise storage changes, but let Disconnect run while discovery is in flight.
    let queue = Promise.resolve();
    function serial(action) {
        const result = queue.then(action);
        queue = result.catch(() => {});
        return result;
    }

    async function run(row, controller) {
        let discovery, error;
        try {
            discovery = await mcpClient.discover(row, sessions.get(row.id), fetch, controller.signal,
                { name: 'localAI', version: chrome.runtime.getManifest().version }, session => {
                    if (session) sessions.set(row.id, session);
                    else sessions.delete(row.id);
                });
        } catch (reason) {
            error = reason instanceof mcpClient.ProtocolError
                ? failure(reason.message === 'expired' ? 'http' : reason.message, reason.detail)
                : failure('malformed');
        }

        return serial(async () => {
            const current = records.get(row.id);
            if (pending.get(row.id) !== controller) {
                return { error: failure('cancelled'), ...(current && { server: view(current) }) };
            }
            pending.delete(row.id);
            if (error) await closeSession(row);
            if (error && row.omitOrigin) {
                try { await rule(row, false); } catch { error = failure('origin-rule'); }
            }
            if (error) {
                const failed = { ...current, status: 'error', error };
                await put(failed);
                return { server: view(failed), error };
            }
            const { session, ...catalogue } = discovery;
            const previous = new Map(current.tools.map(tool => [tool.name, tool]));
            for (const tool of catalogue.tools) {
                const old = previous.get(tool.name);
                tool.enabled = Boolean(old?.enabled && mcpTools.same(old, tool) && !mcpSchema.unsupported(tool.inputSchema));
            }
            const connected = { ...current, ...catalogue, status: 'connected', error: null, toolsUpdatedAt: Date.now() };
            await put(connected);
            sessions.set(row.id, session);
            return { server: view(connected) };
        });
    }

    async function conversation(request) {
        const { sessionId, id, active: on } = request;
        const preview = request.action === 'mcpSessionList' && sessionId === null;
        if (!preview && (typeof sessionId !== 'string' || !sessionId)) throw new Error('not-found');
        if (request.action === 'mcpSessionSet') {
            if (!records.has(id)) throw new Error('not-found');
            if (typeof on !== 'boolean') throw new Error('invalid-permission');
            const next = new Map(switches);
            const off = new Set(next.get(sessionId));
            if (on) off.delete(id);
            else { off.add(id); abortCalls(id, sessionId); }
            next.delete(sessionId);
            next.set(sessionId, [...off]);
            if (next.size > 500) next.delete(next.keys().next().value);
            await transaction('readwrite', store => store.put([...next], 'switches'), 'conversations');
            switches = next;
        }
        const servers = [];
        for (const row of records.values()) {
            if (row.status !== 'connected') continue;
            const enabled = mcpTools.views(row).filter(tool => tool.enabled);
            if (enabled.length) servers.push({ id: row.id, name: row.name, active: preview || active(row.id, sessionId),
                tools: enabled.length, bytes: enabled.reduce((sum, tool) => sum + tool.bytes, 0) });
        }
        return { servers };
    }

    async function dispatch(request) {
        await load();
        const { action, server } = request;
        if (action === 'mcpSessionList' || action === 'mcpSessionSet') return conversation(request);
        if (action === 'mcpList') return { servers: Array.from(records.values(), view) };
        const id = action === 'mcpSave' ? server?.id : request.id;
        const row = records.get(id);
        if (!row && (action !== 'mcpSave' || id !== undefined)) return { error: failure('not-found') };
        try {
            if (action === 'mcpSetPermission' || action === 'mcpSetTool') {
                const saved = { ...row };
                if (action === 'mcpSetPermission') {
                    if (!['ask', 'readonly'].includes(request.permission)) throw new Error('invalid-permission');
                    saved.permission = request.permission;
                } else {
                    if (typeof request.enabled !== 'boolean') throw new Error('invalid-permission');
                    const found = row.tools.find(tool => tool.name === request.name);
                    if (!found) throw new Error('not-found');
                    if (request.enabled && mcpSchema.unsupported(found.inputSchema)) throw new Error('unsupported-tool');
                    saved.tools = row.tools.map(tool => tool === found ? { ...tool, enabled: request.enabled } : tool);
                }
                abortCalls(id);
                await put(saved);
                return { server: view(saved) };
            }
            if (action === 'mcpSave') {
                const saved = settings(server, row);
                if (row && (saved.revision !== row.revision || saved.omitOrigin !== row.omitOrigin)) await stop(row);
                if (row && saved.name !== row.name) abortCalls(id);
                await put(saved);
                return { server: view(saved) };
            }
            if (action === 'mcpRemove' || action === 'mcpDisconnect') {
                await stop(row);
                if (action === 'mcpRemove') {
                    await transaction('readwrite', store => store.delete(id));
                    records.delete(id);
                    return { removed: true };
                }
                const saved = { ...row, permission: 'ask', status: 'disconnected', error: null, token: '' };
                await put(saved);
                return { server: view(saved) };
            }
            if (pending.has(id)) throw new Error('busy');
            if (action === 'mcpRefresh' && row.status === 'disconnected') throw new Error('cancelled');
            abortCalls(id);
            const connecting = { ...row, status: 'connecting', error: null };
            try {
                if (row.auth === 'bearer' && !row.token) throw new Error('token-required');
                // A background rule applies to every connection to the same URL.
                for (const other of records.values()) {
                    if (other.url !== row.url || other.omitOrigin === row.omitOrigin) continue;
                    if (['connected', 'connecting'].includes(other.status)) throw new Error('origin-conflict');
                    if (other.omitOrigin && other.error?.code === 'origin-rule') await rule(other, false);
                }
                if (row.omitOrigin) await rule(row, true);
                await put(connecting);
            } catch (reason) {
                if (row.omitOrigin && reason.message === 'storage') await rule(row, false);
                const error = failure(reason.message);
                const failed = { ...row, status: 'error', error };
                await put(failed);
                return { server: view(failed), error };
            }
            const controller = new AbortController();
            pending.set(id, controller);
            return { work: run(connecting, controller) };
        } catch (reason) {
            return { error: failure(reason.message), ...(row && { server: view(records.get(id)) }) };
        }
    }

    async function handle(request, sender) {
        try {
            const sidebar = ['mcpSessionList', 'mcpSessionSet'].includes(request.action);
            const allowed = sidebar ? await sidebarFrameRegistry.isConfirmedSender(sender)
                : isOptionsPageSender(sender) && sender.url.split(/[?#]/)[0] === chrome.runtime.getURL('options.html');
            if (sender?.id !== chrome.runtime.id || !allowed) return { error: failure('forbidden') };
            const response = await serial(() => dispatch(request));
            return response.work ? await response.work : response;
        } catch (error) { return { error: failure(error.message) }; }
    }

    handle.callError = reason => {
        if (reason?.message === 'origin-rule') return messages['origin-rule'];
        if (!(reason instanceof mcpClient.ProtocolError)) return null;
        if (reason.message === 'expired') return 'The MCP session expired. Nothing was run. Start a new call to try again.';
        if (Object.hasOwn(messages, reason.message)) return failure(reason.message, reason.detail).message;
        return null;
    };

    handle.available = sessionId => serial(async () => {
        await load();
        return Array.from(records.values()).filter(row => row.status === 'connected' && active(row.id, sessionId));
    });

    handle.begin = job => serial(async () => {
        await load();
        running.add(job);
    });
    handle.end = job => running.delete(job);
    handle.current = job => active(job.id, job.sessionId) ? records.get(job.id) : null;
    handle.execute = async (job, call) => {
        const row = handle.current(job);
        if (!row || !call.check()) throw new Error('stale');
        if (row.omitOrigin) await rule(row, true);
        if (!call.check()) throw new Error('stale');
        return mcpClient.call(row, sessions.get(row.id), fetch, job.signal,
            { name: 'localAI', version: chrome.runtime.getManifest().version }, session => {
                if (session) sessions.set(row.id, session);
                else sessions.delete(row.id);
            }, call);
    };
    return handle;
})();
