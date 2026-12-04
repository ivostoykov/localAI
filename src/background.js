
const isLocalAIBackground = true;
const backgroundRuntimeUrl = chrome.runtime?.getURL?.('') || '';
const shouldImportBackgroundScripts = typeof importScripts === 'function' && backgroundRuntimeUrl.startsWith('chrome-extension://');

function importBackgroundScript(path) {
    if (!shouldImportBackgroundScripts) { return; }

    try {
        importScripts(path);
    } catch (e) {
        console.error(`>>> Failed to load ${path}:`, e);
    }
}

importBackgroundScript('jslib/constants.js');
importBackgroundScript('jslib/utils.js');
importBackgroundScript('jslib/model-catalogue.js');
importBackgroundScript('jslib/stream-request-state.js');
importBackgroundScript('jslib/tab-state.js');
importBackgroundScript('jslib/sidebar-frame-registry.js');
importBackgroundScript('jslib/draft-store.js');
importBackgroundScript('jslib/sidebar-badge.js');
importBackgroundScript('jslib/speech-log.js');
importBackgroundScript('jslib/speech-session.js');
importBackgroundScript('jslib/external-tools-deprecation.js');

const controllers = new Map(); // Map to manage AbortControllers per tab for concurrent fetchDataAction calls
const originRequestControllers = new Map(); // every active request per originating tab, so closing the tab can abort them all
const tabState = new TabStateStore(); // per-tab session binding, background-owned (#40)
const liveStreamStates = new Map(); // authoritative in-memory streamState per live requestId (#40)
const sidebarFrameRegistry = new SidebarFrameRegistry(); // one-shot iframe confirmation per tab (#104)
const sidebarBadgeApi = chrome.action;
const speechSession = typeof createSpeechSessionController === 'function'
    ? createSpeechSessionController(chrome, sender => sidebarFrameRegistry.isConfirmedSender(sender))
    : null;

chrome.tabs.onRemoved.addListener(tabId => { void speechSession?.removeTab(tabId); });
chrome.tabs.onUpdated?.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading') { void speechSession?.removeTab(tabId); }
});

chrome.runtime.onConnect.addListener(createSidebarPortBroker(sidebarFrameRegistry, chrome.tabs));

importBackgroundScript('jslib/log.js');
importBackgroundScript('background-memory.js');
importBackgroundScript('jslib/sessions.js');
importBackgroundScript('jslib/session-repository.js');
importBackgroundScript('jslib/skill-library.js');
importBackgroundScript('jslib/internal-tools.js');
importBackgroundScript('jslib/search-engines.js');
importBackgroundScript('jslib/web-search.js');
importBackgroundScript('jslib/decision-model.js');
importBackgroundScript('jslib/skill-ranking.js');
importBackgroundScript('jslib/page-navigation.js');

// TODO(#143): Remove the update-time reminder with external tools.
chrome.runtime.onInstalled.addListener(handleExternalToolsDeprecationUpdate);

async function handleExternalToolsDeprecationUpdate(details) {
    const version = chrome.runtime.getManifest().version;
    if (details.reason !== 'update' || details.previousVersion === version) {
        console.debug('External tools deprecation reminder skipped: no version update.');
        return;
    }

    try {
        const stored = await readExternalToolsDeprecation('aiTools');
        if (stored[externalToolsDeprecationFlag] || !Array.isArray(stored.aiTools) || stored.aiTools.length === 0) {
            console.debug('External tools deprecation reminder skipped: suppressed or no configured functions.');
            return;
        }

        await chrome.storage.local.set({ [externalToolsDeprecationPending]: version });
        try {
            await chrome.runtime.openOptionsPage();
        } catch (error) {
            await chrome.storage.local.remove(externalToolsDeprecationPending);
            throw error;
        }
    } catch (error) {
        console.debug('Could not open the external tools deprecation reminder:', error);
    }
}

init();
clearLegacyPageContentStorage();
clearLegacyActiveSessionId();

chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== 'sync') { return; }
    for (let [key, { oldValue, newValue }] of Object.entries(changes)) {
        if (key === storageOptionKey) {
        }
    }
});

chrome.action.onClicked.addListener(async (tab) => {
    if (tab?.url?.startsWith('http')) {
        try {
            await chrome.tabs.sendMessage(tab?.id, { action: "toggleSidebar" }, { frameId: 0 });
            if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
        } catch (e) {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e);
            await showUIMessage(e.message, 'error', tab);
        }
    }
});

chrome.runtime.onUpdateAvailable.addListener(tryReloadExtension);

chrome.tabs.onRemoved.addListener(async (tabId) => {
    for (const ctrl of originRequestControllers.get(tabId) ?? []) {
        ctrl.abort('Originating tab closed.');
    }
    originRequestControllers.delete(tabId);
    controllers.get(tabId)?.abort('Originating tab closed.');
    controllers.delete(tabId);
    await streamRequestState?.removeForTab(tabId);
    await tabState?.remove(tabId);
    await removeDraftsForTab(chrome.storage.session, tabId);
    await handleNavigationTabRemoved(tabId);
    await removeActiveSessionPageData(tabId);

    const allTabs = await chrome.tabs.query({});
    const openTabIds = new Set(allTabs.map(tab => tab.id));

    const allKeys = await chrome.storage.local.get(null);
    const pageDataKeys = Object.keys(allKeys).filter(key =>
        key.startsWith(`${activePageStorageKey}:`)
    );

    const orphanedKeys = pageDataKeys.filter(key => {
        const keyTabId = parseInt(key.split(':')[1], 10);
        return !openTabIds.has(keyTabId);
    });

    if (orphanedKeys.length > 0) {
        await chrome.storage.local.remove(orphanedKeys);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Cleaned up ${orphanedKeys.length} orphaned page data keys`);
    }
});

chrome.windows.onRemoved.addListener(windowId => {
    handleNavigationConsentWindowRemoved(windowId);
    void speechSession?.removeWindow(windowId);
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Tab ${activeInfo.tabId} activated`);
});

attachSidebarFrameCleanup(sidebarFrameRegistry);
attachSidebarBadgeCleanup(sidebarBadgeApi, chrome.tabs);

function isOptionsPageSender(sender) {
    const optionsUrl = chrome.runtime.getURL('options.html');
    return typeof sender?.url === 'string' && sender.url.startsWith(optionsUrl);
}

async function getOpenSessionsForSender(sender) {
    const bindings = await tabState.listAll();
    const liveBindings = await Promise.all(bindings.map(async binding => {
        try {
            await chrome.tabs.get(binding.tabId);
            return binding;
        } catch {
            return null;
        }
    }));
    const openBindings = liveBindings.filter(Boolean);
    return {
        openSessionIds: [...new Set(openBindings.map(binding => binding.sessionId))],
        ownSessionId: openBindings.find(binding => binding.tabId === sender?.tab?.id)?.sessionId ?? null
    };
}

