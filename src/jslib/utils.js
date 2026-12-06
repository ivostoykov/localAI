function userImport(e) {
    var fileInput = document.createElement('input');
    fileInput.id = "fileInput"
    fileInput.type = 'file';
    fileInput.accept = '.json';
    fileInput.classList.add('invisible');
    fileInput.click();
    fileInput.addEventListener('change', importFromFile);
}

function importFromFile(e) {
    const fileInput = e.target;
    const file = e.target.files[0];

    if (!file) {
        fileInput.remove();
        return;
    }

    var reader = new FileReader();
    reader.onloadend = function () {
        try {
            var json = JSON.parse(reader.result);
            chrome.storage.local.set({ ['aiUserCommands']: json })
                .then(() => showMessage('User Commands imported successfully.', 'success'))
                .catch(e => console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e));
            aiUserCommands = json;
        } catch (err) {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        } finally {
            fileInput.remove();
        }
    };

    reader.readAsText(file);
}

async function exportAsFile(e) {
    let storageKey = 'aiUserCommands';
    let fileName = `user_commands_export_${(new Date).toISOString().split('T')[0].replace(/\D/g, '')}`;

    const obj = await chrome.storage.local.get([storageKey]);
    const json = obj[storageKey] || [];
    var blob = new Blob([JSON.stringify(json, null, 4)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = `${fileName}.json`;
    link.click();

    setTimeout(() => URL.revokeObjectURL(url), 0);
}

function getLineNumber() {
    const e = new Error();
    const stackLines = e.stack.split("\n").map(line => line.trim());
    let index = stackLines.findIndex(line => line.includes(getLineNumber.name));

    return stackLines[index + 1]
        ?.replace(/\s{0,}at\s+/, '')
        ?.replace(/^.*?\/([^\/]+\/[^\/]+:\d+:\d+)$/, '$1')
        ?.split('/')?.pop().replace(/\)$/, '')
        || "Unknown";
}

function showSpinner() {
    const sideBar = getSideBar();
    const spinner = sideBar?.querySelector('#spinner');
    if (!spinner) { return; }
    spinner?.classList.remove('invisible');
}

function hideSpinner() {
    const sideBar = getSideBar();
    const spinner = sideBar?.querySelector('#spinner');
    if (!spinner) { return; }
    spinner?.classList.add('invisible');
}

function checkExtensionState() {
    reloadRuntime();
    if (!chrome?.runtime?.id) {
        if (typeof (showMessage) === 'function') {
            showMessage(`${manifest?.name ?? ''} - Extension context invalidated. Please reload the tab.`, 'error');
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Extension context invalidated. Please reload the tab.`);
        } else {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Extension context invalidated. Please reload the tab.`);
        }
        return false;
    }

    return true;
}


async function getAiUrl() {
    const isBackground = typeof isLocalAIBackground !== 'undefined' && isLocalAIBackground;
    const laiOptions = await getOptions();

    if (!laiOptions?.aiUrl) {
        let msg = 'Missing API endpoint!';
        if (isBackground && typeof showUIMessage === 'function') {
            await showUIMessage(`${msg} - ${laiOptions?.aiUrl || 'missing aiUrl'}`, 'error');
        } else if (!isBackground && typeof showMessage === 'function') {
            showMessage(`${msg} - ${laiOptions?.aiUrl || 'missing aiUrl'}`, 'error');
        }
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg} missing aiUrl`);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - getAiUrl options detail`, laiOptions);
        return null;
    }

    let url = laiOptions?.aiUrl;
    if (!url) {
        let msg = `Failed to compose the request URL - ${url}`;
        if (isBackground && typeof showUIMessage === 'function') {
            await showUIMessage(msg, 'error');
        } else if (!isBackground && typeof showMessage === 'function') {
            showMessage(msg, 'error');
        }
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg};  laiOptions.aiUrl: ${laiOptions?.aiUrl}`);
        return null;
    }

    return url;
}

async function getAiModel() {
    const laiOptions = await getOptions();
    return laiOptions?.aiModel;
}

async function modelCanThinkHelper(modelName = '', options = {}) {
    if (!modelName) { return false; }
    const throwOnError = options?.throwOnError || false;

    try {
        const response = await chrome.runtime.sendMessage({ action: 'modelCanThink', model: modelName });
        if (response?.error) {
            if (throwOnError) {
                throw new Error(response.error);
            }
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response error`, response?.error);
            return false;
        }

        return response?.canThink ?? false;
    } catch (err) {
        if (throwOnError) { throw err; }
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        return false;
    }
}

