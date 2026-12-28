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
    const template = field('mcpServerRow');
    const nameInput = field('mcpName');
    const urlInput = field('mcpUrl');
    const authSelect = field('mcpAuth');
    const tokenInput = field('mcpToken');
    const tokenRow = field('mcpTokenRow');
    const tokenSaved = field('mcpTokenSaved');
    const omitOrigin = field('mcpOmitOrigin');
    const saveButton = field('mcpSave');
    const cancelEditButton = field('mcpCancelEdit');
    const formTitle = field('mcpFormTitle');
    const formControls = [nameInput, urlInput, authSelect, tokenInput, omitOrigin, cancelEditButton, saveButton];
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

    function hasPendingWork() {
        return saving || pending.size > 0;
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
        authSelect.value = server.auth === 'bearer' ? 'bearer' : 'none';
        tokenInput.value = '';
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

    function actionButton(label, disabled, handler) {
        const item = document.createElement('button');
        item.type = 'button';
        item.textContent = label;
        item.setAttribute('form', 'optionsMcpForm');
        item.disabled = disabled;
        item.addEventListener('click', handler);
        return item;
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

        const meta = [server.auth === 'bearer' ? 'Bearer token' : 'No authentication'];
        if (server.hasToken) { meta.push('Token saved'); }
        if (server.protocolVersion) { meta.push(`Protocol ${server.protocolVersion}`); }
        if (server.serverInfo) {
            meta.push(`Server: ${server.serverInfo.name ?? ''} ${server.serverInfo.version ?? ''}`.trim());
        }
        row.querySelector('.mcp-server-meta').textContent = meta.join(' · ');

        const errorElement = row.querySelector('.mcp-server-error');
        if (server.error) {
            errorElement.hidden = false;
            errorElement.textContent = describeError(server.error);
        } else {
            errorElement.hidden = true;
            errorElement.textContent = '';
        }

        const tools = Array.isArray(server.tools) ? server.tools : [];
        const toolsDetails = row.querySelector('.mcp-server-tools');
        toolsDetails.hidden = false;
        toolsDetails.querySelector('summary').textContent = `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}`;
        const toolsList = toolsDetails.querySelector('ul');
        if (tools.length === 0) {
            const item = document.createElement('li');
            item.textContent = 'No tools discovered.';
            toolsList.replaceChildren(item);
        } else {
            toolsList.replaceChildren(...tools.map(tool => {
                const item = document.createElement('li');
                const toolName = document.createElement('strong');
                toolName.textContent = tool?.name ?? '';
                const description = document.createElement('p');
                description.textContent = tool?.description ?? '';
                item.append(toolName, description);
                return item;
            }));
        }

        const actions = row.querySelector('.mcp-server-actions');
        const effectiveStatus = server.status === 'connecting' ? 'connecting' : server.status;
        const allowed = pendingAction === 'mcpConnect' || pendingAction === 'mcpRefresh'
            ? ['disconnect']
            : (actionsByStatus[effectiveStatus] || []);
        const buttons = allowed.map(action => {
            const busy = !!pendingAction;
            const canDisconnect = action === 'disconnect' && (pendingAction === 'mcpConnect' || pendingAction === 'mcpRefresh');
            const disabled = (busy && !canDisconnect) || (action === 'edit' && saving);
            const label = labels[action];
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
        if (!window.confirm(`Remove ${target.name}? This deletes its saved token and cached tools.`)) { return; }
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
    render();
    guard(load)();
}

document.addEventListener('DOMContentLoaded', attachOptionsMcp);