async function handleRuntimeMessage(request, sender) {
    let response;
    const tabId = sender?.tab?.id;

    if (request.action === 'fetchData' && tabId != null) {
        controllers.delete(tabId);
    }

    switch (request.action) {
        case 'speechAvailability':
        case 'startSpeech':
        case 'stopSpeech':
        case 'speechHostEvent':
        case 'microphoneAccessResult':
            return speechSession
                ? await speechSession.handle(request, sender)
                : { available: false };

        case 'getTabId':
            return { tabId: sender?.tab?.id };

        case 'updateTabState':
            return await updateTabBindingForSender(request, sender);

        case 'getSidebarVisibility':
            return { open: tabId != null && (await tabState.get(tabId))?.panelOpen === true };

        case 'getTabState':
            return await readTabStartupStateForSender(sender);

        case 'getOpenSessions':
            return await getOpenSessionsForSender(sender);

        case 'registerSidebarFrame':
            return await sidebarFrameRegistry.register(sender);

        case 'confirmSidebarFrame': {
            const confirmation = await sidebarFrameRegistry.confirm(sender);
            if (['no-registration', 'expired'].includes(confirmation.reason)) {
                // The frame has no tab ID on failure. Only the background can
                // address the top content script using the validated sender.
                void chrome.tabs.sendMessage(tabId, { action: 'retrySidebarFrame' }, { frameId: 0 }).catch(console.debug);
            }
            return confirmation;
        }

        case 'isSidebarFrameConfirmed':
            return { confirmed: await sidebarFrameRegistry.isConfirmedSender(sender) };

        case 'sidebarBlocked':
            await setSidebarBlockedBadge(sidebarBadgeApi, tabId);
            return { ok: true };

        case 'clearSidebarBlocked':
            await clearSidebarBlockedBadge(sidebarBadgeApi, tabId);
            return { ok: true };

        case 'removeStreamRequestState':
            return await removeStreamRequestStateForSender(request, sender);

        case 'getModels': {
            const endpoint = isOptionsPageSender(sender) ? (request?.endpoint || '') : '';
            return await getModels(request?.forceRefresh || false, request?.refreshCloud || false, endpoint);
        }

        case 'getDecisionModels': {
            const optionsSender = isOptionsPageSender(sender);
            return await getDecisionModels(
                request?.forceRefresh || false,
                optionsSender ? (request?.endpoint || '') : '',
                optionsSender ? (request?.decisionModelUrl || '') : ''
            );
        }

        case 'fetchData':
            return await fetchDataAction(request, sender);

        case 'abortFetch':
            if (tabId != null) {
                const ctrl = controllers.get(tabId);
                if (ctrl) {
                    ctrl.abort('User aborted last request.');
                    controllers.delete(tabId);
                }
            }
            return;

        case 'extractText':
            return await convertFileToText(request.fileContent);

        case "openModifiersHelpMenu":
            chrome.tabs.create({ url: modifiersHelpUrl });
            return;

        case "openMainHelpMenu":
            chrome.tabs.create({ url: mainHelpPageUrl });
            return;

        case "openOptionsPage":
            chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
            return;

        case "modelCanThink":
            response = await modelCanThink(request?.model);
            return { canThink: response };

        case "modelCanUseTools":
            response = await modelCanUseTools(request?.model, sender?.tab);
            return { canUseTools: response };

        case "modelInfo":
            return await getModelInfo(request?.model);

        case "getModelInfo":
            return await getModelInfo(request?.modelName, request?.forceRefresh);

        case "prepareModels":
            response = await prepareModels(request.modelName, request.unload, sender?.tab);
            return { status: response?.status ?? 500, text: response?.statusText ?? 'Unknown error', ok: response?.ok ?? false };

        case "storeImage":
            return await storeImageHandler(request.base64, request.filename, request.mimeType, request.sessionId);

        case "deleteSessionMemory":
            await backgroundMemory.deleteSession(request.sessionId);
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Deleted session ${request.sessionId} from memory`);
            return { status: 'success' };

        case "getNavigationConsentRequest":
        case "navigationConsentKeepAlive":
        case "navigationConsentResponse":
            return await handleNavigationConsentMessage(request, sender);

        case "clearAllMemory":
            await backgroundMemory.clearAll();
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Cleared all memory from IndexedDB`);
            return { status: 'success' };

        default:
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Unrecognized action:`, request?.action);
            return;
    }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'speechHostCommand') { return; }
    const runtimeUrl = chrome.runtime.getURL('');
    const isFirefoxRuntime = runtimeUrl.startsWith('moz-extension://');

    if (isFirefoxRuntime) {
        return handleRuntimeMessage(request, sender).catch(async error => {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error handling message:`, error);
            await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error: ${error.message}`, error, "error", sender?.tab?.id);
            return { status: 'error', message: error.toString() };
        });
    }

    handleRuntimeMessage(request, sender)
        .then(response => {
            sendResponse(response);
        })
        .catch(async error => {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error handling message:`, error);
            await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error: ${error.message}`, error, "error", sender?.tab?.id);
            sendResponse({ status: 'error', message: error.toString() });
        });

    return true;
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    try {
        switch (info.menuItemId) {
            case "sendSelectedText":
                if (!info.selectionText.length) { return; }
                if (!tab?.id) { return; }
                await chrome.tabs.sendMessage(tab?.id, { action: "activePageSelection", selection: info.selectionText }, { frameId: 0 });
                if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
                break;
            case "inserSelectedInPrompt":
                if (!info.selectionText.length) { return; }
                if (!tab?.id) { return; }
                await chrome.tabs.sendMessage(tab?.id, { action: "inserSelectedInPrompt", selection: info.selectionText }, { frameId: 0 });
                if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
                break;
            case "askAiExplanation":
                await askAIExplanation(info, tab);
                break;
            case "sendPageContent":
                await chrome.tabs.sendMessage(tab?.id, { action: "activePageContent" }, { frameId: 0 });
                if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
                break;
            case "selectAndSendElement":
                if (!tab?.id) {
                    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Expected tab?.id; received ${tab?.id}`, tab);
                    return;
                }
                await chrome.tabs.sendMessage(tab?.id, { action: "toggleSelectElement", selection: true }, { frameId: 0 });
                if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
                break;
            case "attachImage":
                await attachContextMenuImage(tab);
                break;
            case "openOptions":
                chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
                break;
            default:
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Unknown menu id: ${info?.menuItemId}`);
        }
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
    }
});

async function init() {
    if (typeof backgroundMemory === 'undefined') {
        console.error('>>> backgroundMemory is undefined! background-memory.js not loaded properly');
        return;
    }

    try {
        await backgroundMemory.init('startup');

        if (typeof sessionRepository !== 'undefined') {
            sessionRepository.setIndexedDB(backgroundMemory);
        }

        await cleanupOrphanedSessions();
        await refreshModelCatalogueCache();
        await validateModelInfoCache();
    } catch (e) {
        console.error(`>>> ${manifest?.name ?? ''} - Failed to initialise memory system:`, e);
    }

    await composeContextMenu();
}

async function composeContextMenu() {
    await chrome.contextMenus.removeAll();

    await chrome.contextMenus.create({
        id: "sendToLocalAi",
        title: "Local AI",
        contexts: ["all"]
    });

    await chrome.contextMenus.create({
        id: "selectAndSendElement",
        title: "Select And Attach Element",
        parentId: "sendToLocalAi",
        contexts: ["all"]
    });

    await chrome.contextMenus.create({
        id: "askAiExplanation",
        title: "Explain Selected with Page Context",
        parentId: "sendToLocalAi",
        contexts: ["selection"]
    });

    await chrome.contextMenus.create({
        id: "sendSelectedText",
        title: "Attach Selected",
        parentId: "sendToLocalAi",
        contexts: ["selection"]
    });

    await chrome.contextMenus.create({
        id: "inserSelectedInPrompt",
        title: "Insert Selected into Prompt",
        parentId: "sendToLocalAi",
        contexts: ["selection"]
    });

    await chrome.contextMenus.create({
        id: "sendPageContent",
        title: "Attach Entire Page",
        parentId: "sendToLocalAi",
        contexts: ["all"]
    });

    await chrome.contextMenus.create({
        id: "attachImage",
        title: "Attach Image",
        parentId: "sendToLocalAi",
        contexts: ["image"]
    });

    await chrome.contextMenus.create({
        id: "separatorBeforeOptions",
        type: "separator",
        parentId: "sendToLocalAi",
        contexts: ["all"]
    });

    await chrome.contextMenus.create({
        id: "openOptions",
        title: "Options",
        parentId: "sendToLocalAi",
        contexts: ["all"]
    });
}

async function attachContextMenuImage(tab) {
    const notifyFailure = async (message) => {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${message}`);
        await showUIMessage(message, 'error', tab);
    };
    if (!tab?.id || !Number.isInteger(tab.windowId)) {
        await notifyFailure('Could not attach image: the browser tab is unavailable.');
        return;
    }

    let bounds;
    try {
        bounds = await chrome.tabs.sendMessage(tab.id, { action: 'getContextMenuImageBounds' }, { frameId: 0 });
        if (!bounds?.rect) {
            await notifyFailure('Could not attach image: right-click the image again and retry.');
            return;
        }
        if (bounds.rect.x < 0 || bounds.rect.y < 0 || bounds.rect.right > bounds.viewportWidth || bounds.rect.bottom > bounds.viewportHeight) {
            await chrome.tabs.sendMessage(tab.id, { action: 'scrollContextMenuImageIntoView' }, { frameId: 0 });
            bounds = await chrome.tabs.sendMessage(tab.id, { action: 'getContextMenuImageBounds' }, { frameId: 0 });
        }
        if (!bounds?.rect || !bounds.viewportWidth || !bounds.rect.width || !bounds.rect.height) {
            await notifyFailure('Could not attach image: the image has no visible size.');
            return;
        }

        let hidden = false;
        let imageBitmap;
        try {
            const overlap = await chrome.tabs.sendMessage(tab.id, { action: 'hideLocalAIForImageCapture', rect: bounds.rect }, { frameId: 0 });
            hidden = overlap?.hidden === true;
            if (hidden) { await chrome.tabs.sendMessage(tab.id, { action: 'waitForImageCaptureFrame' }, { frameId: 0 }); }
            const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
            imageBitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
            const scale = imageBitmap.width / bounds.viewportWidth;
            const left = Math.max(0, Math.floor(bounds.rect.x * scale));
            const top = Math.max(0, Math.floor(bounds.rect.y * scale));
            const right = Math.min(imageBitmap.width, Math.ceil(bounds.rect.right * scale));
            const bottom = Math.min(imageBitmap.height, Math.ceil(bounds.rect.bottom * scale));
            const width = right - left;
            const height = bottom - top;
            if (width <= 0 || height <= 0) {
                await notifyFailure('Could not attach image: the visible image area is empty.');
                return;
            }
            const canvas = new OffscreenCanvas(width, height);
            const context = canvas.getContext('2d');
            context.drawImage(imageBitmap, left, top, width, height, 0, 0, width, height);
            const cropped = await canvas.convertToBlob({ type: 'image/png' });
            const bytes = new Uint8Array(await cropped.arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            }
            await chrome.tabs.sendMessage(tab.id, { action: 'attachCroppedContextMenuImage', base64: btoa(binary) }, { frameId: 0 });
        } catch (err) {
            await notifyFailure(`Could not capture image: ${err.message}`);
        } finally {
            imageBitmap?.close();
            if (hidden) {
                try {
                    await chrome.tabs.sendMessage(tab.id, { action: 'restoreLocalAIAfterImageCapture' }, { frameId: 0 });
                } catch (err) {
                    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Could not restore Local AI UI:`, err);
                }
            }
        }
    } catch (err) {
        await notifyFailure(`Could not attach image. The page may not allow extension access: ${err.message}`);
    }
}

// Ollama returns several json object in a single response which invalidates the JSON
function processTextChunk(textChunk) {
    if (textChunk.indexOf('\n{"model"') > -1) {
        return `[${textChunk.replace(/\n{"model"/g, ',\n{"model"')}]`;
    }

    textChunk = textChunk.replace(/^data:\s+/i, '').trim();
    textChunk = textChunk.replace(/data:\s+\[DONE\]$/i, '').trim();

    if (textChunk.indexOf("\ndata:") > -1) {
        textChunk = `[${textChunk.replace(/\ndata:\s+/ig, ',')}]`;
        return textChunk;
    }

    return textChunk;
}

function getAssistantMessageText(message = {}) {
    if (typeof message?.thinking === 'string' && message.thinking.trim().length > 0) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - assistant thinking received`, message.thinking);
    }

    if (typeof message?.content === 'string' && message.content.trim().length > 0) {
        return message.content;
    }

    if (typeof message?.thinking === 'string' && message.thinking.trim().length > 0) {
        return message.thinking;
    }

    return '';
}

// The current chat's ribbon instructions win; the Options instructions are the fallback.
function selectSystemInstructions(requestInstructions, optionsInstructions) {
    const requested = typeof requestInstructions === 'string' ? requestInstructions.trim() : '';
    if (requested) { return requested; }
    return typeof optionsInstructions === 'string' ? optionsInstructions.trim() : '';
}

// Only the selected instructions, as the first message, may use the system role in a main chat request.
function enforceSystemRoleBoundary(messages, systemInstructions) {
    if (!Array.isArray(messages)) { return messages; }
    return messages.map((message, index) => {
        if (message?.role !== 'system') { return message; }
        if (index === 0 && systemInstructions && message.content === systemInstructions) { return message; }
        const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '');
        return { ...message, role: 'user', content: formatReferenceMaterial('DEMOTED SYSTEM MESSAGE', content) };
    });
}

// A chat reply is the assistant's turn; a different role from the server must not carry into the next request.
function normaliseModelReplyMessage(message) {
    if (!message || typeof message !== 'object' || message.role === 'assistant') { return message; }
    return { ...message, role: 'assistant' };
}

function sanitizeAssistantMessageForHistory(message = {}) {
    const sanitizedMessage = structuredClone(message);
    delete sanitizedMessage.thinking;

    return isMessagePersistable(sanitizedMessage) ? sanitizedMessage : null;
}

function normaliseStreamLine(rawLine = '') {
    let line = `${rawLine || ''}`.trim();
    if (!line) { return ''; }

    line = line.replace(/^data:\s+/i, '').trim();
    if (/^\[DONE\]$/i.test(line)) { return ''; }

    return line;
}

function mergeStreamChunkBody(body = {}, chunk = {}) {
    const mergedBody = body && typeof body === 'object' ? body : {};
    if (!mergedBody.message || typeof mergedBody.message !== 'object') {
        mergedBody.message = { role: 'assistant', content: '', thinking: '' };
    }

    mergedBody.model = chunk?.model || mergedBody.model || '';
    mergedBody.created_at = chunk?.created_at || mergedBody.created_at;
    mergedBody.done = chunk?.done ?? mergedBody.done ?? false;
    mergedBody.done_reason = chunk?.done_reason || mergedBody.done_reason || '';
    mergedBody.total_duration = chunk?.total_duration ?? mergedBody.total_duration;
    mergedBody.load_duration = chunk?.load_duration ?? mergedBody.load_duration;
    mergedBody.prompt_eval_count = chunk?.prompt_eval_count ?? mergedBody.prompt_eval_count;
    mergedBody.prompt_eval_duration = chunk?.prompt_eval_duration ?? mergedBody.prompt_eval_duration;
    mergedBody.eval_count = chunk?.eval_count ?? mergedBody.eval_count;
    mergedBody.eval_duration = chunk?.eval_duration ?? mergedBody.eval_duration;

    const chunkMessage = chunk?.message || {};
    mergedBody.message.role = chunkMessage?.role || mergedBody.message.role || 'assistant';
    mergedBody.message.content = `${mergedBody.message.content || ''}${typeof chunkMessage?.content === 'string' ? chunkMessage.content : ''}`;
    mergedBody.message.thinking = `${mergedBody.message.thinking || ''}${typeof chunkMessage?.thinking === 'string' ? chunkMessage.thinking : ''}`;
    if (Array.isArray(chunkMessage?.tool_calls) && chunkMessage.tool_calls.length > 0) {
        mergedBody.message.tool_calls = chunkMessage.tool_calls;
    }

    return mergedBody;
}

function getStreamChunkUiPayload(chunk = {}, rawChunk = '') {
    const chunkMessage = chunk?.message || {};

    return {
        model: chunk?.model || '',
        contentDelta: typeof chunkMessage?.content === 'string' ? chunkMessage.content : '',
        thinkingDelta: typeof chunkMessage?.thinking === 'string' ? chunkMessage.thinking : '',
        rawChunk
    };
}

function isUiReceiverUnavailableError(error) {
    const message = `${error?.message || error || ''}`;
    return [
        'The message port closed before a response was received.',
        'Receiving end does not exist',
        'Message manager disconnected',
        'moved into back/forward cache'
    ].some(text => message.includes(text));
}

async function sendStreamChunkToUi(senderTabId, payload = {}, debugEnabled = false, requestId = '', deliveryState = {}, seq = null) {
    if (!senderTabId) { return; }

    const hasVisibleDelta = !!((payload?.contentDelta || '') || (payload?.thinkingDelta || ''));
    if (!hasVisibleDelta && !debugEnabled) { return; }

    try {
        await chrome.tabs.sendMessage(senderTabId, {
            action: "streamData",
            requestId,
            seq,
            model: payload?.model || '',
            contentDelta: payload?.contentDelta || '',
            thinkingDelta: payload?.thinkingDelta || '',
            rawChunk: debugEnabled ? (payload?.rawChunk || '') : ''
        }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
    } catch (error) {
        if (!isUiReceiverUnavailableError(error)) { throw error; }
        if (!deliveryState.receiverUnavailableLogged) {
            deliveryState.receiverUnavailableLogged = true;
            console.debug(`>>> ${manifest?.name ?? ''} - UI receiver unavailable for stream request ${requestId}; continuing model stream.`);
        }
    }
}

async function consumeStreamResponse(response, senderTabId, debugEnabled = false, signal = null, requestId = '', onChunk = async () => {}) {
    if (!response?.body || typeof response.body.getReader !== 'function') {
        const responseText = await response.clone().text();
        return {
            responseText,
            body: await response.json()
        };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let responseText = '';
    let body = {};
    let streamFinished = false;
    const deliveryState = {};

    try {
        while (true) {
            if (signal?.aborted) {
                throw new DOMException('The operation was aborted.', 'AbortError');
            }
            const { value, done } = await reader.read();
            buffer += decoder.decode(value || new Uint8Array(), { stream: !done });

            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (let index = 0; index < lines.length; index++) {
                const line = normaliseStreamLine(lines[index]);
                if (!line) { continue; }

                responseText += `${line}\n`;
                const chunk = JSON.parse(line);
                body = mergeStreamChunkBody(body, chunk);
                const payload = getStreamChunkUiPayload(chunk, line);
                const chunkSeq = await onChunk(payload);
                await sendStreamChunkToUi(senderTabId, payload, debugEnabled, requestId, deliveryState, chunkSeq);

                if (chunk?.done === true) {
                    streamFinished = true;
                }
            }

            if (done || streamFinished) { break; }
        }

        const trailingLine = normaliseStreamLine(buffer);
        if (trailingLine) {
            responseText += `${trailingLine}\n`;
            const chunk = JSON.parse(trailingLine);
            body = mergeStreamChunkBody(body, chunk);
            const payload = getStreamChunkUiPayload(chunk, trailingLine);
            const chunkSeq = await onChunk(payload);
            await sendStreamChunkToUi(senderTabId, payload, debugEnabled, requestId, deliveryState, chunkSeq);
        }
    } finally {
        if (!streamFinished) {
            try {
                await reader.cancel();
            } catch (error) {
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Stream reader cancel skipped`, error);
            }
        }
    }

    return {
        responseText: responseText.trim(),
        body
    };
}

function parsePositiveInteger(value) {
    const parsedValue = Number(value);
    if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
        return null;
    }

    return Math.floor(parsedValue);
}

async function getAutomaticContextWindow(modelName = '') {
    if (!modelName) { return null; }

    try {
        const modelData = await getModelInfo(modelName);
        if (modelData?.error) { return null; }
        if ((modelData?.source || '').toLowerCase() === 'cloud') { return null; }

        return parsePositiveInteger(modelData?.contextWindow);
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to resolve automatic context window`, error);
        return null;
    }
}

async function applyAutomaticModelOptions(requestData = {}, modelName = '') {
    if (!requestData || typeof requestData !== 'object') { return requestData; }

    const currentOptions = (requestData?.options && typeof requestData.options === 'object')
        ? requestData.options
        : {};
    const explicitNumCtx = parsePositiveInteger(currentOptions?.num_ctx);
    if (explicitNumCtx) {
        currentOptions.num_ctx = explicitNumCtx;
        requestData.options = currentOptions;
        return requestData;
    }

    const automaticNumCtx = await getAutomaticContextWindow(modelName);
    if (!automaticNumCtx) {
        if (Object.keys(currentOptions).length > 0) {
            requestData.options = currentOptions;
        } else {
            delete requestData.options;
        }
        return requestData;
    }

    currentOptions.num_ctx = automaticNumCtx;
    requestData.options = currentOptions;
    return requestData;
}

async function handleResponse(responseData = '', senderTabId, requestId = '', senderTab = null) {
    try {
        if (!responseData) {
            const delivery = await chrome.tabs.sendMessage(senderTabId, { action: "streamEnd", requestId }, { frameId: 0 });
            if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
            return delivery;
        }

        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response (type: ${typeof (responseData)})`, responseData);
        const delivery = await chrome.tabs.sendMessage(senderTabId, {
            action: "streamEnd",
            requestId,
            response: JSON.stringify(responseData)
        }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
        return delivery;
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${error.message}`, error);
        if (isUiReceiverUnavailableError(error)) { return; }
        await showUIMessage(error.message, 'error', senderTab);
    }

    return;
}

async function handleStreamEnd(responseData = '', senderTabId, rawResponse = '', debugEnabled = false, requestId = '', senderTab = null) {
    try {
        const delivery = await chrome.tabs.sendMessage(senderTabId, {
            action: "streamEnd",
            requestId,
            response: JSON.stringify(responseData),
            rawResponse: debugEnabled ? rawResponse : ''
        }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
        return delivery;
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${error.message}`, error);
        if (isUiReceiverUnavailableError(error)) { return; }
        await showUIMessage(error.message, 'error', senderTab);
    }
}

async function askAIExplanation(info, tab) {
    try {
        await chrome.tabs.sendMessage(tab?.id, { action: "explainSelection", selection: info.selectionText }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
    } catch (e) {
        await showUIMessage(e.message, 'error');
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e);
    }
}

function getLastConsecutiveUserRecords(messages) {
    if (!messages || messages.length === 0 || messages[messages.length - 1].role !== 'user') {
        return '';
    }

    const result = [];
    while (messages.length > 0) {
        const last = messages.pop();
        if (last.role !== 'user') { break; }
        result.unshift(last.content || '');
    }

    return result.join('\n');
}

async function validateToolCall(call = {}, availableTools) {
    if (!availableTools) { availableTools = await getPromptTools(); }

    if (!call?.function?.name || Object.keys(call.function).length < 1) {
        const callName = call?.function?.name;
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - call request is null or empty!${callName ? ` Tool: ${callName}` : ''}`);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - call request detail`, call);
        return { isValid: false, reason: "Missing or empty call object!" };
    }

    const func = availableTools.find(f => f?.function?.name === call.function.name);
    if (!func) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Fake function call - ${call.function.name}. Instructions to restrict provided.`);
        return {
            isValid: false,
            reason: `Invalid function call.\nThere is no function named ${call.function.name} in the provided list.\nYou must only call functions from the available list.\nDo not guess, do not invent function names.\nRetry using exactly one valid function from the list.\nContinue this process until a correct call is made or no function applies.`
        };
    }

    const requiredParams = func.function.parameters?.required || [];
    const properties = func.function.parameters?.properties || {};
    const args = call.function.arguments || {};

    for (const param of requiredParams) {
        const value = args[param];
        const expectedType = properties[param]?.type;

        if (value === undefined || value === null || value === '') {
            return {
                isValid: false,
                reason: `Missing or invalid parameter: "${param}". All required parameters must be provided.\nDo not leave parameters blank or undefined.\nIf required data is unavailable, do not make the call.`
            };
        }

        if (expectedType && typeof value !== expectedType) {
            return {
                isValid: false,
                reason: `Type mismatch for parameter: "${param}". Expected "${expectedType}", got "${typeof value}". Ensure correct types are used.`
            };
        }

        if (typeof value === 'string' && availableTools.some(t => t.function.name === value)) {
            return {
                isValid: false,
                reason: `Provided parameter "${param}" looks like an existing function name: "${value}", which is not a valid value for "${call.function.name}". Make another call explicitly requesting "${value}" first and use its result as input.`
            };
        }
    }

    return { isValid: true };
}

const MAX_REJECTED_TOOL_ROUNDS = 3;

// Snapshot of the names sent in `tools` on one model request; a returned call is honoured only if listed here.
function getOfferedToolNames(tools) {
    if (!Array.isArray(tools)) { return new Set(); }
    return new Set(tools
        .map(tool => tool?.function?.name)
        .filter(name => typeof name === 'string' && name.length > 0));
}

// External tool names become one encoded path segment under the configured endpoint.
// Separators, escapes, control characters and dot segments are refused rather than normalised.
function buildExternalToolUrl(toolBaseUrl, toolName) {
    if (typeof toolName !== 'string' || toolName === '' || toolName === '.' || toolName === '..' || /[\/\\%\u0000-\u001f\u007f]/.test(toolName)) {
        throw new Error(`Unsafe external tool name: ${JSON.stringify(toolName)}`);
    }
    const base = typeof toolBaseUrl === 'string' ? toolBaseUrl.trim() : '';
    if (!base || !URL.canParse(base)) {
        throw new Error('External tools endpoint is not configured or is not a valid URL.');
    }
    const baseUrl = new URL(base);
    if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
        throw new Error(`External tools endpoint must use http or https: ${baseUrl.protocol}`);
    }
    const basePath = baseUrl.pathname.replace(/\/+$/, '');
    const expectedPath = `${basePath}/${encodeURIComponent(toolName)}`;
    const target = new URL(baseUrl.href);
    target.hash = '';
    target.pathname = expectedPath;
    if (target.origin !== baseUrl.origin || target.pathname !== expectedPath) {
        throw new Error(`External tool path escapes the configured endpoint: ${JSON.stringify(toolName)}`);
    }
    return target.href;
}

// Null when the call may run; otherwise the reason it must not. Only the name is inspected, never the arguments.
function getToolCallRejection(toolCall, offeredToolNames, toolBaseUrl) {
    const name = toolCall?.function?.name;
    if (!(offeredToolNames instanceof Set) || typeof name !== 'string' || !offeredToolNames.has(name)) {
        return 'it was not offered on this request';
    }
    if (getInternalToolNames().includes(name)) { return null; }
    try {
        buildExternalToolUrl(toolBaseUrl, name);
        return null;
    } catch (urlError) {
        return urlError.message;
    }
}

function getRejectedToolCallMessage(name, reason) {
    const label = typeof name === 'string' && name ? name : '(unnamed)';
    return `Tool call "${label}" was rejected and not executed: ${reason}.\nOnly call tools from the list provided with this request. If no tool was provided, answer without tools.`;
}

async function resolveToolCalls(toolCall, toolBaseUrl, tab, sessionId = null, navigationSession = null, offeredToolNames = null) {
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - resolveToolCalls tab:`, tab, 'tab?.id:', tab?.id);
    // const availableTools = await getPromptTools();

    const toolName = toolCall?.function?.name;
    const rejection = getToolCallRejection(toolCall, offeredToolNames, toolBaseUrl);
    if (rejection) {
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Tool call ${JSON.stringify(toolName)} rejected: ${rejection}`);
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Tool call ${JSON.stringify(toolName)} rejected: ${rejection}`, null, 'warn', tab?.id);
        return getRejectedToolCallMessage(toolName, rejection);
    }

    let data;
    let res;
// validation is split into external and internal tools - no need to check everywhere
/*     const validation = await validateToolCall(toolCall, availableTools);
    if (!validation.isValid) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Validation call vailed for ${toolCall.function.name}!`, validation);
        data = validation.reason || 'No reason provided';
        return data;
    } */

    // const funcType = availableTools.find(f => f.function.name === toolCall.function.name)?.type || null;
    // Exact match: isInternalTool lower-cases, which would route a differently cased external name to a built-in.
    const funcType = getInternalToolNames().includes(toolName) ? "tool" : "function";
    const funcUrl = funcType === 'function' ? buildExternalToolUrl(toolBaseUrl, toolName) : '';
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} call request`, toolCall);
    await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} call request`, toolCall, 'debug', tab?.id);

    try {
        switch (funcType?.toLowerCase()) {
            case 'tool':
                let validatedTabId = tab?.id;
                if (!validatedTabId) {
                    validatedTabId = await validateAndGetTabId(null);
                    if (!validatedTabId) {
                        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - No valid tab for internal tool execution`);
                    }
                }
                data = await execInternalTool(toolCall, validatedTabId, { navigationSession, sessionId, tabState });
                break;
            case 'function':
                res = await fetchExtResponse(funcUrl, {
                    method: 'POST',
                    // A redirect could move the POST off the configured endpoint.
                    redirect: 'error',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(toolCall.function.arguments),
                }, true, tab);
                data = await res?.json();
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} response`, data);
                await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} response`, data, 'debug', tab?.id);
                if (res?.status !== 200 || data?.status === 'error') {
                    data = `"${toolCall?.function?.name}" call returned error: ${data.message}\n\nIMPORTANT: Only use functions from the provided tools list. Do not invent or assume function names.\nSelect and call another function from the list.\nContinue until a valid response is received or no options remain.`;
                    return data;
                }
                break;
            default:
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Invalid tool type: ${toolCall?.function?.type ?? 'unknown'}`);
                logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Invalid tool type detail`, {
                    toolCallFunctionType: toolCall?.function?.type,
                    toolCallFunctionName: toolCall?.function?.name,
                    funcType,
                    toolCall,
                    availableTypes: ['tool', 'function']
                });
                throw new Error(`Invalid tool type: ${toolCall.function.type} found in this tool's object: ${JSON.stringify(toolCall || "{}")}`);
        }

        switch (typeof data) {
            case 'undefined':
                data = `Function "${toolCall.function.name}" returned no response.\nThe function name, its parameters, or the server may be invalid or unavailable.\nSelect and call another function from the list.\nContinue until a valid response is received or no options remain.`;
                break;
            case 'object':
                data = JSON.stringify(data);
                break;
        }

        await updateUIStatusBar(`${toolCall.function.name} response received.`, tab);
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} response`, data.substr(0,50), 'debug', tab?.id);

    } catch (err) {

        await updateUIStatusBar(`Error occurred while calling ${toolCall.function.name}...`, tab);
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - error calling ${toolCall.function.name}`, err);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - error calling ${toolCall.function.name} detail`, { toolCall, res });
        if (err.name === 'TypeError' && err.message.includes('fetch')) {
            await showUIMessage(`External tools endpoint (${funcUrl}) seems missing to be down!`, "error");
            data = "Tool execution failed — endpoint unavailable.";
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} response`, data);
            await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${funcType} ${toolCall.function.name} response`, data, 'debug', tab?.id);
            return data;
        }
        throw err;
    }

    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - tool call response`, data);
    return data;
}

