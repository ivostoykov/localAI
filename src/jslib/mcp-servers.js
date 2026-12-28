const mcpMessage = (() => {
    const messages = {
        'invalid-name': 'Enter a server name.',
        'invalid-url': 'Enter an HTTPS URL or a loopback HTTP URL without credentials or a fragment. Bearer authentication requires HTTPS.',
        'invalid-token': 'Use a bearer token containing printable ASCII characters without spaces.',
        'token-required': 'Save a bearer token before connecting.',
        'auth-required': 'Check the authentication method and bearer token.',
        'origin-rejected': 'Check whether the server accepts requests from this extension.',
        forbidden: 'Check the permissions for this server.',
        unreachable: 'Check the server address and network connection.',
        timeout: 'The server took too long to reply. Try again.',
        redirect: 'Enter the final server URL directly.',
        'too-large': 'Reduce the size of the server catalogue and try again.',
        malformed: 'Check that the server returns valid MCP responses.',
        'unsupported-version': 'Use a server that supports a compatible Streamable HTTP version.',
        http: 'Check the HTTP endpoint and try again.',
        server: 'Check the server configuration and try again.',
        cancelled: 'The request was cancelled. Connect again when ready.',
        'not-found': 'Select a saved server.',
        'origin-rule': 'Check host access and the Origin setting for this endpoint.',
        storage: 'Check local browser storage and try again.'
    };
    function failure(code) {
        if (!Object.hasOwn(messages, code)) code = 'storage';
        return { code, message: messages[code] };
    }

    const sessions = new Map(), pending = new Map();
    let database, records;
    async function transaction(mode, action) {
        return new Promise((resolve, reject) => {
            const tx = database.transaction('servers', mode);
            tx.onabort = () => reject(new Error('storage'));
            const request = action(tx.objectStore('servers'));
            tx.oncomplete = () => resolve(request.result);
        });
    }

    async function load() {
        if (records) return;
        database = await new Promise((resolve, reject) => {
            const open = indexedDB.open('LocalAIMcp', 1);
            open.onupgradeneeded = () => open.result.createObjectStore('servers', { keyPath: 'id' });
            open.onerror = () => reject(new Error('storage'));
            open.onsuccess = () => resolve(open.result);
        });
        const rows = await transaction('readonly', store => store.getAll());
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
            hasToken: Boolean(row.token), tools: row.tools.map(({ name, title, description }) => ({ name, title, description })) };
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
            ...(reset && { tools: [], serverInfo: null, protocolVersion: null, toolsUpdatedAt: null, revision: row.revision + 1 }),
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

    async function stop(row) {
        pending.get(row.id)?.abort();
        pending.delete(row.id);
        void mcpClient.close(row, sessions.get(row.id), fetch);
        sessions.delete(row.id);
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
                { name: 'localAI', version: chrome.runtime.getManifest().version });
            if (row.token) {
                const echoed = value => value.includes(row.token);
                if (Object.values(discovery.serverInfo).some(echoed) ||
                    discovery.tools.some(tool => [tool.name, tool.title, tool.description].some(echoed))) {
                    throw new Error('malformed');
                }
            }
        } catch (reason) { error = failure(reason.message === 'expired' ? 'http' : reason.message); }

        return serial(async () => {
            const current = records.get(row.id);
            if (pending.get(row.id) !== controller) {
                return { error: failure('cancelled'), ...(current && { server: view(current) }) };
            }
            pending.delete(row.id);
            if (error && row.omitOrigin) {
                try { await rule(row, false); } catch { error = failure('origin-rule'); }
            }
            if (error) {
                sessions.delete(row.id);
                const failed = { ...current, status: 'error', error };
                await put(failed);
                return { server: view(failed), error };
            }
            const { session, ...catalogue } = discovery;
            const connected = { ...current, ...catalogue, status: 'connected', error: null, toolsUpdatedAt: Date.now() };
            await put(connected);
            sessions.set(row.id, session);
            return { server: view(connected) };
        });
    }

    async function dispatch(request) {
        await load();
        const { action, server } = request;
        if (action === 'mcpList') return { servers: Array.from(records.values(), view) };
        const id = action === 'mcpSave' ? server?.id : request.id;
        const row = records.get(id);
        if (!row && (action !== 'mcpSave' || id !== undefined)) return { error: failure('not-found') };
        try {
            if (action === 'mcpSave') {
                const saved = settings(server, row);
                if (row && (saved.revision !== row.revision || saved.omitOrigin !== row.omitOrigin)) await stop(row);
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
                const saved = { ...row, status: 'disconnected', error: null, token: '' };
                await put(saved);
                return { server: view(saved) };
            }
            if (pending.has(id) || (action === 'mcpRefresh' && row.status === 'disconnected')) throw new Error('cancelled');
            const connecting = { ...row, status: 'connecting', error: null };
            try {
                if (row.auth === 'bearer' && !row.token) throw new Error('token-required');
                // A background rule applies to every connection to the same URL.
                for (const other of records.values()) {
                    if (other.url !== row.url || other.omitOrigin === row.omitOrigin) continue;
                    if (['connected', 'connecting'].includes(other.status)) throw new Error('origin-rule');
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

    return async (request, sender) => {
        try {
            if (sender?.id !== chrome.runtime.id || !isOptionsPageSender(sender)
                || sender.url.split(/[?#]/)[0] !== chrome.runtime.getURL('options.html')) return { error: failure('forbidden') };
            const response = await serial(() => dispatch(request));
            return response.work ? await response.work : response;
        } catch { return { error: failure('storage') }; }
    };
})();
