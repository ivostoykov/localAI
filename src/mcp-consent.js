async function mcpDecision(choice) {
    const request = await chrome.runtime.sendMessage({ action: 'scriptConsent', choice });
    if (choice || !request || !request.expires || request.expires <= Date.now()) window.close();
    return request;
}

function visibleMcpText(value) {
    return String(value ?? '').replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g,
        character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function renderMcpConsentRequest(request) {
    if (!request || request.kind !== 'mcp') {
        console.debug('No MCP tool request is waiting.');
        return false;
    }
    const server = visibleMcpText(request.server);
    const tool = visibleMcpText(request.tool);
    const title = visibleMcpText(request.title);
    document.getElementById('summary').textContent = `The model asks to run ${tool} on ${server}.`;
    document.getElementById('mcpServer').textContent = server;
    document.getElementById('mcpUrl').textContent = visibleMcpText(request.url);
    document.getElementById('mcpTool').textContent = title ? `${tool} — ${title}` : tool;
    document.getElementById('mcpChanges').textContent = request.readOnly === true
        ? 'The server marks this tool as read-only.'
        : 'It may change data on the server.';
    document.getElementById('mcpOutside').textContent = request.outside === true
        ? 'Yes. The request includes outside text such as page content, an attachment or another tool result.'
        : 'No.';
    document.getElementById('mcpModel').textContent = visibleMcpText(request.model || 'The configured model');
    const args = typeof request.args === 'string' ? request.args : JSON.stringify(request.args ?? {});
    document.getElementById('mcpArgs').textContent = visibleMcpText(args);
    const cancel = document.querySelector('button[value="cancel"]');
    cancel?.focus();
    return true;
}

mcpDecision().then(request => {
    if (!request) { return; }
    if (!renderMcpConsentRequest(request)) {
        window.close();
        return;
    }
    for (const button of document.querySelectorAll('button')) {
        button.onclick = () => mcpDecision(button.value);
    }
    setInterval(() => mcpDecision(), 20000);
    setTimeout(() => window.close(), Math.max(0, request.expires - Date.now()));
}).catch(() => window.close());

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') { return; }
    event.preventDefault();
    void mcpDecision('cancel');
});