async function processCommandPlaceholders(userInputValue, existingAttachments = [], tabId) {
    if (!tabId) {
        const hasPageCommand = /@\{\{page\}\}/.test(userInputValue);
        if (hasPageCommand) {
            console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Page command requires valid tabId, attempting to get active tab`);
            tabId = await validateAndGetTabId(null);
        }
    }

    const userCommands = [...userInputValue.matchAll(/@\{\{([\s\S]+?)\}\}/gm)];
    const newAttachments = [];

    const existingCmds = new Set((existingAttachments ?? []).map(att => att.cmd).filter(Boolean));

    for (const cmd of userCommands) {
        let cmdText = '';
        if (Array.isArray(cmd)) { cmdText = cmd[1]?.trim(); }
        if (!cmdText) { continue; }

        if (existingCmds.has(cmdText)) { continue; }

        let attachment;
        switch (cmdText) {
            case 'page': {
                const freshContent = await callContentScriptExtractor(tabId, 'getEnhancedPageContent', null);
                if (!freshContent || freshContent.startsWith('Error')) {
                    console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to extract page content for @{{page}}`);
                    logDiagnostic('warn', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to extract page content detail`, freshContent);
                } else {
                    const tab = await chrome.tabs.get(tabId).catch(() => null);
                    const freshHash = await generatePageHash(tab?.url || '', freshContent);
                    attachment = {
                        cmd: 'page',
                        type: "snippet",
                        content: freshContent,
                        sourceUrl: tab?.url || 'unknown',
                        pageHash: freshHash
                    };
                }
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Command @{{${cmdText}}} received. Attachment created`, attachment);
                break;
            }
            case 'now':
                attachment = {
                    cmd: 'now',
                    type: "snippet",
                    content: `current date and time or timestamp is: ${(new Date()).toISOString()}`,
                    sourceUrl: 'system'
                };
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Command @{{${cmdText}}} received. Attachment created`, attachment);
                break;
            case "today":
                attachment = {
                    cmd: 'today',
                    type: "snippet",
                    content: `current date is: ${(new Date()).toISOString().split('T')[0]}`,
                    sourceUrl: 'system'
                };
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Command @{{${cmdText}}} received. Attachment created`, attachment);
                break;
            case "time":
                attachment = {
                    cmd: 'time',
                    type: "snippet",
                    content: `current time is: ${(new Date()).toISOString().split('T')[1]}`,
                    sourceUrl: 'system'
                };
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Command @{{${cmdText}}} received. Attachment created`, attachment);
                break;
        }

        if (attachment) {
            attachment.id = crypto.randomUUID();
            newAttachments.push(attachment);
            existingCmds.add(cmdText);
        }
    }

    return newAttachments;
}

function replaceCommandPlaceholders(userInput) {
    const CMD_LABELS = {
        'page': 'page content',
        'now': 'timestamp',
        'today': 'current date',
        'time': 'current time'
    };

    let cleaned = userInput;
    Object.entries(CMD_LABELS).forEach(([cmd, label]) => {
        const regex = new RegExp(`@\\{\\{${cmd}\\}\\}`, 'g');
        cleaned = cleaned.replace(regex, `[see ${label} attachment]`);
    });

    return cleaned;
}

async function processCommandArguments(userInput, attachments, tabId) {
    let pageContent = null;
    let pageHash = null;
    const commandAttachments = await processCommandPlaceholders(userInput, attachments, tabId);
    if (commandAttachments.length > 0) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Processed ${commandAttachments.length} command placeholder(s)`);
        attachments.push(...commandAttachments);

        const pageAttachment = commandAttachments.find(att => att.cmd === 'page');
        if (pageAttachment) {
            pageContent = pageAttachment.content;
            pageHash = pageAttachment.pageHash;
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Page content added: ${pageContent.length} chars, hash: ${pageHash}`);
        }
    }
    return { pageContent, pageHash };
}

function registerRequestController(tabId, controller) {
    if (tabId == null) { return; }
    controllers.set(tabId, controller);
    if (!originRequestControllers.has(tabId)) { originRequestControllers.set(tabId, new Set()); }
    originRequestControllers.get(tabId).add(controller);
}

function unregisterRequestController(tabId, controller) {
    if (tabId == null) { return; }
    if (controllers.get(tabId) === controller) { controllers.delete(tabId); }
    const originControllers = originRequestControllers.get(tabId);
    originControllers?.delete(controller);
    if (originControllers?.size === 0) { originRequestControllers.delete(tabId); }
}

// Called at the awaited boundaries that precede a side effect: a request whose originating tab closed,
// or which was aborted, while it was waiting must not start a new write, model call or tool call.
async function throwIfRequestCancelled(controller, tabId) {
    if (!controller.signal.aborted && tabId != null && !await chrome.tabs.get(tabId).catch(() => null)) {
        controller.abort('Originating tab closed.');
    }
    if (controller.signal.aborted) {
        throw new DOMException(typeof controller.signal.reason === 'string' ? controller.signal.reason : 'The operation was aborted.', 'AbortError');
    }
}

async function sendStreamAbort(tabId, requestId = '') {
    try {
        const delivery = await chrome.tabs.sendMessage(tabId, { action: "streamAbort", requestId }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
        return delivery;
    } catch (e1) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e1.message}`, e1);
    }
}

