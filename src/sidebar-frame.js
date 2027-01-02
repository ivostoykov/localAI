let sidebarChannel;
let sidebarTabId;
let streamQueue = Promise.resolve();
let sidebarGeneration = 0;
let sidebarDraft;
let sidebarVisibility;
let sidebarReconnector;

async function getMyTabId() {
    return sidebarTabId;
}

function getShadowRoot() { return document; }
function getRootElement() { return document.getElementById('laiSidebar'); }
function getSideBar() { return getRootElement(); }

async function applySidebarState(state) {
    const sidebar = getSideBar();
    if (!sidebar) { return; }

    if (sidebarVisibility) {
        if (state.open) { void sidebarVisibility.enable(); } else { sidebarVisibility.disable(); }
    }
    if (sidebar.classList.contains('active') === state.open) { return; }

    const revision = ++panelViewRevision;
    sidebar.classList.toggle('active', state.open);
    sidebar.hidden = !state.open;
    if (!state.open) {
        stopSidebarSpeech();
        userScrolled = false;
        clearChatHistoryUI();
        hideSessionDeleteConfirm();
    }
    await reportTabBinding({ panelOpen: state.open });
    if (state.open && revision === panelViewRevision) {
        if (state.restoreHistory !== false) {
            await restoreTabSessionFromBackground();
            await sidebarDraft?.load();
        }
        if (revision === panelViewRevision) {
            const prompt = sidebar.querySelector('#laiUserInput');
            adjustHeight(prompt);
            prompt?.focus();
        }
    }
}

function showSidebarConnectionFailure() {
    getSideBar().hidden = true;
    clearChatHistoryUI();
    document.getElementById('sidebarFailure').hidden = false;
}

function processSidebarRequest(action, payload) {
    switch (action) {
        case 'hostState': return applySidebarState(payload);
        case 'dismissMenus':
            closeQuickPromptListMenu();
            closeSessionListOnOutsideClick();
            return closeAllDropDownRibbonMenus();
        case 'speechUpdate': return updateSidebarSpeech(payload);
        case 'catchUp':
            return payload.restore ? restoreTabSessionFromBackground() : catchUpActiveSessionFromStorage();
        case 'streamData':
        case 'streamEnd':
        case 'streamAbort':
        case 'streamError': {
            const delivery = streamQueue.then(() => messageProcessor({ ...payload, action }));
            streamQueue = delivery.catch(console.error);
            return delivery;
        }
        case 'activePageSelection':
        case 'inserSelectedInPrompt':
        case 'explainSelection':
        case 'activePageContent':
        case 'attachElement':
        case 'attachCroppedContextMenuImage':
        case 'showMessage':
        case 'updateStatusbar':
        case 'dumpInConsole':
            return messageProcessor({ ...payload, action });
        default: throw new Error('Unknown sidebar operation.');
    }
}

function guardSidebarAction(action, label) {
    if (!sidebarVisibility) {
        action();
        return true;
    }
    return sidebarVisibility.guard(action, label);
}

// Precondition form for handlers that keep their body: shows the blocked message
// and returns false when the sidebar is not fully visible.
function sidebarActionAllowed(label) {
    return guardSidebarAction(() => true, label);
}

async function clearSidebarDraft() {
    await sidebarDraft?.clear();
}

function connectSidebarPort() {
    const generation = ++sidebarGeneration;
    const port = chrome.runtime.connect({ name: 'localai-sidebar' });
    const channel = createSidebarChannel(port, processSidebarRequest, () => {
        if (generation !== sidebarGeneration) { return; }
        sidebarChannel = undefined;
        void sidebarReconnector?.schedule();
    });
    sidebarChannel = channel;
    return channel;
}

async function connectAndSynchronise({ initial }) {
    const channel = connectSidebarPort();
    if (initial) {
        await getAiUserCommands();
        await initSidebar(Date.now() + 3000);
    } else {
        await restoreTabSessionFromBackground({ reconnect: true });
    }
    await applySidebarState(await channel.request('getHostState'));
    await applySidebarState(await channel.request('ready'));
    await sidebarDraft?.load();
    sidebarReconnector?.reset();
}

function installSidebarListeners() {
    chrome.storage.onChanged.addListener(reconcileActiveSessionWithStorage);
    chrome.storage.onChanged.addListener(onModelOptionsChanged);
    chrome.storage.onChanged.addListener(onSessionsStorageChanged);
    chrome.storage.onChanged.addListener(onComposerSkillsChanged);
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'session' || !changes || !Object.hasOwn(changes, 'mcpServersChanged')) { return; }
        if (typeof refreshMcpServersControl === 'function') { void refreshMcpServersControl(); }
    });
    void loadComposerSkills();

    installSidebarEscape();

    document.addEventListener('input', event => {
        if (event.target?.id !== 'laiUserInput') { return; }
        void sidebarDraft?.save(event.target.value);
    });

    document.addEventListener('laiActiveSessionChanged', () => {
        clearSelectedSkills();
        hideSessionDeleteConfirm();
        void sidebarDraft?.switchSession();
        void renderSessionNameLabel();
        if (typeof refreshMcpServersControl === 'function') { void refreshMcpServersControl(); }
    });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && typeof refreshMcpServersControl === 'function') {
            void refreshMcpServersControl();
        }
    });

    window.addEventListener('focus', () => {
        if (typeof refreshMcpServersControl === 'function') { void refreshMcpServersControl(); }
    });

    window.addEventListener('pagehide', () => {
        stopSidebarSpeech();
        void sidebarDraft?.flush();
    });

    void renderSessionNameLabel();
}

function installSidebarEscape() {
    let consumed = false;
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented) { return; }
        if (!event.repeat) { consumed = false; }
        const abort = document.getElementById('laiAbort');
        if (!consumed && (!abort || abort.classList.contains('invisible'))) { return; }

        event.preventDefault();
        event.stopPropagation();
        if (consumed) { return; }
        consumed = true;
        if (!onSuggestionBoxKeyDown(event)) { abort.click(); }
    }, true);

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !sidebarChannel) { return; }
        void sidebarChannel.request('escape').then(applySidebarState).catch(console.debug);
    });
}

async function startSidebarFrame() {
    const confirmation = await chrome.runtime.sendMessage({ action: 'confirmSidebarFrame' });
    if (!confirmation?.ok || !Number.isInteger(confirmation.tabId)) {
        showSidebarConnectionFailure();
        return;
    }

    sidebarTabId = confirmation.tabId;
    sidebarDraft = createSidebarDraftController({ tabId: sidebarTabId, onLoad: adjustHeight });
    sidebarVisibility = createSidebarVisibilityController({
        getRoot: () => document.getElementById('laiSidebar'),
        showMessage: (message, type) => showMessage(message, type),
        requestReport: payload => sidebarChannel?.request('reportVisibilityBlock', payload)
    });
    sidebarReconnector = createSidebarReconnector({
        isConfirmed: async () => {
            const status = await chrome.runtime.sendMessage({ action: 'isSidebarFrameConfirmed' });
            return status?.confirmed === true;
        },
        connect: () => connectAndSynchronise({ initial: false }),
        onFailed: showSidebarConnectionFailure
    });

    await connectAndSynchronise({ initial: true });
    installSidebarListeners();
}

startSidebarFrame().catch(error => {
    console.debug('Local AI sidebar could not start.', error);
    showSidebarConnectionFailure();
});
