async function scriptDecision(choice) {
    const request = await chrome.runtime.sendMessage({ action: 'scriptConsent', choice });
    if (choice || !request || request.expires <= Date.now()) window.close();
    return request;
}

scriptDecision().then(request => {
    if (!request) return;
    document.querySelector('#target').textContent =
        `Session ${request.sessionId} · Tab ${request.tabId} · ${request.site}` +
        (request.outside ? '\nThe prompt includes outside material.' : '');
    for (const item of request.details) {
        const heading = document.createElement('h2');
        heading.textContent = item.name + (item.origin === 'named' ? ' — named by you' : ' — picked by the model');
        const params = document.createElement('pre');
        params.textContent = 'SHA-256 ' + item.hash + '\n' + JSON.stringify(JSON.parse(item.json), null, 2);
        document.querySelector('#requests').append(heading, params);
    }
    for (const button of document.querySelectorAll('button')) {
        if (request.remember) button.hidden = false;
        button.onclick = () => scriptDecision(button.value);
    }
    setInterval(() => scriptDecision(), 20000);
    setTimeout(() => window.close(), Math.max(0, request.expires - Date.now()));
}).catch(() => window.close());