function createStreamRequestId(requestId) {
    if (typeof requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return requestId;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') { return crypto.randomUUID(); }
    return `lai-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function sendStreamError(tabId, requestId, error) {
    try {
        const delivery = await chrome.tabs.sendMessage(tabId, { action: 'streamError', requestId, error: error.toString() }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(chrome.runtime.lastError.message); }
        return delivery;
    } catch (deliveryError) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${deliveryError.message}`, deliveryError);
    }
}

function wasTerminalMessageDelivered(delivery, requestId) {
    return delivery?.requestId === requestId;
}

async function updateTabBindingForSender(request, sender) {
    const tabId = sender?.tab?.id;
    if (tabId == null) { return null; }
    return await tabState.update(tabId, {
        sessionId: request?.sessionId,
        panelOpen: request?.panelOpen
    });
}

async function getTabRequestSnapshotForSender(tabId, sessionId) {
    const stored = await streamRequestState?.latestForTab(tabId, sessionId);
    if (!stored?.requestId) { return null; }

    if (stored.status === 'streaming') {
        const live = liveStreamStates.get(stored.requestId);
        if (live) {
            return { requestId: live.requestId, status: 'streaming', content: live.content, thinking: live.thinking, seq: live.seq, model: live.model };
        }
        // A stored streaming entry with no live request in this worker means the worker
        // restarted mid-stream; the model stream is gone, so report it as interrupted.
        await streamRequestState?.remove(stored.requestId);
        return {
            requestId: stored.requestId,
            status: 'error',
            error: laiStreamInterruptedMessage,
            content: stored.content,
            thinking: stored.thinking,
            seq: stored.seq,
            model: stored.model
        };
    }

    const snapshot = {
        requestId: stored.requestId,
        status: stored.status,
        content: stored.content,
        thinking: stored.thinking,
        seq: stored.seq,
        model: stored.model
    };
    if (stored.error) { snapshot.error = stored.error; }
    return snapshot;
}

