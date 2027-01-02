const mcpMessage = (() => {
    const messages = {
        'invalid-scopes': 'Enter permissions as space-separated names without quotes or backslashes.',
        'oauth-discovery': 'The sign-in settings could not be verified. Check the server URL and PKCE support.',
        'registration-unsupported': 'This provider does not support dynamic registration. Choose another authentication method.',
        'registration-failed': 'The provider could not register this extension. Check whether it accepts browser extensions.',
        'sign-in-cancelled': 'Sign-in was cancelled. Choose Connect to try again.',
        'sign-in-failed': 'Sign-in could not be verified. Check the server settings and connect again.',
        'sign-in-expired': 'Sign-in has expired. Choose Connect to sign in again.',
        'insufficient-scope': 'Access was refused. Check the requested permissions and reconnect.',
        'unsupported-tool': 'This tool uses an unsupported schema. Choose another tool.',
        'invalid-permission': 'This permission is invalid. Choose a listed permission.',
        'invalid-name': 'The server name is missing. Enter a name.',
        'invalid-url': 'The server URL is invalid. Use HTTPS or loopback HTTP without credentials or a fragment. Bearer authentication and OAuth require HTTPS.',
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
        if (code === 'insufficient-scope' && detail) return { code,
            message: `The server requires these permissions “${detail}”. Update the requested permissions and reconnect.` };
        if (code === 'busy') return { code: 'cancelled',
            message: 'A connection or refresh is already running. Wait for it to finish or disconnect.' };
        if (code === 'http') return { code, message: `The request failed (HTTP ${detail}). Check the endpoint and try again.` };
        if (code === 'server' && detail) return { code,
            message: `The server reported an MCP error “${detail}”. Check the server configuration and try again.` };
        if (!Object.hasOwn(messages, code)) code = 'storage';
        return { code, message: messages[code] };
    }

    const sessions = new Map(), pending = new Map();
    const refreshing = new Map(), signingIn = new Map();
    const running = new Set();
    let database, records, choices;

    function abortCalls(id, sessionId) {
        for (const job of running) {
            if (job.id === id && (!sessionId || job.sessionId === sessionId)) job.controller.abort();
        }
    }

    function isActive(row, sessionId) {
        if (!row) return false;
        const choice = sessionId == null ? null : choices?.get(sessionId);
        if (choice?.on?.has(row.id)) return true;
        if (choice?.off?.has(row.id)) return false;
        return row.default !== false;
    }

    function active(id, sessionId) {
        return isActive(records.get(id), sessionId);
    }

    async function announceChange() {
        try {
            await chrome.storage.session.set({ mcpServersChanged: crypto.randomUUID() });
        } catch (error) {
            console.debug('>>> Local AI - MCP server change could not be announced.', error);
        }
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
        const storedChoices = await transaction('readonly', store => store.get('choices'), 'conversations');
        const legacySwitches = Array.isArray(storedChoices) ? null
            : await transaction('readonly', store => store.get('switches'), 'conversations');
        choices = new Map();
        if (Array.isArray(storedChoices)) {
            for (const entry of storedChoices) {
                if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
                choices.set(entry[0], { on: new Set(Array.isArray(entry[1]?.on) ? entry[1].on : []),
                    off: new Set(Array.isArray(entry[1]?.off) ? entry[1].off : []) });
            }
        } else if (Array.isArray(legacySwitches)) {
            for (const entry of legacySwitches) {
                if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
                choices.set(entry[0], { on: new Set(), off: new Set(Array.isArray(entry[1]) ? entry[1] : []) });
            }
        }
        const recovered = new Map();
        for (const row of rows.sort((a, b) => a.order - b.order)) {
            if (row.status === 'connecting') {
                row.status = 'error';
                row.error = failure('cancelled');
                if (row.omitOrigin) {
                    try { await rule(row, false); } catch { row.error = failure('origin-rule'); }
                }
                await transaction('readwrite', store => store.put(row));
                await announceChange();
            }
            row.permission ??= 'ask';
            row.default ??= true;
            recovered.set(row.id, row);
        }
        records = recovered;
    }

    async function put(row) {
        await transaction('readwrite', store => store.put(row));
        records.set(row.id, row);
        await announceChange();
    }

    function view(row) {
        const { id, name, url, auth, omitOrigin, status, protocolVersion, serverInfo, toolsUpdatedAt, error } = row;
        return { id, name, url, auth, omitOrigin, status, protocolVersion, serverInfo, toolsUpdatedAt, error,
            requestedScopes: row.requestedScopes || '', signedIn: Boolean(row.oauth), grantedScopes: row.oauth?.scopes ?? null,
            permission: row.permission, default: row.default !== false,
            hasToken: row.auth === 'bearer' && Boolean(row.token), tools: mcpTools.views(row) };
    }

    function settings(input, old) {
        if (typeof input?.name !== 'string' || !input.name.trim()) throw new Error('invalid-name');
        const { auth, omitOrigin = false } = input;
        if (!['none', 'bearer', 'oauth'].includes(auth)) throw new Error('invalid-token');
        let url;
        try { url = new URL(input.url); } catch { throw new Error('invalid-url'); }
        const local = ['localhost', '[::1]'].includes(url.hostname) || /^127(\.\d+){3}$/.test(url.hostname);
        if (url.username || url.password || url.href.includes('#') ||
            !(url.protocol === 'https:' || (url.protocol === 'http:' && local && auth === 'none'))) throw new Error('invalid-url');
        const changed = old?.auth !== auth || old?.url !== url.href;
        let requestedScopes = '';
        if (auth === 'oauth') {
            const scopes = input.scopes ?? (changed ? '' : old.requestedScopes);
            if (!mcpOAuth.validScopes(scopes)) throw new Error('invalid-scopes');
            requestedScopes = scopes.trim().replace(/ +/g, ' ');
        }
        const signOut = !changed && requestedScopes !== (old.requestedScopes || '');
        let token = '';
        if (auth === 'bearer') {
            token = input.token ?? '';
            if (typeof token !== 'string' || /[^!-~]/.test(token)) throw new Error('invalid-token');
            if (!token && !changed) token = old.token;
        }
        const reset = changed || token !== old?.token;
        const row = old || { id: crypto.randomUUID(), order: (Array.from(records.values()).at(-1)?.order || 0) + 1,
            revision: 0, ruleId: Math.max(0, ...Array.from(records.values(), item => item.ruleId)) + 1, default: true };
        return {
            ...row, default: row.default !== false, name: input.name.trim(), auth, token, url: url.href, omitOrigin: omitOrigin === true,
            requestedScopes,
            ...(reset && { registration: null, oauth: null }),
            ...(signOut && { permission: 'ask', oauth: null, revision: row.revision + 1 }),
            ...(reset && { permission: 'ask', tools: [], serverInfo: null, protocolVersion: null, toolsUpdatedAt: null, revision: row.revision + 1 }),
            ...((reset || signOut || old?.omitOrigin !== (omitOrigin === true)) && { status: 'disconnected', error: null })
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
        if (row.omitOrigin && row.auth !== 'oauth') await closing;
    }

    async function stop(row, keepAuth = false) {
        abortCalls(row.id);
        pending.get(row.id)?.abort();
        pending.delete(row.id);
        if (!keepAuth) {
            signingIn.get(row.id)?.abort();
            signingIn.delete(row.id);
            refreshing.delete(row.id);
        }
        await closeSession(row);
        if (row.omitOrigin) {
            try { await rule(row, false); }
            catch {
                const failed = { ...row, token: '', oauth: keepAuth ? row.oauth : null, status: 'error', error: failure('origin-rule') };
                await put(failed);
                if (!keepAuth && row.oauth) mcpOAuth.revoke(row.oauth);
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

    const cancelled = () => new mcpClient.ProtocolError('cancelled');

    async function expire(row, invalidClient = false) {
        return serial(async () => {
            const current = records.get(row.id);
            if (!current || current.oauth !== row.oauth || current.revision !== row.revision) return;
            sessions.delete(row.id);
            let code = 'sign-in-expired';
            if (current.status === 'connected' && current.omitOrigin) {
                try { await rule(current, false); } catch { code = 'origin-rule'; }
            }
            await put({ ...current, oauth: null, permission: 'ask', ...(invalidClient && { registration: null }),
                ...(current.status === 'connected' && { status: 'error', error: failure(code) }) });
            if (code === 'origin-rule') throw new mcpClient.ProtocolError(code);
        });
    }

    async function updateTokens(row, valid, signal) {
        const interactive = Boolean(signal);
        const { id } = row;
        const remember = registration => serial(async () => {
            if (!valid()) throw cancelled();
            await put({ ...records.get(id), registration });
        });
        let oauth;
        try {
            oauth = interactive ? await mcpOAuth.signIn(row, signal, remember) : await mcpOAuth.refresh(row.oauth);
            return await serial(async () => {
                if (!valid()) throw cancelled();
                const saved = { ...records.get(id), oauth };
                if (interactive) {
                    sessions.delete(id);
                    saved.revision++;
                    saved.permission = 'ask';
                }
                await put(saved);
                return saved;
            });
        } catch (error) {
            if (oauth) mcpOAuth.revoke(oauth);
            if (!valid()) throw cancelled();
            if (error.message === 'invalid-client' || error.message === 'sign-in-expired') {
                await expire(row, error.message === 'invalid-client');
                throw new mcpClient.ProtocolError('sign-in-expired');
            }
            throw error;
        }
    }

    function rotate(row) {
        const current = records.get(row.id);
        if (!current || current.revision !== row.revision) throw cancelled();
        if (current.oauth !== row.oauth) {
            if (!current.oauth) throw new mcpClient.ProtocolError('sign-in-expired');
            return current;
        }
        if (!refreshing.has(row.id)) {
            const valid = () => refreshing.get(row.id) === work && records.get(row.id)?.oauth === row.oauth;
            const work = Promise.resolve().then(() => updateTokens(row, valid)).finally(() => {
                if (refreshing.get(row.id) === work) refreshing.delete(row.id);
            });
            refreshing.set(row.id, work);
        }
        return refreshing.get(row.id);
    }

    async function signIn(row) {
        const controller = new AbortController();
        signingIn.set(row.id, controller);
        try {
            return await updateTokens(row, () => !controller.signal.aborted, controller.signal);
        } finally {
            if (signingIn.get(row.id) === controller) signingIn.delete(row.id);
        }
    }

    async function waitForRotation(row, signal) {
        if (signal.aborted) throw cancelled();
        let abort;
        const stopped = new Promise((_, reject) => {
            abort = () => reject(cancelled());
            signal.addEventListener('abort', abort, { once: true });
        });
        try { return await Promise.race([rotate(row), stopped]); }
        finally { signal.removeEventListener('abort', abort); }
    }

    async function exchange(row, controllerSignal, connect, call) {
        let signal = controllerSignal;
        const info = { name: 'localAI', version: chrome.runtime.getManifest().version };
        const setSession = session => {
            if (signal.aborted) return;
            if (session) sessions.set(row.id, session);
            else sessions.delete(row.id);
        };
        const send = () => (call ? mcpClient.call : mcpClient.discover)(row, sessions.get(row.id), fetch, signal, info, setSession, call);
        if (row.auth !== 'oauth') return send();
        const due = row.oauth?.expires != null && row.oauth.expires <= Date.now() + (row.oauth.refresh ? 30000 : 0);
        const interactive = connect && (!row.oauth || (due && !row.oauth.refresh));
        if (interactive) row = await signIn(row);
        signal = AbortSignal.any([controllerSignal, AbortSignal.timeout(60000)]);
        const rotated = !interactive && (due || !row.oauth || refreshing.has(row.id));
        try {
            if (rotated) row = await waitForRotation(row, signal);
            try { return await send(); }
            catch (error) {
                if (error.message !== 'auth-required' || signal.aborted) throw error;
            }
            if (!rotated) {
                row = await waitForRotation(row, signal);
                try { return await send(); }
                catch (error) {
                    if (error.message !== 'auth-required' || signal.aborted) throw error;
                }
            }
            await expire(row);
            throw new mcpClient.ProtocolError('sign-in-expired');
        } catch (error) {
            if (signal.aborted && !controllerSignal.aborted) throw new mcpClient.ProtocolError('timeout');
            throw error;
        }
    }

    async function run(row, controller, connect) {
        let discovery, error;
        try {
            discovery = await exchange(row, controller.signal, connect);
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
            if (error) await closeSession(current);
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

    function unavailableReason(row, enabledCount) {
        if (row.status === 'connecting') return 'Connecting';
        if (row.status === 'disconnected') return 'Disconnected';
        if (row.status === 'error') return row.error?.code === 'sign-in-expired' ? 'Sign-in expired' : 'Connection failed';
        if (row.status === 'connected') return enabledCount ? null : 'No tools ticked';
        return 'Connection failed';
    }

    async function conversation(request) {
        const { sessionId, id, active: on } = request;
        const preview = request.action === 'mcpSessionList' && sessionId === null;
        if (!preview && (typeof sessionId !== 'string' || !sessionId)) throw new Error('not-found');
        if (request.action === 'mcpSessionSet') {
            if (!records.has(id)) throw new Error('not-found');
            if (typeof on !== 'boolean') throw new Error('invalid-permission');
            const next = new Map(choices);
            const existing = next.get(sessionId);
            const choice = { on: new Set(existing?.on), off: new Set(existing?.off) };
            if (on) { choice.on.add(id); choice.off.delete(id); }
            else { choice.on.delete(id); choice.off.add(id); abortCalls(id, sessionId); }
            next.delete(sessionId);
            next.set(sessionId, choice);
            if (next.size > 500) next.delete(next.keys().next().value);
            const stored = [...next].map(([key, value]) => [key, { on: [...value.on], off: [...value.off] }]);
            await transaction('readwrite', store => store.put(stored, 'choices'), 'conversations');
            choices = next;
        }
        const servers = [];
        for (const row of records.values()) {
            const enabled = mcpTools.views(row).filter(tool => tool.enabled);
            const reason = unavailableReason(row, enabled.length);
            const entry = { id: row.id, name: row.name, active: isActive(row, preview ? null : sessionId),
                tools: enabled.length, bytes: enabled.reduce((sum, tool) => sum + tool.bytes, 0) };
            if (reason) entry.reason = reason;
            servers.push(entry);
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
            if (action === 'mcpSetDefault') {
                if (typeof request.enabled !== 'boolean') throw new Error('invalid-permission');
                const saved = { ...row, default: request.enabled === true };
                await put(saved);
                if (!saved.default) {
                    for (const job of running) {
                        if (job.id === id && !active(id, job.sessionId)) job.controller.abort();
                    }
                }
                return { server: view(saved) };
            }
            if (action === 'mcpSave') {
                const saved = settings(server, row);
                if (row && (saved.revision !== row.revision || saved.omitOrigin !== row.omitOrigin)) {
                    await stop(row, saved.revision === row.revision);
                }
                if (row && saved.name !== row.name) abortCalls(id);
                await put(saved);
                if (row?.oauth && !saved.oauth) mcpOAuth.revoke(row.oauth);
                return { server: view(saved) };
            }
            if (action === 'mcpRemove' || action === 'mcpDisconnect') {
                await stop(row);
                if (action === 'mcpRemove') {
                    await transaction('readwrite', store => store.delete(id));
                    records.delete(id);
                    await announceChange();
                    if (row.oauth) mcpOAuth.revoke(row.oauth);
                    return { removed: true };
                }
                const saved = { ...row, permission: 'ask', status: 'disconnected', error: null, token: '', oauth: null };
                await put(saved);
                if (row.oauth) mcpOAuth.revoke(row.oauth);
                return { server: view(saved) };
            }
            if (pending.has(id) || signingIn.has(id)) throw new Error('busy');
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
            return { work: () => run(connecting, controller, action === 'mcpConnect') };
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
            return response.work ? await response.work() : response;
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
        return exchange(row, job.signal, false, call);
    };
    return handle;
})();