async function modelCanUseToolsHelper(modelName = '', options = {}) {
    if (!modelName) { return false; }
    const throwOnError = options?.throwOnError || false;

    try {
        const response = await chrome.runtime.sendMessage({ action: 'modelCanUseTools', model: modelName, });
        if (response?.error) {
            if (throwOnError) {
                throw new Error(response.error);
            }
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response error`, response?.error);
            return false;
        }

        return response?.canUseTools ?? false;
    } catch (err) {
        if (throwOnError) { throw err; }
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        return false;
    }
}

function reloadRuntime() {
    try {
        if (!chrome.runtime?.id && chrome.runtime?.reload) {
            chrome.runtime.reload();
        }
    } catch (err) {
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Safe runtime reload failed:`, err);
    }
}

async function onImagePaste(e) {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
        const item = items[i];

        if (item.type.startsWith('image/')) {
            e.preventDefault();

            try {
                const blob = item.getAsFile();
                if (!blob) {
                    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to get image from clipboard`);
                    return;
                }

                if (typeof handleImageFile === 'function') {
                    await handleImageFile(blob);
                    showMessage('Image pasted successfully', 'info');
                } else {
                    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - handleImageFile function not available`);
                    showMessage('Failed to paste image: Image handler not loaded', 'error');
                }
            } catch (error) {
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error handling pasted image:`, error);
                showMessage(`Failed to paste image: ${error.message}`, 'error');
            }

            break;
        }
    }
}

async function generatePageHash(url, content) {
    const textToHash = `${url}:${content}`;
    const encoder = new TextEncoder();
    const data = encoder.encode(textToHash);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return hashHex;
}

function waitForDOMToSettle(settleTime = 1000, maxWait = 10000) {
    return new Promise((resolve) => {
        let timeout;
        let elapsed = 0;
        let isResolved = false;
        const startTime = Date.now();

        const cleanup = () => {
            if (isResolved) return;
            isResolved = true;
            clearTimeout(timeout);
            observer.disconnect();
            resolve();
        };

        const observer = new MutationObserver(() => {
            if (isResolved) return;
            clearTimeout(timeout);
            elapsed = Date.now() - startTime;

            if (elapsed >= maxWait) {
                console.debug(`>>> ${manifest?.name ?? ''} - Max wait time reached (${maxWait}ms), settling now`);
                cleanup();
                return;
            }

            timeout = setTimeout(cleanup, settleTime);
        });

        if(document.body){
            observer.observe(document.body, {
                childList: true,
                subtree: true
            });
        }

        timeout = setTimeout(cleanup, settleTime);
    });
}

function isSessionContextMessage(msg) {
    return typeof msg?.content === 'string' && (
        msg.content.startsWith('[PAGE CONTENT]:') ||
        msg.content.startsWith('[ATTACHMENT ') ||
        msg.content.startsWith('[ATTACHMENTS]:')
    );
}

function isVisibleSessionMessage(msg) {
    return (msg?.role === 'user' || msg?.role === 'assistant') &&
        typeof msg.content === 'string' && msg.content.trim() !== '' &&
        !msg.tool_calls && !isSessionContextMessage(msg);
}

function getVisibleSessionMessages(messages = []) {
    return Array.isArray(messages) ? messages.filter(isVisibleSessionMessage) : [];
}

function getSessionTurnNumber(messages = []) {
    const userAssistantMessages = messages.filter(message => message.role === 'user' || message.role === 'assistant');
    return Math.floor(userAssistantMessages.length / 2) + 1;
}

function isMessagePersistable(message = {}) {
    const hasContent = typeof message?.content === 'string' && message.content.trim().length > 0;
    const hasToolCalls = Array.isArray(message?.tool_calls) && message.tool_calls.length > 0;
    return hasContent || hasToolCalls;
}
async function validateAndGetTabId(tabId) {
    if (typeof tabId === 'number' && !isNaN(tabId)) {
        try {
            const tab = await chrome.tabs.get(tabId);
            if (tab) return tabId;
        } catch (error) {
            console.warn(`>>> ${manifest?.name ?? ''} - Tab ${tabId} not found, getting active tab`);
        }
    }

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return activeTab?.id || null;
}

async function isValidContentScriptTab(tabId) {
    if (!tabId) return false;

    try {
        const tab = await chrome.tabs.get(tabId);
        const url = tab?.url || '';

        return url.startsWith('http://') || url.startsWith('https://');
    } catch (error) {
        console.warn(`>>> ${manifest?.name ?? ''} - Cannot verify tab ${tabId}:`, error);
        return false;
    }
}