async function readTabStartupStateForSender(sender) {
    const tabId = sender?.tab?.id;
    const binding = await tabState.get(tabId);
    return {
        tab: binding,
        request: binding?.sessionId ? await getTabRequestSnapshotForSender(tabId, binding.sessionId) : null
    };
}

async function removeStreamRequestStateForSender(request, sender) {
    const tabId = sender?.tab?.id;
    const requestId = request?.requestId;
    if (tabId == null || !requestId) { return { status: 'ignored' }; }

    const stored = await streamRequestState?.get(requestId);
    if (stored?.tabId === tabId && !liveStreamStates.has(requestId)) {
        await streamRequestState?.remove(requestId);
    }
    return { status: 'done' };
}

async function fetchDataAction(request, sender) {
    const controller = new AbortController();
    const requestId = createStreamRequestId(request?.requestId);
    let tabId = sender?.tab?.id ?? null;
    let streamState = null;
    registerRequestController(tabId, controller);

    // Registration happens before the first await and everything after it runs inside this try,
    // so cancellation and setup failures still release the controller and any browsing session.
    let navigationSession = null;
    try {
        if (tabId == null) {
            tabId = await validateAndGetTabId(null);
            if (tabId == null) {
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - No valid tab context available`);
            } else {
                registerRequestController(tabId, controller);
            }
        }
        await throwIfRequestCancelled(controller, tabId);
        await streamRequestState?.sweepExpired();

        const laiOptions = await getLaiOptions();
        const toolsEnabled = request?.tools || false;
        const promptTools = toolsEnabled ? await getPromptTools() : [];
        console.debug(`>>> [${getLineNumber()}] - promptTools. ${toolsEnabled}`, promptTools)

        let url = request?.url ?? await getAiUrl();
        await throwIfRequestCancelled(controller, tabId);
        if (!url) {
            let msg = `Failed to compose the request URL - ${url}`;
            await showUIMessage(msg, 'error', sender.tab);
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg};  request.url: ${request?.url};  laiOptions.aiUrl: ${laiOptions?.aiUrl}`);
            return { "status": "error", "message": msg };
        }

        let model = await getAiModel();
        if (model) {
            try {
                request.data['model'] = await resolveModelNameForRequest(model, false, sender?.tab);
            } catch (modelError) {
                return { "status": "error", "message": modelError.message || `Failed to resolve model ${model}` };
            }
        }
        await applyAutomaticModelOptions(request.data, model);

        request.data["stream"] = true;
        request["format"] = "json";

        const userInput = request?.data?.userInput || "";
        delete request.data.userInput;
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - userInput:`, userInput);

        let activeSession = await getSessionForRequest(request?.sessionId);
        if (!activeSession?.id) {
            const msg = missingSessionMessage;
            await showUIMessage(msg, 'error', sender?.tab);
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - fetchData request without a session id; refusing to pick another session.`, { tabId, sessionId: request?.sessionId });
            return { "status": "error", "message": msg };
        }
        streamState = {
            requestId,
            tabId,
            sessionId: activeSession.id,
            status: 'streaming',
            content: '',
            thinking: '',
            seq: 0,
            model: request.data?.model || model || '',
            debug: !!laiOptions?.debug
        };
        await streamRequestState?.checkpoint(streamState, true);
        liveStreamStates.set(requestId, streamState);
        const userAssistantMessages = (activeSession?.messages || []).filter(m => m.role === 'user' || m.role === 'assistant');
        const turnNumber = Math.floor(userAssistantMessages.length / 2) + 1;
        let attachments = [...(activeSession?.attachments || [])];
        const { pageContent, pageHash } = await processCommandArguments(userInput, attachments, tabId);
        const cleanedUserInput = replaceCommandPlaceholders(userInput);
        const systemInstructions = selectSystemInstructions(request.systemInstructions, laiOptions?.systemInstructions);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - About to call buildOptimisedContext, backgroundMemory is:`, typeof backgroundMemory);

        const optimisedMessages = await backgroundMemory.buildOptimisedContext(
            activeSession?.id,
            cleanedUserInput,
            turnNumber,
            systemInstructions,
            pageContent,
            attachments,
            pageHash,
            toolsEnabled,
            tabId
        );

        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Turn ${turnNumber}: Built context with ${optimisedMessages.length} messages`);

        const sessionContext = await backgroundMemory.getContext(activeSession.id);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - sessionContext:`, sessionContext);

        if (sessionContext?.images?.length > 0) {
            // Extract base64 strings directly from the context images
            const base64Images = sessionContext.images
                .map(img => img.base64)
                .filter(b64 => b64); // Filter out any undefined/null values

            if (base64Images.length > 0) {
                // Add images to the first user message (Ollama format)
                // Generated reference blocks were system messages before #105; skipping them by provenance keeps images on the same message as before.
                const firstUserMessage = optimisedMessages.find(msg => msg.role === 'user' && !isReferenceMessage(msg));
                if (firstUserMessage) {
                    firstUserMessage.images = base64Images;
                    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Added ${base64Images.length} image(s).`);
                } else {
                    console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - No user message found to attach images to!`);
                }
            }
        }

        await throwIfRequestCancelled(controller, tabId);
        // Current time is reference data below the instructions, added once per request and never persisted.
        const timeContextIndex = optimisedMessages[0]?.role === 'system' ? 1 : 0;
        optimisedMessages.splice(timeContextIndex, 0, createReferenceMessage('CURRENT TIME', new Date().toISOString()));
        request.data.messages = optimisedMessages;
        activeSession.messages = [
            ...getVisibleSessionMessages(activeSession.messages),
            { role: 'user', content: userInput }
        ];
        if (!await saveSession(activeSession, session => {
            delete session.lastPage;
            try {
                const url = new URL(sender?.tab?.url);
                if (url.protocol === 'http:' || url.protocol === 'https:') {
                    session.lastPage = {
                        domain: url.hostname,
                        title: typeof sender?.tab?.title === 'string' ? sender.tab.title.trim() : ''
                    };
                }
            } catch {}
        })) {
            await showUIMessage(sessionSaveFailedMessage, 'error', sender?.tab);
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to save session ${activeSession.id}; request not sent.`);
            return { "status": "error", "message": sessionSaveFailedMessage };
        }
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - updated request`, request.data);

        // The tools list is decided here only; never trust one supplied by the sender.
        delete request.data.tools;
        delete request.data.tool_choice;
        let skillContextIndex = timeContextIndex + 1;
        const skillLibrary = createSkillLibrary();
        const skills = await skillLibrary.list().catch(error => {
            console.warn('>>> Failed to load the Skills catalogue.', error);
            return [];
        });
        const selectedNames = new Set(Array.isArray(request.selectedSkills)
            ? request.selectedSkills.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim().toLowerCase())
            : []);
        const canUseTools = (promptTools.length > 0 || skills.length > 0) && await modelCanUseTools(model, sender?.tab);
        let ranking = {
            shortlist: [], status: 'skipped',
            reason: skills.length ? 'model does not support tools' : 'empty catalogue',
            scores: []
        };
        const rankingStarted = performance.now();
        try {
            if (canUseTools && skills.length > 0) {
                ranking = await rankSkills(skills, cleanedUserInput, userAssistantMessages, controller.signal, {
                    enabled: laiOptions.decisionModelEnabled === true,
                    selectedNames
                });
            }
        } catch (error) {
            ranking = { ...ranking, status: 'cancelled', reason: error.message };
            throw error;
        } finally {
            const trace = {
                catalogueSize: skills.length,
                status: ranking.status,
                reason: ranking.reason,
                elapsedMs: Math.round(performance.now() - rankingStarted),
                scores: ranking.scores,
                shortlist: ranking.shortlist.map(skill => skill.name)
            };
            const message = `>>> Skills ranking ${JSON.stringify(trace)}`;
            console.debug(message);
            await dumpInFrontConsole(message, null, 'debug', tabId);
        }

        if (ranking.shortlist.length > 0) {
            const catalogue = ranking.shortlist
                .map(({ name, description }) => `- ${name}: ${description.replace(/\s+/g, ' ').trim()}`)
                .join('\n');
            const guidance = 'Call read_skill with a listed name when a skill is relevant to the task. You may ignore all skills.';
            optimisedMessages.splice(skillContextIndex++, 0, createReferenceMessage('SKILLS', `\n${catalogue}\n${guidance}`));
        }
        if (canUseTools) {
            const offeredTools = ranking.shortlist.length > 0 ? [...promptTools, READ_SKILL_TOOL] : promptTools;
            if (offeredTools.length > 0) {
                request.data.tools = offeredTools;
                request.data.tool_choice = 'auto';
            }
        }

        for (const name of selectedNames) {
            try {
                const skill = await skillLibrary.get(name);
                if (skill) {
                    const notice = '[REFERENCE MATERIAL] The user selected this skill. Follow its instructions for this request, subject to the system instructions.';
                    const reference = createReferenceMessage('SELECTED SKILL', `Name: ${skill.name}\n\n${skill.body}`, notice);
                    optimisedMessages.splice(skillContextIndex++, 0, reference);
                } else {
                    console.debug('>>> Selected skill no longer exists:', name);
                }
            } catch (error) {
                console.debug('>>> Could not read selected skill:', name, error);
            }
        }

        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - request.data.messages: ${request.data.messages.length}`, request.data.messages, 'log', sender?.tab?.id);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - request.data`, request.data);

        var response;
        var body;
        var responseText;
        var responseMessage;
        var reqOpt = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
        };
        try {
            await throwIfRequestCancelled(controller, tabId);
            navigationSession = createNavigationSession(tabId, controller.signal);
            let rejectedToolRounds = 0;
            while(true) {
                await throwIfRequestCancelled(controller, tabId);
                const offeredToolNames = getOfferedToolNames(request.data.tools);
                request.data.messages = enforceSystemRoleBoundary(request.data.messages, systemInstructions);
                reqOpt.body = JSON.stringify(request.data);
                response = await fetch(url, reqOpt);
                if (request.data.stream && response.ok) {
                    const streamedResponse = await consumeStreamResponse(
                        response,
                        sender?.tab?.id,
                        laiOptions?.debug ?? false,
                        controller.signal,
                        requestId,
                        async (payload) => {
                            streamState.content += payload.contentDelta || '';
                            streamState.thinking += payload.thinkingDelta || '';
                            streamState.model = payload.model || streamState.model;
                            // seq advances once per message that changes the visible
                            // accumulated text; debug-only raw chunks must not create gaps.
                            if (payload.contentDelta || payload.thinkingDelta) {
                                streamState.seq += 1;
                            }
                            await streamRequestState?.checkpoint(streamState);
                            return streamState.seq;
                        }
                    );
                    responseText = streamedResponse.responseText;
                    body = streamedResponse.body;
                } else {
                    responseText = await response.clone().text();
                    body = await response.json();
                }
                await throwIfRequestCancelled(controller, tabId);
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response received.`, responseText);
                responseMessage = normaliseModelReplyMessage(body?.message);
                console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response as JSON`, body);
                request.data.messages.push(responseMessage);
                await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response received.`, { "responseText": responseText, "body": body }, 'log', sender?.tab?.id);
                if (response.status > 299) { throw new Error(`${response.status}: ${response.statusText} - ${body?.error || 'No response error provided...'}`); }

                const requestedTools = body?.message?.tool_calls ?? [];
                if(requestedTools.length < 1){  break;  }

                let sessionUpdatedWithTools = false;
                let rejectedInRound = 0;

                for (let i = 0, l = requestedTools.length; i < l; i++) {
                    const tool = requestedTools[i];
                    const toolNamesUsed = tool?.function?.name ?? "";
                    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - requested tools`, toolNamesUsed);
                    await throwIfRequestCancelled(controller, tabId);

                    const rejection = getToolCallRejection(tool, offeredToolNames, laiOptions.toolFunc);
                    if (rejection) {
                        rejectedInRound++;
                        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Tool call ${JSON.stringify(toolNamesUsed)} rejected: ${rejection}`);
                        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Tool call ${JSON.stringify(toolNamesUsed)} rejected: ${rejection}`, null, 'warn', sender?.tab?.id);
                        request.data.messages.push({ role: 'tool', tool_name: String(toolNamesUsed), content: getRejectedToolCallMessage(toolNamesUsed, rejection) });
                        continue;
                    }

                    const toolData = await resolveToolCalls(tool, laiOptions.toolFunc, sender?.tab, activeSession?.id, navigationSession, offeredToolNames);
                    await throwIfRequestCancelled(controller, tabId);
                    const newMessages = { role: 'tool', tool_name: toolNamesUsed, content: toolData }
                    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - resolved tool call`, newMessages);
                    request.data.messages.push(newMessages);
                    activeSession.messages.push(newMessages);
                    sessionUpdatedWithTools = true;

                    if (toolNamesUsed !== 'read_skill') {
                        try {
                            await backgroundMemory.storeToolCallEmbedding(
                                activeSession.id,
                                sender?.tab?.id,
                                turnNumber,
                                toolNamesUsed,
                                toolData
                            );
                        } catch (embeddingError) {
                            console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to store tool call embedding:`, embeddingError);
                        }
                    }
                }

                if (sessionUpdatedWithTools) {
                    await throwIfRequestCancelled(controller, tabId);
                    if (!await saveSession(activeSession)) { throw new Error(sessionSaveFailedMessage); }
                    // delete request.data.tools;
                }

                // A model that only asks for tools it was not given would otherwise loop for ever.
                rejectedToolRounds = rejectedInRound === requestedTools.length ? rejectedToolRounds + 1 : 0;
                if (rejectedToolRounds >= MAX_REJECTED_TOOL_ROUNDS) {
                    throw new Error(`The model kept requesting tools that were rejected (${MAX_REJECTED_TOOL_ROUNDS} rounds in a row); none of them were executed.`);
                }
            };

            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response after tools as JSON`, body);
            await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - final response received.`, { "responseText": responseText, "body": body }, 'log', sender?.tab?.id);

            await updateUIStatusBar(`Final response received...`, sender?.tab);
            await checkResponseTextAndBody({sender, responseText, body});

            await throwIfRequestCancelled(controller, tabId);
            const historyMessage = sanitizeAssistantMessageForHistory(responseMessage);
            if (historyMessage) {
                activeSession.messages.push(historyMessage);
            }
            delete activeSession.attachments;
            if (!await saveSession(activeSession)) { throw new Error(sessionSaveFailedMessage); }
            await throwIfRequestCancelled(controller, tabId);

            const assistantResponse = responseMessage?.content || '';

            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - About to store turn: sessionId=${activeSession.id}, turn=${turnNumber}, userInputLength=${userInput?.length}, responseLength=${assistantResponse?.length}`);
            try {
                await backgroundMemory.storeTurnWithEmbeddings(
                    activeSession.id,
                    sender?.tab?.id,
                    turnNumber,
                    userInput,
                    assistantResponse
                );
            } catch (memoryError) {
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to store turn in memory:`, memoryError);
            }

            console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response body message`);
            logDiagnostic('warn', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response body message detail`, body?.message);
            await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response body message`, body?.message, 'info', sender?.tab?.id);
            // Only send response to frontend if it has content or tool calls
            // Thinking-only responses are logged in worker console but not displayed
            // const hasContent = typeof body?.message?.content === 'string' && body.message.content.trim().length > 0;
            // const hasToolCalls = Array.isArray(body?.message?.tool_calls) && body.message.tool_calls.length > 0;
            // const hasThinkingOnly = typeof body?.message?.thinking === 'string' && body.message.thinking.trim().length > 0 && !hasContent && !hasToolCalls;

            // if (hasThinkingOnly) {
            //     await updateUIStatusBar(`Thinking completed, awaiting response...`, sender?.tab);
            //     await chrome.tabs.sendMessage(sender?.tab?.id, { action: "streamEnd" });
            // } else {
                if (request.data.stream) {
                    streamState.status = 'complete';
                    await streamRequestState?.checkpoint(streamState, true);
                    const delivery = await handleStreamEnd(body, sender?.tab?.id, responseText, laiOptions?.debug ?? false, requestId, sender?.tab);
                    if (wasTerminalMessageDelivered(delivery, requestId)) {
                        await streamRequestState?.remove(requestId);
                    }
                } else {
                    await handleResponse(body, sender?.tab?.id, requestId, sender?.tab);
                }
            // }

            // The answer has already been delivered here, so cancellation only skips the title instead of aborting the stream.
            const cancelledAfterAnswer = await throwIfRequestCancelled(controller, tabId).then(() => false, () => true);
            if (!cancelledAfterAnswer && turnNumber === 1 && !activeSession?.titleGenerated && !activeSession?.titleManual) {
                await generateAndUpdateSessionTitle(cleanedUserInput, activeSession.id, sender.tab);
            }
        }
        catch (e) {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - error`, e);
            logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - request/response detail`, {
                response,
                requestData: request?.data,
                responseText
            });
            // abort(reason) rejects a pending fetch or reader.read() with the bare reason
            // string, which carries no AbortError name.
            if (controller.signal.aborted && e?.name !== 'AbortError') {
                e = new DOMException(typeof e === 'string' ? e : (e?.message || 'The operation was aborted.'), 'AbortError');
            }
            if (e.name === 'AbortError') {
                if (streamState) {
                    streamState.status = 'aborted';
                    await streamRequestState?.checkpoint(streamState, true);
                }
                const delivery = await sendStreamAbort(sender?.tab?.id, requestId);
                if (wasTerminalMessageDelivered(delivery, requestId)) {
                    await streamRequestState?.remove(requestId);
                }
                return { "status": "aborted", "message": e.message };
            } else {
                if (streamState) {
                    streamState.status = 'error';
                    streamState.error = e.message;
                    await streamRequestState?.checkpoint(streamState, true);
                }
                const delivery = await sendStreamError(sender?.tab?.id, requestId, e);
                if (wasTerminalMessageDelivered(delivery, requestId)) {
                    await streamRequestState?.remove(requestId);
                }
                await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error: ${e.message}`, e, 'error', sender?.tab?.id);

                return { "status": "error", "message": e.message };
            }
        }

        return { "status": "success", "message": "Request sent. Awaiting response." };
    }
    catch (e) {
        if (e?.name !== 'AbortError') { throw e; }
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Request cancelled during setup`, e.message);
        if (streamState) {
            streamState.status = 'aborted';
            await streamRequestState?.checkpoint(streamState, true);
        }
        const delivery = await sendStreamAbort(sender?.tab?.id, requestId);
        if (wasTerminalMessageDelivered(delivery, requestId)) {
            await streamRequestState?.remove(requestId);
        }
        return { "status": "aborted", "message": e.message };
    }
    finally {
        if (navigationSession) { await disposeNavigationSession(navigationSession); }
        liveStreamStates.delete(requestId);
        unregisterRequestController(tabId, controller);
    }
}

