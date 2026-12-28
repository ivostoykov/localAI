const scriptRequests = new Map();

function askScriptConsent(request, signal, page = 'script-consent.html') {
    if (signal.aborted) return Promise.resolve('cancel');
    return new Promise(resolve => {
        const id = crypto.randomUUID();
        const url = chrome.runtime.getURL(page + '?request=' + id);
        let popup;
        function removed(windowId) {
            if (popup?.id === windowId) { popup = null; finish('cancel'); }
        }
        function cancel() { finish('cancel'); }
        function finish(choice) {
            if (!scriptRequests.delete(url)) return;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            chrome.windows.onRemoved.removeListener(removed);
            if (popup) void chrome.windows.remove?.(popup.id).catch(() => {});
            resolve(choice);
        }
        const timer = setTimeout(cancel, Math.max(0, request.expires - Date.now()));
        scriptRequests.set(url, { request, finish });
        signal.addEventListener('abort', cancel);
        chrome.windows.onRemoved.addListener(removed);
        chrome.windows.create({ url, type: 'popup', width: 580, height: 620 })
            .then(win => {
                if (scriptRequests.has(url)) popup = win;
                else void chrome.windows.remove?.(win.id).catch(() => {});
            })
            .catch(cancel);
    });
}

function scriptConsentMessage(sender, choice) {
    const pending = scriptRequests.get(sender.url);
    if (!pending || sender.id !== chrome.runtime.id) return null;
    if (choice) pending.finish(choice);
    return pending.request;
}
