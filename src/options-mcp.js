function attachOptionsMcp() {
    const section = document.getElementById('mcpServers');
    if (!section) { return; }
    const field = id => document.getElementById(id);
    const form = field('optionsMcpForm');
    form.addEventListener('submit', event => event.preventDefault());
    const list = field('mcpServerList');
    const empty = field('mcpEmpty');
    const status = field('mcpStatus');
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
    let servers = [];
    let editingId = null;
    let saving = false;
    let operationSeq = 0;
    const pending = new Map();
    const current = new Map();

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
        if (error.code !== 'origin-rejected') { return message; }
        return `${message} If you trust this server, edit it and tick "Connect without the Origin header".`;
    }

    function setStatus(message) {
        status.textContent = message;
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

    function guard(fn) {
        return () => {
            Promise.resolve().then(fn).catch(() => {
                setStatus('The MCP server list could not be updated. Reload the Options page and try again.');
            });
        };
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
        syncTokenSaved();
    }

    function editServer(server) {
        editingId = server.id;
        formTitle.textContent = 'Edit server';
        nameInput.value = server.name;
        urlInput.value = server.url;
        authSelect.value = server.auth === 'bearer' ? 'bearer' : 'none';
        tokenInput.value = '';
        omitOrigin.checked = !!server.omitOrigin;
        cancelEditButton.hidden = false;
        saveButton.textContent = 'Save changes';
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

    function renderRow(server) {
        const row = template.content.firstElementChild.cloneNode(true);
        const pendingAction = pending.get(server.id) || '';
        const statusText = pendingLabels[pendingAction] || statusLabels[server.status] || server.status;
        row.querySelector('.mcp-server-name').textContent = server.name;
        const statusElement = row.querySelector('.mcp-server-status');
        statusElement.textContent = statusText;
        statusElement.setAttribute('role', 'status');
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
        for (const action of allowed) {
            const busy = !!pendingAction;
            const canDisconnect = action === 'disconnect' && (pendingAction === 'mcpConnect' || pendingAction === 'mcpRefresh');
            const disabled = busy && !canDisconnect;
            actions.append(actionButton(labels[action], disabled, () => {
                if (action === 'edit') { editServer(server); return; }
                if (action === 'remove') { void removeServer(server.id); return; }
                if (action === 'connect') { void startAction(server.id, 'mcpConnect'); return; }
                if (action === 'refresh') { void startAction(server.id, 'mcpRefresh'); return; }
                void startAction(server.id, 'mcpDisconnect');
            }));
        }
        return row;
    }

    function render() {
        empty.hidden = servers.length > 0;
        list.replaceChildren(...servers.map(renderRow));
    }

    async function load() {
        const reply = await send({ action: 'mcpList' });
        if (reply.error) {
            setStatus(describeError(reply.error));
            return;
        }
        if (!Array.isArray(reply.servers)) {
            setStatus('The extension background returned an invalid server list. Reload the Options page.');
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
        if (index < 0) { render(); return; }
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
    }

    async function removeServer(id) {
        const target = servers.find(server => server.id === id);
        if (!target || pending.has(id)) { return; }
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
            return;
        }
        if (!reply.removed) {
            setStatus('The extension background did not remove the server.');
            render();
            return;
        }
        servers = servers.filter(server => server.id !== id);
        if (editingId === id) { resetForm(); }
        setStatus(`${target.name} removed.`);
        render();
    }

    async function saveServer() {
        if (saving) { return; }
        saving = true;
        saveButton.disabled = true;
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
                setStatus(describeError(reply.error));
                render();
                return;
            }
            if (!reply.server) {
                setStatus('The extension background did not return the saved server. Reload the Options page and try again.');
                return;
            }
            applyServer(reply.server);
            resetForm();
            setStatus('Server saved.');
            render();
        } finally {
            tokenInput.value = '';
            saving = false;
            saveButton.disabled = false;
            syncTokenSaved();
        }
    }

    authSelect.addEventListener('change', syncAuthFields);
    cancelEditButton.addEventListener('click', resetForm);
    saveButton.addEventListener('click', guard(saveServer));
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') { guard(load)(); }
    });

    syncAuthFields();
    syncTokenSaved();
    render();
    guard(load)();
}

document.addEventListener('DOMContentLoaded', attachOptionsMcp);