function getVisibleSessionMessages(messages = []) {
    if (!Array.isArray(messages)) { return []; }

    return messages.filter(msg => {
        if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) { return false; }
        if (!msg.content || msg.content.trim() === '') { return false; }
        if (msg.tool_calls) { return false; }
        if (msg.content.startsWith('[PAGE CONTENT]:')) { return false; }
        if (msg.content.startsWith('[ATTACHMENT ')) { return false; }
        if (msg.content.startsWith('[ATTACHMENTS]:')) { return false; }
        return true;
    });
}

async function checkResponseTextAndBody(params){
    const {sender, responseText, body} = params;
    if(body?.message?.tool_calls){
        await updateUIStatusBar(`Response tool call received...`, sender?.tab);
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response tool call received`, null, 'log', sender?.tab?.id);
        return;
    }

    const assistantMessageText = getAssistantMessageText(body?.message);
    if(assistantMessageText.length > 0){
        const responseType = body?.message?.content?.trim()?.length > 0 ? 'content' : 'thinking';
        await updateUIStatusBar(`Response ${responseType} received...`, sender?.tab);
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response ${responseType} received`, null, 'log', sender?.tab?.id);
        return;
    }

    const o = {"message": `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Empty response received. Full body:`,
        "hasMessage": !!body?.message,
        "hasContent": !!body?.message?.content,
        "hasThinking": !!body?.message?.thinking,
        "hasToolCalls": !!body?.message?.tool_calls,
        "messageRole": body?.message?.role,
        "rawBody": body,
        "responseText": responseText
    };
    await dumpInFrontConsole(o.message, o, 'log', sender?.tab?.id);
    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${o.message}`);
    logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Empty response detail`, o);
    throw new Error(o.message);
}

