async function mcpDecision(choice) {
    const request = await chrome.runtime.sendMessage({ action: 'scriptConsent', choice });
    if (choice || !request || !request.expires || request.expires <= Date.now()) window.close();
    return request;
}

function renderMcpConsentRequest(request) {
    if (!request || request.kind !== 'mcp') {
        console.debug('No MCP tool request is waiting.');
        return false;
    }
    document.getElementById('summary').textContent =
        `${request.server} wants to run ${request.tool}${request.title ? ` (${request.title})` : ''}.`;
    document.getElementById('mcpServer').textContent = request.server ?? '';
    document.getElementById('mcpUrl').textContent = request.url ?? '';
    document.getElementById('mcpTool').textContent = request.title ? `${request.tool} — ${request.title}` : (request.tool ?? '');
    document.getElementById('mcpChanges').textContent = request.readOnly === true
        ? 'No. This tool is marked read-only.'
        : 'Yes. This tool may change data.';
    document.getElementById('mcpOutside').textContent = request.outside === true
        ? 'Yes. The request includes outside text such as page content, an attachment or another tool result.'
        : 'No.';
    document.getElementById('mcpModel').textContent = request.model || 'The configured model';
    document.getElementById('mcpArgs').textContent = typeof request.args === 'string' ? request.args : JSON.stringify(request.args ?? {});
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
