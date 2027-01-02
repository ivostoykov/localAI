function attachOptionsMcp() {
    const section = document.getElementById('mcpServers');
    if (!section) { return; }
    const field = id => document.getElementById(id);
    const form = field('optionsMcpForm');
    form.addEventListener('submit', event => event.preventDefault());
    const list = field('mcpServerList');
    const empty = field('mcpEmpty');
    const status = field('mcpStatus');
    const saveStatus = field('mcpSaveStatus');
    const totalSummary = field('mcpTotalSummary');
    const template = field('mcpServerRow');
    const nameInput = field('mcpName');
    const urlInput = field('mcpUrl');
    const authSelect = field('mcpAuth');
    const tokenInput = field('mcpToken');
    const tokenRow = field('mcpTokenRow');
    const tokenSaved = field('mcpTokenSaved');
    const scopesInput = field('mcpScopes');
    const scopesRow = field('mcpScopesRow');
    const omitOrigin = field('mcpOmitOrigin');
    const saveButton = field('mcpSave');
    const cancelEditButton = field('mcpCancelEdit');
    const formTitle = field('mcpFormTitle');
    const formControls = [nameInput, urlInput, authSelect, tokenInput, scopesInput, omitOrigin, cancelEditButton, saveButton];
    let servers = [];
    let editingId = null;
    let saving = false;
    let operationSeq = 0;
    let stateVersion = 0;
    let listRequestSeq = 0;
    let reloadQueued = false;
    let pollTimer = null;
    const pending = new Map();
    const current = new Map();
    const rowElements = new Map();
    const focusState = new Map();
    const toolElements = new Map();
    const pendingMutations = new Map();
    const mutationQueues = new Map();

    const labels = {
        connect: 'Connect',
        refresh: 'Refresh tools',
        disconnect: 'Disconnect',
        edit: 'Edit',
        remove: 'Remove'
    };
    const actionsByStatus = {
        disconnected: ['connect', 'edit', 'remove'],
        connecting: ['disconnect'],
        connected: ['refresh', 'disconnect', 'edit', 'remove'],
        error: ['connect', 'refresh', 'disconnect', 'edit', 'remove']
    };
    const statusLabels = {
        disconnected: 'Disconnected',
        connecting: 'Connecting…',
        connected: 'Connected',
        error: 'Error'
    };
    const pendingLabels = {
        mcpConnect: 'Connecting…',
        mcpRefresh: 'Refreshing…',
        mcpDisconnect: 'Disconnecting…',
        mcpRemove: 'Removing…'
    };

    function describeError(error) {
        if (!error) { return ''; }
        const message = error.message || '';
        const coded = error.code ? `${message} (${error.code})` : message;
        if (error.code !== 'origin-rejected') { return coded; }
        return `${coded} If you trust this server, edit it and tick "Connect without the Origin header".`;
    }

    function setStatus(message) {
        status.textContent = message;
    }

    function setSaveStatus(message) {
        saveStatus.textContent = message;
    }

    async function send(message) {
        try {
            const reply = await chrome.runtime.sendMessage(message);
            if (!reply || typeof reply !== 'object') {
                return { error: { code: 'unreachable', message: 'The extension background did not reply. Reload the Options page and try again.' } };
            }
            return reply;
        } catch (error) {
            return { error: { code: 'unreachable', message: 'The extension background could not be reached. Reload the Options page and try again.' } };
        }
    }

    function guard(fn, report = setStatus) {
        return () => {
            Promise.resolve().then(fn).catch(() => {
                report('The MCP action could not be completed. Reload the Options page and try again.');
            });
        };
    }

    function cloneServer(server) {
        return {
            ...server,
            tools: Array.isArray(server.tools) ? server.tools.map(tool => ({ ...tool })) : []
        };
    }

    function hasPendingWork() {
        return saving || pending.size > 0 || pendingMutations.size > 0;
    }

    function markStateChanged() {
        stateVersion++;
    }

    function scheduleConnectingPoll() {
        const waiting = servers.some(server => server.status === 'connecting' && !pending.has(server.id));
        if (!waiting) {
            if (pollTimer !== null) {
                clearTimeout(pollTimer);
                pollTimer = null;
            }
            return;
        }
        if (pollTimer !== null) { return; }
        pollTimer = setTimeout(() => {
            pollTimer = null;
            guard(load)();
        }, 2000);
    }

    function afterStateSettled() {
        if (hasPendingWork()) { return; }
        if (reloadQueued) {
            reloadQueued = false;
            guard(load)();
            return;
        }
        scheduleConnectingPoll();
    }

    function syncAuthFields() {
        tokenRow.hidden = authSelect.value !== 'bearer';
        scopesRow.hidden = authSelect.value !== 'oauth';
    }

    function syncTokenSaved() {
        const editing = editingId ? servers.find(server => server.id === editingId) : null;
        tokenSaved.hidden = !editing?.hasToken;
        tokenSaved.textContent = 'Token saved.';
        syncAuthFields();
    }

    function setFormDisabled(disabled) {
        for (const control of formControls) { control.disabled = disabled; }
    }

    function resetForm() {
        editingId = null;
        formTitle.textContent = 'Add server';
        nameInput.value = '';
        urlInput.value = '';
        authSelect.value = 'none';
        tokenInput.value = '';
        scopesInput.value = '';
        omitOrigin.checked = false;
        cancelEditButton.hidden = true;
        saveButton.textContent = 'Save server';
        setSaveStatus('');
        syncTokenSaved();
    }

    function editServer(server) {
        if (saving) { return; }
        editingId = server.id;
        formTitle.textContent = 'Edit server';
        nameInput.value = server.name;
        urlInput.value = server.url;
        authSelect.value = ['none', 'bearer', 'oauth'].includes(server.auth) ? server.auth : 'none';
        tokenInput.value = '';
        scopesInput.value = server.requestedScopes || '';
        omitOrigin.checked = !!server.omitOrigin;
        cancelEditButton.hidden = false;
        saveButton.textContent = 'Save changes';
        setSaveStatus('');
        syncTokenSaved();
        nameInput.focus();
    }

    function applyServer(server) {
        const index = servers.findIndex(item => item.id === server.id);
        if (index < 0) { servers.push(server); }
        else { servers[index] = server; }
        if (editingId === server.id) { syncTokenSaved(); }
    }

    function beginOperation(id, action) {
        const token = ++operationSeq;
        current.set(id, token);
        pending.set(id, action);
        markStateChanged();
        render();
        return token;
    }

    function isCurrent(id, token) {
        return current.get(id) === token;
    }

    function finishOperation(id, token) {
        if (!isCurrent(id, token)) { return false; }
        current.delete(id);
        pending.delete(id);
        markStateChanged();
        return true;
    }

    function formatKb(bytes) {
        return `${((Number(bytes) || 0) / 1024).toFixed(1)} kB`;
    }

    function formatTokens(bytes) {
        const tokens = Math.ceil((Number(bytes) || 0) / 4);
        return `about ${tokens} ${tokens === 1 ? 'token' : 'tokens'}`;
    }

    function serverStats(server) {
        const tools = Array.isArray(server.tools) ? server.tools : [];
        const enabled = tools.filter(tool => tool.enabled === true && !tool.unsupported);
        const bytes = enabled.reduce((sum, tool) => sum + (Number(tool.bytes) || 0), 0);
        return { count: enabled.length, total: tools.length, bytes };
    }

    function updateServerSummary(serverId) {
        const server = servers.find(item => item.id === serverId);
        const row = rowElements.get(serverId);
        if (!server || !row) { return; }
        const stats = serverStats(server);
        row.querySelector('.mcp-server-summary').textContent =
            `${stats.count} of ${stats.total} tools ticked · ${formatKb(stats.bytes)} · ${formatTokens(stats.bytes)}`;
    }

    function updateTotalSummary() {
        const connected = servers.filter(server => server.status === 'connected' && server.default !== false);
        const bytes = connected.reduce((sum, server) => sum + serverStats(server).bytes, 0);
        const count = connected.reduce((sum, server) => sum + serverStats(server).count, 0);
        totalSummary.textContent = `Total: ${count} tools ticked · ${formatKb(bytes)} · ${formatTokens(bytes)}`;
    }

    function actionButton(label, disabled, handler) {
        const item = document.createElement('button');
        item.type = 'button';
        item.textContent = label;
        item.setAttribute('form', 'optionsMcpForm');
        item.disabled = disabled;
        item.addEventListener('click', handler);
        return item;
    }

    function createToolItem(server, tool, map) {
        const item = document.createElement('li');
        item.className = 'mcp-tool';
        const label = document.createElement('label');
        label.className = 'mcp-tool-label';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'mcp-tool-enabled';
        checkbox.setAttribute('form', 'optionsMcpForm');
        const content = document.createElement('span');
        content.className = 'mcp-tool-content';
        const nameEl = document.createElement('strong');
        nameEl.className = 'mcp-tool-name';
        const notes = document.createElement('span');
        notes.className = 'mcp-tool-notes';
        const alwaysEl = document.createElement('span');
        alwaysEl.className = 'mcp-tool-always';
        alwaysEl.textContent = 'Always asks';
        const sizeEl = document.createElement('span');
        sizeEl.className = 'mcp-tool-size';
        const reasonEl = document.createElement('span');
        reasonEl.className = 'mcp-tool-reason';
        const descriptionEl = document.createElement('p');
        descriptionEl.className = 'mcp-tool-description';
        notes.append(alwaysEl, sizeEl, reasonEl);
        content.append(nameEl, notes, descriptionEl);
        label.append(checkbox, content);
        item.append(label);
        const refs = { item, checkbox, nameEl, alwaysEl, sizeEl, reasonEl, descriptionEl };
        map.set(tool.name, refs);
        checkbox.addEventListener('change', () => {
            const currentServer = servers.find(entry => entry.id === server.id);
            const currentTool = currentServer?.tools?.find(entry => entry.name === tool.name);
            if (!currentTool || currentTool.unsupported) {
                checkbox.checked = false;
                return;
            }
            const previous = currentTool.enabled === true;
            currentTool.enabled = checkbox.checked;
            updateServerSummary(server.id);
            updateTotalSummary();
            enqueueMutation(server.id, {
                kind: 'tool',
                name: tool.name,
                enabled: checkbox.checked,
                previousEnabled: previous
            });
        });
        return refs;
    }

    function renderToolItem(refs, tool) {
        const unsupported = tool.unsupported ?? null;
        refs.checkbox.checked = tool.enabled === true && !unsupported;
        refs.checkbox.disabled = !!unsupported;
        refs.nameEl.textContent = tool.name ?? '';
        refs.nameEl.title = tool.title ?? '';
        refs.descriptionEl.textContent = tool.description ?? '';
        refs.alwaysEl.hidden = tool.alwaysAsks !== true;
        refs.sizeEl.textContent = formatKb(tool.bytes);
        refs.reasonEl.hidden = !unsupported;
        refs.reasonEl.textContent = unsupported ? `Unsupported: ${unsupported}` : '';
        refs.item.classList.toggle('mcp-tool-unsupported', !!unsupported);
    }

    function applyToolFilter(row, serverId) {
        const server = servers.find(entry => entry.id === serverId);
        const tools = Array.isArray(server?.tools) ? server.tools : [];
        const filterInput = row.querySelector('.mcp-tool-filter-input');
        const query = tools.length > 10 ? filterInput.value.trim().toLowerCase() : '';
        const map = toolElements.get(serverId);
        for (const tool of tools) {
            const refs = map?.get(tool.name);
            if (!refs) { continue; }
            const text = `${tool.name ?? ''} ${tool.title ?? ''} ${tool.description ?? ''}`.toLowerCase();
            refs.item.hidden = !!query && !text.includes(query);
        }
    }

    function renderTools(row, server) {
        const tools = Array.isArray(server.tools) ? server.tools : [];
        const filterLabel = row.querySelector('.mcp-tool-filter');
        const filterInput = row.querySelector('.mcp-tool-filter-input');
        filterLabel.hidden = tools.length <= 10;
        if (tools.length <= 10) { filterInput.value = ''; }
        filterInput.oninput = () => applyToolFilter(row, server.id);
        const toolsList = row.querySelector('.mcp-tool-list');
        let map = toolElements.get(server.id);
        if (!map) {
            map = new Map();
            toolElements.set(server.id, map);
        }
        if (tools.length === 0) {
            map.clear();
            const item = document.createElement('li');
            item.textContent = 'No tools discovered.';
            toolsList.replaceChildren(item);
            return;
        }
        const names = new Set(tools.map(tool => tool.name));
        for (const [name, refs] of map) {
            if (!names.has(name)) {
                refs.item.remove();
                map.delete(name);
            }
        }
        const items = tools.map(tool => {
            let refs = map.get(tool.name);
            if (!refs) { refs = createToolItem(server, tool, map); }
            renderToolItem(refs, tool);
            return refs.item;
        });
        const sameOrder = toolsList.children.length === items.length &&
            items.every((item, index) => toolsList.children[index] === item);
        if (!sameOrder) { toolsList.replaceChildren(...items); }
        applyToolFilter(row, server.id);
    }

    function applyPendingMutations(server, list) {
        for (const mutation of list) {
            if (mutation.kind === 'tool') {
                const tool = server.tools.find(entry => entry.name === mutation.name);
                if (tool) { tool.enabled = mutation.enabled; }
            } else if (mutation.kind === 'permission') {
                server.permission = mutation.permission;
            } else if (mutation.kind === 'default') {
                server.default = mutation.enabled;
            }
        }
        return server;
    }

    function hasLaterMutationFor(list, mutation) {
        return list.some(entry => entry !== mutation && entry.kind === mutation.kind &&
            (entry.kind !== 'tool' || entry.name === mutation.name));
    }

    function revertMutation(server, mutation) {
        if (mutation.kind === 'tool') {
            const tool = server.tools.find(entry => entry.name === mutation.name);
            if (tool) { tool.enabled = mutation.previousEnabled; }
        } else if (mutation.kind === 'permission') {
            server.permission = mutation.previousPermission;
        } else if (mutation.kind === 'default') {
            server.default = mutation.previousEnabled;
        }
    }

    async function runMutation(id, mutation) {
        if (!servers.some(server => server.id === id)) {
            const pendingList = pendingMutations.get(id);
            if (pendingList) {
                const pendingIndex = pendingList.indexOf(mutation);
                if (pendingIndex >= 0) { pendingList.splice(pendingIndex, 1); }
                if (pendingList.length === 0) { pendingMutations.delete(id); }
            }
            markStateChanged();
            afterStateSettled();
            return;
        }
        const payload = mutation.kind === 'tool'
            ? { action: 'mcpSetTool', id, name: mutation.name, enabled: mutation.enabled }
            : mutation.kind === 'default'
                ? { action: 'mcpSetDefault', id, enabled: mutation.enabled }
                : { action: 'mcpSetPermission', id, permission: mutation.permission };
        const reply = await send(payload);
        const list = pendingMutations.get(id) || [];
        const index = list.indexOf(mutation);
        if (index >= 0) { list.splice(index, 1); }
        if (list.length === 0) { pendingMutations.delete(id); }
        markStateChanged();
        const serverIndex = servers.findIndex(server => server.id === id);
        if (serverIndex < 0) {
            afterStateSettled();
            return;
        }
        if (reply.error) { setStatus(describeError(reply.error)); }
        if (reply.server) {
            servers[serverIndex] = applyPendingMutations(cloneServer(reply.server), list);
        } else if (reply.error && !hasLaterMutationFor(list, mutation)) {
            revertMutation(servers[serverIndex], mutation);
        } else if (!reply.error) {
            setStatus('The extension background did not return the updated server.');
        }
        render();
        afterStateSettled();
    }

    function enqueueMutation(id, mutation) {
        if (!servers.some(server => server.id === id)) { return; }
        const list = pendingMutations.get(id) || [];
        list.push(mutation);
        pendingMutations.set(id, list);
        markStateChanged();
        const previous = mutationQueues.get(id) || Promise.resolve();
        const next = previous.then(() => runMutation(id, mutation)).catch(() => {
            const pendingList = pendingMutations.get(id);
            if (pendingList) {
                const index = pendingList.indexOf(mutation);
                if (index >= 0) { pendingList.splice(index, 1); }
                if (pendingList.length === 0) { pendingMutations.delete(id); }
            }
            markStateChanged();
            setStatus('The MCP setting could not be updated. Reload the Options page and try again.');
            render();
            afterStateSettled();
        });
        mutationQueues.set(id, next);
    }

    function renderRow(row, server) {
        const active = document.activeElement;
        const hadRowFocus = row.contains(active);
        const activeLabel = hadRowFocus && active.matches?.('.mcp-server-actions button') ? active.textContent : null;
        const existingFocus = focusState.get(server.id);
        if (existingFocus && active && active !== document.body && !row.contains(active)) {
            focusState.delete(server.id);
        } else if (existingFocus && hadRowFocus && activeLabel && active !== existingFocus.lastElement) {
            existingFocus.label = activeLabel;
        }

        const pendingAction = pending.get(server.id) || '';
        const statusText = pendingLabels[pendingAction] || statusLabels[server.status] || server.status;
        row.querySelector('.mcp-server-name').textContent = server.name;
        row.querySelector('.mcp-server-status').textContent = statusText;
        row.querySelector('.mcp-server-url').textContent = server.url;

        const meta = [];
        if (server.auth === 'oauth') {
            meta.push('Sign in (OAuth)');
            meta.push(server.signedIn ? 'Signed in' : 'Not signed in');
            if (Array.isArray(server.grantedScopes)) {
                meta.push(`Permissions: ${server.grantedScopes.length ? server.grantedScopes.join(' ') : 'none'}`);
            }
        } else {
            meta.push(server.auth === 'bearer' ? 'Bearer token' : 'No authentication');
        }
        if (server.hasToken) { meta.push('Token saved'); }
        if (server.protocolVersion) { meta.push(`Protocol ${server.protocolVersion}`); }
        if (server.serverInfo) {
            meta.push(`Server: ${server.serverInfo.name ?? ''} ${server.serverInfo.version ?? ''}`.trim());
        }
        row.querySelector('.mcp-server-meta').textContent = meta.join(' · ');

        const hintElement = row.querySelector('.mcp-server-hint');
        const signInPending = server.auth === 'oauth' && !server.signedIn &&
            (pendingAction === 'mcpConnect' || server.status === 'connecting');
        const needsTools = server.status === 'connected' && serverStats(server).count === 0;
        const hintText = signInPending
            ? 'Finish signing in in the window that opened. Disconnect cancels the sign-in.'
            : needsTools ? 'Connected. Tick at least one tool to use this server.' : '';
        hintElement.hidden = !hintText;
        hintElement.textContent = hintText;

        const errorElement = row.querySelector('.mcp-server-error');
        if (server.error && !['mcpConnect', 'mcpRefresh'].includes(pendingAction)) {
            errorElement.hidden = false;
            errorElement.textContent = describeError(server.error);
        } else {
            errorElement.hidden = true;
            errorElement.textContent = '';
        }

        const defaultCheckbox = row.querySelector('.mcp-server-default-checkbox');
        defaultCheckbox.checked = server.default !== false;
        defaultCheckbox.onchange = () => {
            const currentServer = servers.find(entry => entry.id === server.id);
            if (!currentServer) {
                defaultCheckbox.checked = server.default !== false;
                return;
            }
            const enabled = defaultCheckbox.checked;
            const previous = currentServer.default !== false;
            if (enabled === previous) { return; }
            currentServer.default = enabled;
            updateTotalSummary();
            enqueueMutation(server.id, { kind: 'default', enabled, previousEnabled: previous });
        };

        const permissionSelect = row.querySelector('.mcp-permission-select');
        permissionSelect.value = server.permission === 'readonly' ? 'readonly' : 'ask';
        permissionSelect.onchange = () => {
            const currentServer = servers.find(entry => entry.id === server.id);
            if (!currentServer) { return; }
            const permission = permissionSelect.value === 'readonly' ? 'readonly' : 'ask';
            const previous = currentServer.permission === 'readonly' ? 'readonly' : 'ask';
            if (permission === previous) { return; }
            currentServer.permission = permission;
            enqueueMutation(server.id, { kind: 'permission', permission, previousPermission: previous });
        };

        const tools = Array.isArray(server.tools) ? server.tools : [];
        row.querySelector('.mcp-server-tools summary').textContent = `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}`;
        renderTools(row, server);
        updateServerSummary(server.id);

        const actions = row.querySelector('.mcp-server-actions');
        const effectiveStatus = server.status === 'connecting' ? 'connecting' : server.status;
        const allowed = pendingAction === 'mcpConnect' || pendingAction === 'mcpRefresh'
            ? ['disconnect']
            : (actionsByStatus[effectiveStatus] || []);
        const buttons = allowed.map(action => {
            const busy = !!pendingAction;
            const canDisconnect = action === 'disconnect' && (pendingAction === 'mcpConnect' || pendingAction === 'mcpRefresh');
            const disabled = (busy && !canDisconnect) || (action === 'edit' && saving);
            const label = action === 'connect' && server.auth === 'oauth' && !server.signedIn
                ? 'Sign in and connect'
                : labels[action];
            const item = actionButton(label, disabled, () => {
                if (action === 'edit') { editServer(server); return; }
                if (document.activeElement === item) { focusState.set(server.id, { label }); }
                if (action === 'remove') { void removeServer(server.id); return; }
                if (action === 'connect') { void startAction(server.id, 'mcpConnect'); return; }
                if (action === 'refresh') { void startAction(server.id, 'mcpRefresh'); return; }
                void startAction(server.id, 'mcpDisconnect');
            });
            return item;
        });
        actions.replaceChildren(...buttons);

        const ownedFocus = focusState.get(server.id);
        if (ownedFocus) {
            const target = buttons.find(item => !item.disabled && item.textContent === ownedFocus.label)
                ?? buttons.find(item => !item.disabled);
            if (target) {
                target.focus();
                ownedFocus.lastElement = target;
            }
        } else if (hadRowFocus) {
            if (activeLabel) {
                const target = buttons.find(item => !item.disabled && item.textContent === activeLabel)
                    ?? buttons.find(item => !item.disabled);
                target?.focus();
            } else if (active?.tagName === 'SUMMARY') {
                row.querySelector('summary')?.focus();
            }
        }
    }

    function render() {
        empty.hidden = servers.length > 0;
        const ids = new Set(servers.map(server => server.id));
        for (const [id, row] of rowElements) {
            if (!ids.has(id)) {
                row.remove();
                rowElements.delete(id);
                toolElements.delete(id);
            }
        }
        servers.forEach((server, index) => {
            let row = rowElements.get(server.id);
            if (!row) {
                row = template.content.firstElementChild.cloneNode(true);
                rowElements.set(server.id, row);
            }
            if (list.children[index] !== row) {
                list.insertBefore(row, list.children[index] || null);
            }
            renderRow(row, server);
        });
        updateTotalSummary();
        scheduleConnectingPoll();
    }

    async function load() {
        const requestId = ++listRequestSeq;
        const stateAtRequest = stateVersion;
        reloadQueued = false;
        const reply = await send({ action: 'mcpList' });
        if (requestId !== listRequestSeq) { return; }
        if (stateAtRequest !== stateVersion) {
            if (hasPendingWork()) { reloadQueued = true; }
            else { guard(load)(); }
            return;
        }
        if (reply.error) {
            setStatus(describeError(reply.error));
            scheduleConnectingPoll();
            return;
        }
        if (!Array.isArray(reply.servers)) {
            setStatus('The extension background returned an invalid server list. Reload the Options page.');
            scheduleConnectingPoll();
            return;
        }
        servers = reply.servers;
        if (editingId && !servers.some(server => server.id === editingId)) { resetForm(); }
        else { syncTokenSaved(); }
        render();
    }

    async function startAction(id, action) {
        if (!servers.some(server => server.id === id)) { return; }
        const active = pending.get(id);
        if (active) {
            const allowed = action === 'mcpDisconnect' && (active === 'mcpConnect' || active === 'mcpRefresh');
            if (!allowed) { return; }
        }
        setStatus('');
        const token = beginOperation(id, action);
        const reply = await send({ action, id });
        if (!isCurrent(id, token)) { return; }
        finishOperation(id, token);
        const index = servers.findIndex(server => server.id === id);
        if (index < 0) {
            focusState.delete(id);
            render();
            afterStateSettled();
            return;
        }
        if (reply.server) { servers[index] = reply.server; }
        if (reply.error) {
            setStatus(describeError(reply.error));
        } else if (action === 'mcpConnect') {
            setStatus(`${servers[index].name} connected.`);
        } else if (action === 'mcpRefresh') {
            setStatus(`${servers[index].name} tools refreshed.`);
        } else if (action === 'mcpDisconnect') {
            setStatus(`${servers[index].name} disconnected.`);
        }
        if (editingId === id) { syncTokenSaved(); }
        render();
        focusState.delete(id);
        afterStateSettled();
    }

    async function removeServer(id) {
        const target = servers.find(server => server.id === id);
        if (!target || pending.has(id) || saving) { return; }
        const saved = target.auth === 'oauth' ? 'saved sign-in' : 'saved token';
        if (!window.confirm(`Remove ${target.name}? This deletes its ${saved} and cached tools.`)) { return; }
        const token = beginOperation(id, 'mcpRemove');
        const reply = await send({ action: 'mcpRemove', id });
        if (!isCurrent(id, token)) { return; }
        finishOperation(id, token);
        if (reply.error) {
            if (reply.server) {
                const index = servers.findIndex(server => server.id === id);
                if (index >= 0) { servers[index] = reply.server; }
            }
            setStatus(describeError(reply.error));
            render();
            focusState.delete(id);
            afterStateSettled();
            return;
        }
        if (!reply.removed) {
            setStatus('The extension background did not remove the server.');
            render();
            focusState.delete(id);
            afterStateSettled();
            return;
        }
        const row = rowElements.get(id);
        const active = document.activeElement;
        const userMovedFocus = !!active && active !== document.body && !row?.contains(active);
        const shouldMoveFocus = !userMovedFocus && (focusState.has(id) || !!row?.contains(active));
        const index = servers.findIndex(server => server.id === id);
        const nextId = servers[index + 1]?.id ?? null;
        servers = servers.filter(server => server.id !== id);
        toolElements.delete(id);
        if (editingId === id) { resetForm(); }
        focusState.delete(id);
        setStatus(`${target.name} removed.`);
        render();
        if (shouldMoveFocus) {
            const nextRow = nextId ? rowElements.get(nextId) : null;
            const firstAction = nextRow?.querySelector('.mcp-server-actions button:not([disabled])');
            (firstAction || nameInput).focus();
        }
        afterStateSettled();
    }

    async function saveServer() {
        if (saving) { return; }
        const hadFormFocus = formControls.includes(document.activeElement);
        saving = true;
        markStateChanged();
        setSaveStatus('');
        setFormDisabled(true);
        render();
        const payload = {
            action: 'mcpSave',
            server: {
                name: nameInput.value,
                url: urlInput.value,
                auth: authSelect.value,
                omitOrigin: omitOrigin.checked
            }
        };
        if (editingId) { payload.server.id = editingId; }
        if (authSelect.value === 'bearer' && tokenInput.value) { payload.server.token = tokenInput.value; }
        if (authSelect.value === 'oauth') { payload.server.scopes = scopesInput.value; }
        try {
            const reply = await send(payload);
            if (reply.error) {
                if (reply.server) { applyServer(reply.server); }
                setSaveStatus(describeError(reply.error));
                return;
            }
            if (!reply.server) {
                setSaveStatus('The extension background did not return the saved server. Reload the Options page and try again.');
                return;
            }
            applyServer(reply.server);
            resetForm();
            setSaveStatus('Server saved.');
        } finally {
            tokenInput.value = '';
            saving = false;
            markStateChanged();
            setFormDisabled(false);
            if (hadFormFocus && document.activeElement === document.body) { saveButton.focus(); }
            syncTokenSaved();
            render();
            afterStateSettled();
        }
    }

    authSelect.addEventListener('change', syncAuthFields);
    cancelEditButton.addEventListener('click', resetForm);
    saveButton.addEventListener('click', guard(saveServer, setSaveStatus));
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') { guard(load)(); }
    });
    window.addEventListener('pagehide', () => {
        if (pollTimer !== null) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
    });

    syncAuthFields();
    syncTokenSaved();
    updateTotalSummary();
    render();
    guard(load)();
}

document.addEventListener('DOMContentLoaded', attachOptionsMcp);