async function fetchExtResponse(url, options, resentWithoutTools = true, tab) {
    if (!url || !options.method) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Invalid fetchExtResponse parameters: missing ${!url ? 'URL' : 'method'}`);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Invalid fetchExtResponse detail`, {
            url,
            optionsMethod: options?.method,
            options,
            resentWithoutTools,
            tabId: tab?.id
        });
        throw new Error('Either URL or request options are empty or missing!');
    }
    let requestBody;
    try {
        const response = await fetch(url, options);
        if (response.status < 300 || !resentWithoutTools) { return response; }

        const body = await response.clone().json();
        const toolsUnsupported = (body?.error || '').toLowerCase().includes("does not support tools");
        if (toolsUnsupported && options.body) {
            requestBody = JSON.parse(options.body);
            await updateUIStatusBar(`${requestBody.model || 'This model'} does not support tools. It will try without them.`, tab);
            delete requestBody.tools;
            delete requestBody.tool_choice;
            requestBody.messages.push({ role: "tool", content: "Briefly inform the user that you do not support tool usage or web searches. Provide the best answer based solely on your existing knowledge." })
            options.body = JSON.stringify(requestBody);
            return fetchExtResponse(url, options, false, tab);
        }

        return response;
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - External call to ${url} failed!`, error);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - External call to ${url} detail`, options);
        throw error;
    }
}

async function convertFileToText(fileAsB64) {
    const laiOptions = await getLaiOptions();

    if (!fileAsB64) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Invalid file provided`);
        return '';
    }

    let urlStr = laiOptions.tika?.trim();
    let url = null;
    if(urlStr && URL.canParse(urlStr)) {  url = URL.parse(urlStr);  }
    if (!url) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Missing file conversion endpoint: tika`);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Missing file conversion endpoint detail`, laiOptions);
        await showUIMessage('Missing document converter endpoint!', 'error');
        return '';
    }

    const binaryFile = Uint8Array.from(atob(fileAsB64), c => c.charCodeAt(0));

    const options = {
        method: "PUT",
        headers: {
            "Content-Type": "application/octet-stream",
            'Accept': 'text/plain'
        },
        body: binaryFile
    };

    try {
        const response = await fetch(url, options);
        if (!response.ok) {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error: Network response was not ok (${response.status}: ${response.statusText})`);
            return '';
        }
        const res = typeof response === 'string' ? response : (typeof response.text === 'function' ? await response.text() : '');
        return res;
    } catch (e) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error fetching text from file: ${e.message}`, e);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - File conversion detail`, { fileAsB64 });
        return '';
    }
}

async function getLaiOptions() {
    const defaults = {
        "openPanelOnLoad": false,
        "aiUrl": "",
        "aiModel": "",
        "embedUrl": "",
        "embeddingModel": "",
        "closeOnClickOut": true,
        "closeOnCopy": false,
        "closeOnSendTo": true,
        "showEmbeddedButton": false,
        "loadHistoryOnStart": false,
        "systemInstructions": 'You are a helpful assistant.',
        "personalInfo": '',
        "debug": false,
        "allowNavigation": false,
        "decisionModelEnabled": false,
        "decisionModelUrl": '',
        "decisionModel": 'clef:27b-cloud'
    };

    try {
        const obj = await getOptions();
        const laiOptions = Object.assign({}, defaults, obj ?? {});
        return laiOptions;
    } catch (e) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e);
    }
}

async function showUIMessage(message, type = '', tab) {
    if (!tab) { tab = await getCurrentTab(); }
    if (!/^http/i.test(tab?.url)) { return; }
    try {
        await chrome.tabs.sendMessage(tab?.id, { "action": "showMessage", message: message, messageType: type }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`[${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
    }
}

async function updateUIStatusBar(message, tab) {
    if (!tab) { tab = await getCurrentTab(); }
    if (!/^http/i.test(tab?.url)) {
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - The action is not possible in this tab`, tab);
        return;
    }
    try {
        await chrome.tabs.sendMessage(tab?.id, { "action": "updateStatusbar", message: message }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`[${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${error.message}`, error);
    }
}

async function dumpInFrontConsole(message, obj, type = 'log', tabId) {
    try {
        if (!tabId) {
            const tab = await getCurrentTab();
            if (!/^http/i.test(tab?.url)) {
                console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - The action is not possible in this tab`, tab);
                return;
            }
            tabId = tab?.id;
            if (!tabId) {
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to get tabId`, tab);
                return;
            }
        }
        // The summary stays available with debugging off; only the payload is held back.
        const serialisedObj = isDebugEnabled() ? JSON.stringify(obj ?? {}) : '';
        await chrome.tabs.sendMessage(tabId, { "action": "dumpInConsole", message: message, obj: serialisedObj, type: type }, { frameId: 0 });
        if (chrome.runtime.lastError) { throw new Error(`[${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${error.message}`, error);
    }
}

async function getCurrentTab() {
    let queryOptions = { active: true, lastFocusedWindow: true };
    let [tab] = await chrome.tabs.query(queryOptions);

    return tab;
}

function validateModelEndpoint(urlVal = '') {
    if (!urlVal) {
        return { code: 'missing-endpoint', notify: true, message: 'No API endpoint found!' };
    }

    let parsed = null;
    try { parsed = new URL(urlVal); } catch (error) { parsed = null; }
    if (!parsed || !/^https?:$/.test(parsed.protocol)) {
        return { code: 'invalid-endpoint', notify: true, message: `Invalid API endpoint - ${urlVal}!` };
    }

    if (urlVal.indexOf('/api/') < 0) {
        return { code: 'invalid-endpoint', notify: false, message: `Invalid API endpoint - ${urlVal}! It must include /api/.` };
    }

    return null;
}

async function getModels(forceRefresh = false, refreshCloud = false, endpoint = '') {
    const urlVal = endpoint || (await getLaiOptions())?.aiUrl;
    const invalid = validateModelEndpoint(urlVal);
    if (invalid) {
        if (!endpoint && invalid.notify) { await showUIMessage(invalid.message, 'error'); }
        return { status: 'error', code: invalid.code, message: invalid.message };
    }

    try {
        const catalogue = await getModelCatalogue(urlVal, forceRefresh, true, refreshCloud);
        return {
            "status": "success",
            "models": catalogue?.models || [],
            "groups": catalogue?.groups || { local: [], cloud: [] },
            "errors": catalogue?.errors || {},
            "cloudCatalogueFallbackSource": catalogue?.cloudCatalogueFallbackSource || ''
        };
    } catch (e) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e);
        return { "status": "error", "code": "unreachable", "message": `Failed to load models from ${urlVal} - ${e.message}` };
    }
}

function isOllamaVersionSupported(version, minimum = '0.40.6') {
    const parse = value => String(value || '').match(/^\d+(?:\.\d+)*/)?.[0]?.split('.').map(Number) || [];
    const actual = parse(version);
    const required = parse(minimum);
    if (!actual.length || !required.length) { return false; }
    for (let index = 0; index < Math.max(actual.length, required.length); index++) {
        const difference = (actual[index] || 0) - (required[index] || 0);
        if (difference !== 0) { return difference > 0; }
    }
    return true;
}

