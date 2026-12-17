const scriptRequests = new Map();

function askScriptConsent(request, signal) {
    return new Promise(resolve => {
        const id = crypto.randomUUID();
        const url = chrome.runtime.getURL('script-consent.html?request=' + id);
        let popup;
        function removed(windowId) {
            if (popup?.id === windowId) finish('cancel');
        }
        function cancel() { finish('cancel'); }
        function finish(choice) {
            if (!scriptRequests.delete(url)) return;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            chrome.windows.onRemoved.removeListener(removed);
            resolve(choice);
        }
        const timer = setTimeout(cancel, Math.max(0, request.expires - Date.now()));
        scriptRequests.set(url, { request, finish });
        signal.addEventListener('abort', cancel);
        chrome.windows.onRemoved.addListener(removed);
        chrome.windows.create({ url, type: 'popup', width: 580, height: 620 })
            .then(win => { popup = win; })
            .catch(error => { console.warn(error); cancel(); });
    });
}

function scriptConsentMessage(sender, choice) {
    const pending = scriptRequests.get(sender.url);
    if (!pending || sender.id !== chrome.runtime.id) return null;
    if (choice) pending.finish(choice);
    return pending.request;
}