function filterDecisionModels(models = []) {
    const names = new Set();
    return models.reduce((decisionModels, model) => {
        const name = model?.resolvedModelName || model?.name;
        const supportsDecision = Array.isArray(model?.capabilities)
            && model.capabilities.some(capability => String(capability).toLowerCase() === 'decision');
        if (!name || !supportsDecision || names.has(name)) { return decisionModels; }
        names.add(name);
        decisionModels.push({ ...model, name });
        return decisionModels;
    }, []);
}

async function getDecisionModels(forceRefresh = false, endpoint = '', decisionModelUrl = '') {
    const laiOptions = await getLaiOptions();
    const originCandidate = decisionModelUrl || endpoint || laiOptions?.decisionModelUrl || laiOptions?.aiUrl;
    let origin;
    try { origin = new URL(originCandidate).origin; }
    catch (error) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - No valid endpoint for decision models`, error);
        return { status: 'unreachable' };
    }

    let versionResponse;
    try { versionResponse = await fetch(new URL('/api/version', origin)); }
    catch (error) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Decision-model version request failed`, error);
        return { status: 'unreachable' };
    }
    if (!versionResponse.ok) { return { status: 'unreachable' }; }

    const version = (await versionResponse.json())?.version;
    if (!isOllamaVersionSupported(version)) { return { status: 'unsupported', version }; }

    const modelsResponse = await getModels(forceRefresh, forceRefresh, endpoint);
    if (modelsResponse?.status !== 'success') { return { status: 'unreachable' }; }
    const models = Array.isArray(modelsResponse.models) ? modelsResponse.models : [];
    const details = await Promise.all(models.map(async model => {
        try { return await getModelInfo(model?.name, false, endpoint); }
        catch (error) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to inspect ${model?.name}`, error);
            return null;
        }
    }));
    return {
        status: 'success',
        models: filterDecisionModels(models.map((model, index) => ({
            ...model,
            resolvedModelName: details[index]?.resolvedModelName,
            capabilities: details[index]?.capabilities
        })))
    };
}

function tryReloadExtension() {
    try {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - trying to reload`);
        chrome.runtime.reload();
    } catch (err) {
        if (chrome.runtime.lastError) { console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error:`, chrome.runtime.lastError); }
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
    }
}

async function storeImageHandler(base64, filename, mimeType, sessionId) {
    const session = await getSessionForRequest(sessionId);
    if (!session?.id) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - storeImage request without a session id; refusing to pick another session.`);
        return { status: 'error', message: missingSessionMessage };
    }

    const imageId = crypto.randomUUID();
    const imageData = {
        id: imageId,
        base64: base64,
        thumbnail: null,
        filename: filename,
        mimeType: mimeType || 'image/jpeg',
        addedAt: Date.now()
    };

    await sessionRepository.storeImage(session.id, imageData);

    return { status: 'success', imageId };
}

async function prepareModels(modelName, remove = false, tab) {
    let response;
    const laiOptions = await getLaiOptions();
    const chatUrl = laiOptions?.aiUrl;
    if (!chatUrl) {
        const msg = 'Missing API endpoint — cannot load/unload model';
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg}`, null, 'error', tab?.id);
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg}`);
        return { status: 500, statusText: msg, ok: false };
    }
    const resolvedModelName = await resolveModelNameForRequest(modelName, true, tab);
    const data = { "model": resolvedModelName, "messages": [] };
    if (remove) { data["keep_alive"] = 0; }
    try {
        response = await fetch(chatUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
    } catch (err) {
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err, "error", tab?.id);
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        return { status: 500, statusText: err.message || 'Failed to prepare model', ok: false };
    }

    if (response) {
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${resolvedModelName} ${remove ? 'un' : ''}loaded successfully.`, response, "log", tab?.id);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response`, response);
    }
    return { status: response.status, statusText: response.statusText, ok: response.ok };
}


/////////// other helpers ///////////

async function getModelInfo(modelName, forceRefresh = false, endpoint = '') {
    if (!modelName) { modelName = await getAiModel(); }
    const apiUrl = endpoint || await getAiUrl();
    if (!apiUrl) {
        return { model: modelName, error: 'Missing API endpoint' };
    }

    try {
        return await getModelInfoFromApi(apiUrl, modelName, forceRefresh);
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        return { model: modelName, error: err.message };
    }
}

async function resolveModelNameForRequest(modelName, forceRefresh = false, tab = null) {
    if (!modelName) { return null; }

    const modelData = await getModelInfo(modelName, forceRefresh);
    if (modelData?.error) {
        throw new Error(modelData.error);
    }

    const resolvedModelName = modelData?.resolvedModelName || modelName;
    if (resolvedModelName !== modelName) {
        const msg = `Resolved model ${modelName} -> ${resolvedModelName}`;
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg}`);
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${msg}`, null, 'debug', tab?.id);
    }

    return resolvedModelName;
}

async function modelCanUseTools(modelName, tab) {
    if (!modelName) { return false; }
    let modelData;

    try {
        modelData = await getModelInfo(modelName);
        if (modelData?.error) { throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - ${modelData?.error ?? "Error!"}`); }
        const canUseTools = (modelData?.capabilities || [])?.some(el => el?.toLowerCase() === 'tools');
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - The model ${modelName} ${canUseTools ? '' : 'does not '}support tools.`, null, 'log', tab?.id);
        await updateUIStatusBar(`${modelName} ${canUseTools ? '' : 'does not '}support tools.`, tab);
        return canUseTools;
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err, modelData);
        return false;
    }
}

async function getAiModel() {
    const laiOptions = await getOptions();
    const model = laiOptions?.aiModel;
    return model && model.trim() ? model : null;
}

async function getTitleGenerator() {
    const laiOptions = await getOptions();
    const model = laiOptions?.titleGeneratorModel;
    return model && model.trim() ? model : null;
}

async function generateAndUpdateSessionTitle(text, sessionId, tab) {
    if (!sessionId) { return false; }
    const titleSeed = await generateSessionTitle(text, tab);
    if (!titleSeed) { return false; }
    return queueSessionMutation(async () => {
        const sessions = await getAllSessions();
        const sessionIndex = sessions.findIndex(session => session?.id === sessionId);
        if (sessionIndex < 0) { return false; }

        const session = sessions[sessionIndex];
        if (session?.titleManual) { return false; }

        sessions[sessionIndex] = {
            ...session,
            title: titleSeed,
            titleGenerated: true
        };
        return await setAllSessions(sessions);
    });
}

function normaliseGeneratedTitle(rawTitle = '') {
    if (!rawTitle) { return null; }

    const lines = `${rawTitle}`
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
    const candidate = (lines[0] || rawTitle || '')
        .replace(/^title\s*:\s*/i, '')
        .replace(/[`"'“”‘’]/g, ' ')
        .replace(/[^a-z0-9\s-]/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const words = candidate
        .split(/\s+/)
        .map(word => word.trim())
        .filter(Boolean)
        .slice(0, 5);

    if (words.length < 1) { return null; }

    return words.join(' ');
}

function stripReasoningFromContent(content = '') {
    const text = `${content || ''}`;
    const lastClosingTag = text.lastIndexOf('</think>');
    if (lastClosingTag >= 0) { return text.slice(lastClosingTag + '</think>'.length); }
    if (text.includes('<think>')) { return ''; }
    return text;
}

async function generateSessionTitle(text, tab) {
    if (!text || text === '') { return null; }
    let url = await getAiUrl();
    let model = await getTitleGenerator() ?? await getAiModel();
    if (!model) {   return null;   }
    model = await resolveModelNameForRequest(model, false, tab);
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${model} model will be used for generating the Session title`);
    await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${model} model will be used for generating the Session title`, null, 'debug', tab?.id);

    url = new URL(url);
    url = `${url.protocol}//${url.host}/api/chat`;
    let jsonPrompt = {
        "model": model,
        "stream": false,
        "options": {
            "temperature": 0.1,
            "top_p": 0.2,
            "repeat_penalty": 1.15,
            "presence_penalty": 0.0,
            "num_predict": 512
        },
        "messages": [
            {
                "role": "user",
                "content": `Write a concise session title for the following first user prompt.

Rules:
- respond with one line only
- use plain words only
- no punctuation
- no quotes
- no labels
- maximum 5 words
- capture the main topic, not an instruction verb

First user prompt:
${`${text}`.replace(/\s+/g, ' ').trim()}
`
            }
        ]
    };

    if (await modelCanThink(model)) { jsonPrompt["think"] = false; }

    let res;
    let data;
    let title;
    try {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - prompt`, {url, jsonPrompt});
        res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(jsonPrompt)
        });
        data = await res.json();
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response`, data);
        await dumpInFrontConsole(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response`, data, 'debug', tab?.id);
        if (data?.done_reason === 'length') {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Session title generation reached the output limit for ${model}`);
            return null;
        }
        title = normaliseGeneratedTitle(stripReasoningFromContent(data?.message?.content || ''));
        if(!title)  {  return null;  }
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - title: ${title}`);
        return title;
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Title generation detail`, { res, data, title });
        return null;
    }
}

async function modelCanThink(modelName = '') {
    if (!modelName) { return false; }

    try {
        const modelData = await getModelInfo(modelName);
        if (modelData?.error) {
            throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - ${modelData?.error ?? "Error!"}`);
        }
        const canThink = (modelData?.capabilities || [])?.some(el => el?.toLowerCase() === 'thinking');
        return canThink;
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        return false;
    }
}

async function validateModelInfoCache() {
    try {
        const laiOptions = await getOptions();
        const currentModel = laiOptions?.aiModel;
        const aiUrl = laiOptions?.aiUrl;

        if (!currentModel || !aiUrl) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - No active model configured`);
            return;
        }

        const cached = await getCachedModelInfo(aiUrl, currentModel);

        if (!cached?.modelName) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Missing cached model info for ${currentModel}. Refreshing cache...`);
            await getModelInfo(currentModel);
        } else {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Model info cache is valid for ${currentModel}`);
        }
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to validate model cache:`, err);
    }
}

async function refreshModelCatalogueCache(forceRefresh = false) {
    try {
        const laiOptions = await getOptions();
        const aiUrl = laiOptions?.aiUrl;
        if (!aiUrl) { return null; }

        return await getModelCatalogue(aiUrl, forceRefresh, false);
    } catch (error) {
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to refresh model catalogue cache`, error);
        return null;
    }
}

async function getPromptTools() {
    try {
        const commands = await chrome.storage.local.get([storageToolsKey]);
        const externalTools = commands[storageToolsKey] || [];

        return [...INTERNAL_TOOL_DEFINITIONS, ...externalTools]
            .filter(tool => tool?.function?.name !== 'read_skill');
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        return [];
    }
}
