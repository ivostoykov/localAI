let activeStreamRequestId = null;
let activeStreamSeq = 0;
let streamResyncInFlight = false;
let sessionCatchUpInFlight = false;
let lastAutoScrollTop = null;
let chatStartScrollTop = null;
const pendingScrollArrowUpdates = new WeakMap();
const ignoredForeignRequestIds = new Set();
const selectedSkillNames = new Set();
let composerSkills = [];
let composerScripts = [];
let composerScriptsRequest = 0;
let composerSuggestionsDismissed = false;

function refreshComposerScriptSuggestions() {
    const input = getShadowRoot()?.activeElement;
    if (input?.id !== 'laiUserInput') { return; }
    const trigger = laiGetActiveTrigger(input);
    if (trigger?.type === 'script' || trigger?.type === '!') {
        laiUpdateSuggestions(input, true);
    }
}

async function loadComposerScripts() {
    const request = ++composerScriptsRequest;
    try {
        const response = await chrome.runtime.sendMessage({ action: 'listUserScripts' });
        if (response?.error) { throw new Error(response.error); }
        if (request !== composerScriptsRequest) { return; }
        composerScripts = Array.isArray(response?.scripts) ? response.scripts : [];
    } catch (error) {
        if (request !== composerScriptsRequest) { return; }
        composerScripts = [];
        console.warn('Failed to load scripts for the composer.', error);
    }
    refreshComposerScriptSuggestions();
}
let attachedRecipeResultId = null;
const rateLinkFirefoxUrl = 'https://addons.mozilla.org/en-GB/firefox/addon/local-ai-helper/';
const rateLinkChromiumUrl = 'https://chromewebstore.google.com/detail/local-ai-helper/mplpnjanhjddepeecpmjbglbiccdhnfp';
const starLinkUrl = 'https://github.com/ivostoykov/localAI/';
const exampleScriptsUrl = 'https://github.com/ivostoykov/localAI-scripts';
const feedbackCardStorageKey = 'laiFeedbackCard';
const feedbackCardSuppressionMs = 7 * 24 * 60 * 60 * 1000;
const feedbackCardSessions = new Set();

function feedbackCardUrls(runtimeManifest = manifest) {
    const isFirefox = !!runtimeManifest?.browser_specific_settings?.gecko;
    return {
        rate: isFirefox ? rateLinkFirefoxUrl : rateLinkChromiumUrl,
        star: starLinkUrl,
        scripts: exampleScriptsUrl
    };
}

function showPanelCard(title, content) {
    const list = getShadowRoot()?.querySelector('#laiChatMessageList');
    if (!list) {
        console.debug('Cannot display the card. Chat list unavailable.', title);
        showMessage('The chat list is unavailable.', 'error');
        return;
    }
    const card = document.createElement('section');
    card.className = 'lai-panel-card';
    card.setAttribute('aria-label', title);
    const heading = document.createElement('strong');
    heading.textContent = title;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.title = 'Close';
    close.setAttribute('aria-label', `Close ${title}`);
    close.addEventListener('click', event => {
        event.stopPropagation();
        card.remove();
    });
    card.append(heading, close, content);
    list.querySelector('.lai-panel-card')?.remove();
    list.append(card);
    list.scrollTop = list.scrollHeight;
}

function showMessages(limit = 50, errorsOnly = false) {
    const messages = errorsOnly ? sidebarMessages.filter(entry => entry.type === 'error') : sidebarMessages;
    const content = document.createElement('div');
    content.className = 'lai-message-log';
    for (const { time, type, text } of messages.slice(-limit).reverse()) {
        const row = document.createElement('p');
        row.textContent = `${time.toLocaleTimeString()} · ${type} · ${text}`;
        content.append(row);
    }
    if (!messages.length) content.textContent = errorsOnly ? 'No errors recorded.' : 'No messages recorded.';
    showPanelCard(errorsOnly ? 'Errors' : 'Messages', content);
}

function buildFeedbackCard() {
    const card = document.createElement('section');
    card.className = 'lai-feedback-card';
    card.setAttribute('aria-label', 'Feedback');

    const question = document.createElement('span');
    question.textContent = 'Finding LocalAI useful?';

    const urls = feedbackCardUrls(manifest);
    const link = (href, text) => {
        const anchor = document.createElement('a');
        anchor.href = href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.textContent = text;
        return anchor;
    };
    const rateLink = link(urls.rate, 'Rate this extension');
    const starLink = link(urls.star, 'Star on GitHub');
    const scriptsLink = link(urls.scripts, 'Example scripts');

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', 'Dismiss feedback card');
    dismiss.title = 'Dismiss';
    dismiss.addEventListener('click', () => {
        card.remove();
        void suppressFeedbackCardForSevenDays();
    });

    const follow = () => {
        card.remove();
        void markFeedbackCardPermanent();
    };
    for (const anchor of [rateLink, starLink]) {
        anchor.addEventListener('click', e => { if (e.button === 0) { follow(); } });
        anchor.addEventListener('auxclick', e => { if (e.button === 1) { follow(); } });
    }

    card.append(question, rateLink, starLink, scriptsLink, dismiss);
    return card;
}

async function markFeedbackCardPermanent() {
    try {
        await chrome.storage.local.set({ [feedbackCardStorageKey]: true });
    } catch (error) {
        console.warn('Failed to save the feedback card preference.', error);
    }
}

async function suppressFeedbackCardForSevenDays() {
    try {
        const stored = await chrome.storage.local.get(feedbackCardStorageKey);
        if (stored?.[feedbackCardStorageKey] === true) { return; }
        await chrome.storage.local.set({ [feedbackCardStorageKey]: Date.now() + feedbackCardSuppressionMs });
    } catch (error) {
        console.warn('Failed to save the feedback card preference.', error);
    }
}

async function isFeedbackCardSuppressed() {
    const stored = await chrome.storage.local.get(feedbackCardStorageKey);
    const value = stored?.[feedbackCardStorageKey];
    return value === true || (typeof value === 'number' && value > Date.now());
}

async function maybeShowFeedbackCard(recipient, response = {}) {
    if (response?.action !== 'streamEnd') { return; }
    const finalResponse = parseFinalStreamResponse(response);
    if (!finalResponse || !isVisibleSessionMessage({ ...finalResponse.message, role: 'assistant' })) { return; }
    if (typeof getActiveSessionId !== 'function' || typeof getActiveSessionById !== 'function') { return; }
    if (!chrome?.storage?.local?.get || !chrome?.storage?.local?.set) { return; }
    const sessionId = await getActiveSessionId();
    if (!sessionId || feedbackCardSessions.has(sessionId)) { return; }
    const viewRevision = panelViewRevision;
    if (await getActiveSessionId() !== sessionId) { return; }
    const session = await getActiveSessionById(sessionId);
    if (await getActiveSessionId() !== sessionId || panelViewRevision !== viewRevision) { return; }
    if (!session) { return; }
    const assistantCount = getVisibleSessionMessages(session.messages).filter(message => message.role === 'assistant').length;
    if (assistantCount !== 3 || feedbackCardSessions.has(sessionId)) { return; }
    feedbackCardSessions.add(sessionId);
    let suppressed = false;
    try { suppressed = await isFeedbackCardSuppressed(); }
    catch (error) { console.warn('Failed to read the feedback card preference.', error); }
    if (await getActiveSessionId() !== sessionId || panelViewRevision !== viewRevision) { return; }
    if (suppressed) { return; }
    const shadowRoot = getShadowRoot();
    const messageList = shadowRoot?.querySelector('#laiChatMessageList');
    const replyCard = recipient?.closest?.('.lai-chat-history');
    if (!messageList || !replyCard || replyCard.parentElement !== messageList || !replyCard.contains(recipient)) { return; }
    if (messageList.querySelector('.lai-feedback-card')) { return; }
    replyCard.after(buildFeedbackCard());
    scrollChatHistoryContainer();
}

function initRibbonWithRetry(deadline) {
    if (deadline < Date.now()) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - initRibbon timed out`);
        return;
    }

    if (typeof initRibbon !== 'function') {
        setTimeout(() => initRibbonWithRetry(deadline), 1000);
        return;
    }

    initRibbon();
}

async function initSidebar(deadline) {
    const laiOptions = await getOptions();
    if (!chrome.runtime.id) { chrome.runtime.reload(); }
    const root = getRootElement();

    const retryInterval = 1000;
    let shadowRoot = getShadowRoot();

    while (!shadowRoot && Date.now() < deadline) {
        const timeLeft = deadline - Date.now();
        await new Promise(resolve => setTimeout(resolve, Math.min(retryInterval, timeLeft)));
        shadowRoot = getShadowRoot();
    }

    if (!shadowRoot) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - shadowRoot not available after timeout`);
        return;
    }

    shadowRoot.querySelector('#feedbackMessage').addEventListener('click', e => {
        e.stopPropagation();
        const path = e.composedPath();
        const feedbackMessage = path.find(el => el?.id === 'feedbackMessage');
        if (!feedbackMessage) {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - feedbackMessage not found`, {path, e});
            return;
        }
        feedbackMessage.replaceChildren();
        feedbackMessage.classList.remove('feedback-message-active')
    });

    void loadComposerScripts();
    shadowRoot.getElementById('sessionScriptLog')?.addEventListener('click', async () => {
        const sessionId = await getActiveSessionId();
        const runs = (await userScriptLibrary.log()).filter(row => row.sessionId === sessionId);
        const dialog = document.getElementById('sessionScriptDialog');
        dialog.querySelector('pre').textContent = runs.length ? JSON.stringify(runs, null, 2) : 'No runs yet.';
        dialog.showModal();
    });

    shadowRoot.addEventListener('click', closeAllDropDownRibbonMenus);
    shadowRoot.addEventListener('click', closeQuickPromptListMenu);

    const ribbon = getRibbon();
    if (!ribbon) { console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Main ribbon not found!`, ribbon); }
    ribbon?.querySelector('.temp-range-wrapper')?.addEventListener('click', modifiersClicked, true);


    const userInput = shadowRoot.getElementById('laiUserInput');
    if (!userInput) { console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Main ribbon not found!`, userInput); }
    userInput?.addEventListener('keydown', async e => await onPromptTextAreaKeyDown(e), false);
    userInput?.addEventListener('input', e => {
        adjustHeight(e.target);
        laiUpdateSuggestions(e.target);
    });
    document.defaultView?.addEventListener('resize', () => adjustHeight(userInput));
    userInput?.addEventListener('click', userInputClicked);
    userInput?.addEventListener('click', e => laiUpdateSuggestions(e.target));
    userInput?.addEventListener('focus', async e => {
        void loadComposerScripts();
        await userInputFocused(e);
    });
    userInput?.addEventListener('blur', userInputBlurred, { capture: false });
    userInput?.addEventListener('paste', async e => await onImagePaste(e));

    const userAreaContainer = shadowRoot.querySelector('.lai-user-area');
    const libraryBtn = userAreaContainer.querySelector('#libraryBtn');
    libraryBtn?.addEventListener('mousedown', e => e.preventDefault());
    libraryBtn?.addEventListener('click', libraryBtnClicked);
    const quickPromptBtn = userAreaContainer.querySelector('#quickPromptBtn');
    quickPromptBtn?.addEventListener('mousedown', e => e.preventDefault());
    quickPromptBtn?.addEventListener('click', quickPromptClicked);
    userAreaContainer.querySelector('#eraserBtn')?.addEventListener('mousedown', e => eraseUserInputArea(e));
    userAreaContainer.querySelector('#debugBtn')?.addEventListener('mousedown', async e => await debugBtnClicked(e));
    userAreaContainer.querySelector('#pageFilterBtn')?.addEventListener('mousedown', async e => await pageFilterBtnClicked(e));
    userAreaContainer?.addEventListener('mouseenter', showUserInputRibbon);
    userAreaContainer?.addEventListener('mouseleave', hideUserInputRibbon);
    initDebugBtn(Date.now() + 180000, userAreaContainer.querySelector('#debugBtn'));
    initPageFilterBtn(Date.now() + 180000);

    if (root) {
        root.addEventListener('dragenter', onUserInputDragEnter);
        root.addEventListener('dragleave', onUserInputDragLeave);
        root.addEventListener('dragover', function (e) {
            e.preventDefault();
            return false;
        });
        root.addEventListener('drop', async e => await onUserInputFileDropped(e));
    }

    initUsage(shadowRoot.querySelector('#laiUsage'));
    initRibbonWithRetry(Date.now() + 30000);

    const laiChatMessageList = shadowRoot.getElementById('laiChatMessageList');
    laiChatMessageList.dataset.watermark = `${manifest?.name ?? ''} - ${manifest.version}`;
    laiChatMessageList.addEventListener('click', hidePopups, false);
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(() => scheduleChatScrollArrows(laiChatMessageList, { measureAll: true })).observe(laiChatMessageList);
    }
    laiChatMessageList.addEventListener('renderComplete', e => scheduleChatCardMeasurement(e.target));
    laiChatMessageList.addEventListener('scroll', (e) => {
        scheduleChatScrollArrows(laiChatMessageList);
        const { scrollHeight, scrollTop, clientHeight } = laiChatMessageList;
        const fromBottom = scrollHeight - scrollTop - clientHeight;
        if (scrollTop !== chatStartScrollTop) {
            chatStartScrollTop = null;
            if (fromBottom <= 10) {
                userScrolled = false;
            } else if (lastAutoScrollTop === null || scrollTop < lastAutoScrollTop - 1) {
                userScrolled = true;
            }
        }
        const chatList = e.target;
        const itemRibbon = chatList.querySelector('.lai-action-icons:not(.lai-action-icons-hidden)');
        if (!itemRibbon) { return; }

        const elChatHist = itemRibbon.parentElement;
        const elChatHistRect = elChatHist.getBoundingClientRect();
        const chatListRect = chatList.getBoundingClientRect();
        const offset = elChatHistRect.top - chatListRect.top;
        positionClippedUserRibbon(elChatHist, itemRibbon, offset < 0);

        if (offset < 0) {
            itemRibbon.style.position = 'fixed';
            itemRibbon.style.top = `${chatListRect.top}px`;
            itemRibbon.style.bottom = '';
        } else {
            itemRibbon.style.position = 'absolute';
            itemRibbon.style.top = `-${itemRibbon.getBoundingClientRect().height}px`;
            itemRibbon.style.bottom = '';
        }
    });

    const micContainer = shadowRoot.querySelector('.mic-container');
    if (micContainer) {
        micContainer.addEventListener('click', micClicked);
        micContainer.querySelectorAll('img.mic').forEach(laiSetImg);
        void updateSpeechAvailability(micContainer);
    }

    shadowRoot.querySelectorAll('.user-input-ribbon img').forEach(img => laiSetImg(img));

    laiSetImg(shadowRoot.querySelector('#spinner'));

    setModelNameLabel({ "model": laiOptions.aiModel });
};

function initDebugBtn(timeout, el){
    if(!chrome.runtime?.id) { return;  }
    if(timeout < Date.now()) {  return; }
    if(typeof debugBtnInit !== 'function') {
        setTimeout(() => initDebugBtn(timeout, el), 1000);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - debug btn init pending`, {remain: (Math.abs(timeout - Date.now())), fun: (typeof debugBtnInit), el});
        return;
    }
    debugBtnInit(el);
}

function initPageFilterBtn(timeout){
    if(!chrome.runtime?.id) { return;  }
    if(timeout < Date.now()) {  return; }
    if(typeof pageFilterBtnInit !== 'function') {
        setTimeout(() => pageFilterBtnInit(timeout), 1000);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - debug btn init pending`, {remain: (Math.abs(timeout - Date.now())), fun: (typeof pageFilterBtnInit)});
        return;
    }
    pageFilterBtnInit();
}

function getCurrentSystemInstructions() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return ''; }
    return shadowRoot.querySelector('#laiSysIntructInput')?.value || '';
}

async function createNewSessionClicked(e, shadowRoot) {
    shadowRoot.getElementById('laiChatMessageList').replaceChildren();
    const userInput = shadowRoot.getElementById('laiUserInput')
    clearSelectedSkills();
    if (userInput) {
        userInput.value = '';
        adjustHeight(userInput);
        userInput.focus();
    } else {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ['laiUserInput'] element not found!`, userInput);
    }
    await deleteActiveSessionId();
    await reportTabBinding({ sessionId: null });
    showMessage('New session created.', 'success');
}

async function onCloseSidebarClick(e, shadowRoot) {
    await laiSwapSidebarWithButton(true);
}

async function recycleActiveSession(e, shadowRoot) {
    if (!shadowRoot) { shadowRoot = getShadowRoot(); }
    if (!shadowRoot) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - recycleActiveSession: extension DOM not found.`);
        showMessage('The session controls are not available.', 'error');
        return false;
    }
    const storedSession = await getStoredSession();
    if (!storedSession) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - recycleActiveSession: no stored session to delete.`);
        showMessage('No session to delete.');
        return false;
    }
    const deleted = await deleteActiveSession();
    if (!deleted) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - recycleActiveSession: stored session ${storedSession.id} could not be deleted.`, { sessionId: storedSession.id });
        showMessage('Failed to delete the session.', 'error');
        return false;
    }
    await reportTabBinding({ sessionId: null });
    showMessage("Active session deleted.", "success");
    clearChatHistoryUI();
    await createNewSessionClicked(e, shadowRoot);
    return true;
}

async function recycleAllSessions(e, shadowRoot) {
    if (!shadowRoot) { shadowRoot = getShadowRoot(); }
    try {
        await Promise.all([
            removeLocalStorageObject(activeSessionKey),
            deleteActiveSessionId(),
            removeLocalStorageObject(allSessionsStorageKey),
            // chrome.storage.sync.remove(activeSessionKey),
            clearAllMemory()
        ]);
        await reportTabBinding({ sessionId: null });
        showMessage('Session history deleted.', 'success');
        // await createNewSessionClicked(e, shadowRoot); // no need of new session; this also clears the user input
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${error.message}`, error);
        showMessage(error.message, 'error');
    }
}

function laiShowSystemInstructions(e) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const sysIntructContainer = shadowRoot.getElementById('laiSysIntructContainer');
    const sysIntructInput = sysIntructContainer.querySelector('#laiSysIntructInput');
    sysIntructContainer?.classList.toggle('active');
    if (sysIntructContainer?.classList.contains('active')) {
        sysIntructInput?.focus();
    }
}

async function loadComposerSkills() {
    const previous = composerSkills;
    try {
        const skills = await createSkillLibrary().list();
        if (composerSkills === previous) { composerSkills = skills; }
    } catch (error) {
        console.debug('Failed to load Skills for the composer.', error);
    }
}

function onComposerSkillsChanged(changes, areaName) {
    if (areaName === 'local' && (changes?.scripts || changes?.scriptsEnabled)) void loadComposerScripts();
    if (areaName !== 'local' || !changes?.[storageSkillsKey]) { return; }
    const input = getShadowRoot()?.activeElement;
    composerSkills = changes[storageSkillsKey].newValue ?? [];
    if (input?.id === 'laiUserInput' && laiGetActiveTrigger(input)?.type === '$') {
        laiUpdateSuggestions(input);
    }
}

function clearSelectedSkills() {
    selectedSkillNames.clear();
}

function retainSelectedSkills(text) {
    if (!selectedSkillNames.size) { return; }
    const namesInPrompt = new Set(
        Array.from(text.matchAll(/(?:^|\s)\$([a-z0-9-]+)(?![\w-]|[.,]\d)/gi), match => match[1].toLowerCase())
    );
    for (const name of selectedSkillNames) {
        if (!namesInPrompt.has(name)) { selectedSkillNames.delete(name); }
    }
}

function laiGetActiveTrigger(textarea) {
    const cursor = textarea.selectionStart;
    const textBeforeCursor = textarea.value.substring(0, cursor);
    const scriptCommand = textBeforeCursor.match(/^\s*\/script\s+([\s\S]*)$/);
    if (scriptCommand) {
        const name = scriptCommand[1];
        if (!/^!?[A-Za-z0-9_-]*$/.test(name)) { return null; }
        return { type: 'script', filter: name.replace(/^!/, ''), replaceLength: name.length };
    }

    const lineStart = textBeforeCursor.lastIndexOf('\n') + 1;
    const lineBeforeCursor = textBeforeCursor.substring(lineStart);

    const slashMatch = lineBeforeCursor.match(/(^|(?<=\s))\/(\w*)$/);
    if (slashMatch) {
        return { type: '/', filter: slashMatch[2] };
    }

    const scriptMatch = lineBeforeCursor.match(/(?:^|\s)!([A-Za-z0-9_-]*)$/);
    if (scriptMatch) return { type: '!', filter: scriptMatch[1] };

    const skillMatch = lineBeforeCursor.match(/(?:^|(?<=\s))\$([a-z0-9-]*)$/i);
    if (skillMatch) {
        return { type: '$', filter: skillMatch[1] };
    }

    return null;
}

function laiInsertSuggestionSuffix(suffix, replaceLength = 0) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const textarea = shadowRoot.getElementById('laiUserInput');
    const cursor = textarea.selectionStart;
    textarea.setRangeText(suffix, cursor - replaceLength, cursor, 'end');
    adjustHeight(textarea);
    textarea.focus();
    laiHideSuggestions();
}

function laiShowSuggestions(trigger) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const suggestionBox = shadowRoot.getElementById('laiSuggestionBox');
    suggestionBox.innerHTML = '';

    let items = [];

    if (trigger.type === 'script' || trigger.type === '!') {
        items = composerScripts.filter(s => s.name.startsWith(trigger.filter))
            .map(s => ({
                label: trigger.type === 'script' ? s.name : '!' + s.name,
                description: s.description,
                suffix: (trigger.type === 'script' ? s.name : s.name.slice(trigger.filter.length)) + ' '
            }));
    } else if (trigger.type === '$') {
        const filter = trigger.filter.toLowerCase();
        const matches = [];
        for (const { name, description } of composerSkills) {
            const normalisedName = name.toLowerCase();
            const prefix = normalisedName.startsWith(filter);
            if (prefix || normalisedName.includes(filter) || description.toLowerCase().includes(filter)) {
                matches.push({
                    label: `$${name}`,
                    description: description.replace(/\s+/g, ' ').trim(),
                    skillName: name,
                    prefix
                });
            }
        }
        items = matches.sort((a, b) => Number(b.prefix) - Number(a.prefix));
    } else {
        const filter = (trigger.filter ?? '').toLowerCase();
        const predefinedCount = userPredefinedCmd.length;
        const allCmds = [...userPredefinedCmd, ...aiUserCommands];
        items = allCmds
            .map((cmd, index) => ({
                cmd,
                shadowed: index >= predefinedCount ? getShadowedCommandSuffix(cmd.commandName) : ''
            }))
            .filter(({ cmd }) => cmd.commandName.toLowerCase().startsWith(filter))
            .map(({ cmd, shadowed }) => ({
                label: `/${cmd.commandName}`,
                description: `${cmd.commandDescription ?? ''}${shadowed}`,
                suffix: cmd.commandName.substring(filter.length)
            }));
    }

    if (items.length === 0) {
        laiHideSuggestions();
        return;
    }

    items.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'lai-suggestion-item';
        if (idx === 0) { row.classList.add('active'); }
        const labelEl = document.createElement('span');
        labelEl.className = 'lai-suggestion-label';
        labelEl.textContent = item.label;
        const descEl = document.createElement('span');
        descEl.className = 'lai-suggestion-desc';
        descEl.textContent = item.description;
        row.appendChild(labelEl);
        row.appendChild(descEl);
        if (item.skillName) {
            row.dataset.skillName = item.skillName;
            row.dataset.filter = trigger.filter;
        } else {
            row.dataset.suffix = item.suffix;
            if (trigger.replaceLength) { row.dataset.replaceLength = trigger.replaceLength; }
        }
        suggestionBox.appendChild(row);
    });

    suggestionBox.classList.remove('invisible');
}

function laiHideSuggestions() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const suggestionBox = shadowRoot.getElementById('laiSuggestionBox');
    suggestionBox.classList.add('invisible');
    suggestionBox.innerHTML = '';
}

function laiMoveSuggestionSelection(direction) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const suggestionBox = shadowRoot.getElementById('laiSuggestionBox');
    const items = Array.from(suggestionBox.querySelectorAll('.lai-suggestion-item'));
    if (items.length === 0) { return; }
    const activeIdx = items.findIndex(el => el.classList.contains('active'));
    items[activeIdx]?.classList.remove('active');
    const nextIdx = (activeIdx + direction + items.length) % items.length;
    items[nextIdx].classList.add('active');
    items[nextIdx].scrollIntoView({ block: 'nearest' });
}

function laiConfirmSuggestion() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return false; }
    const suggestionBox = shadowRoot.getElementById('laiSuggestionBox');
    if (suggestionBox.classList.contains('invisible')) { return false; }
    const active = suggestionBox.querySelector('.lai-suggestion-item.active');
    if (!active) { return false; }
    const { skillName, filter, suffix } = active.dataset;
    if (skillName) {
        const textarea = shadowRoot.getElementById('laiUserInput');
        const trigger = laiGetActiveTrigger(textarea);
        if (trigger?.type !== '$' || trigger.filter !== filter) {
            laiHideSuggestions();
            return false;
        }
        laiInsertSuggestionSuffix(`$${skillName} `, filter.length + 1);
        selectedSkillNames.add(skillName);
        textarea.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    } else {
        laiInsertSuggestionSuffix(suffix, Number(active.dataset.replaceLength ?? 0));
    }
    return true;
}

function laiUpdateSuggestions(textarea, preserveDismissed = false) {
    if (!preserveDismissed) { composerSuggestionsDismissed = false; }
    retainSelectedSkills(textarea.value);
    const trigger = laiGetActiveTrigger(textarea);
    if (!trigger) {
        laiHideSuggestions();
        return;
    }
    if (preserveDismissed && composerSuggestionsDismissed) { return; }
    laiShowSuggestions(trigger);
}

// user input
function onUserInputDragEnter(e) {
    e.stopImmediatePropagation()
    e.preventDefault();

    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const dropzone = shadowRoot.getElementById('dropzone');
    dropzone.classList.remove('invisible');
    setTimeout(() => dropzone.classList.add('hover'), 50);
}

function onUserInputDragLeave(e) {
    e.stopImmediatePropagation()
    e.preventDefault();

    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const dropzone = shadowRoot.getElementById('dropzone');
    dropzone.classList.remove('hover');
    setTimeout(() => dropzone.classList.add('invisible'), 750);
}

function showAttachment(theAttachment) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }

    const attachmentContainer = shadowRoot.querySelector('#attachContainer');
    if (!attachmentContainer.classList.contains('active')) {
        attachmentContainer.classList.add('active');
    }

    const img = createAttachmentImage(theAttachment);
    if (img) {
        attachmentContainer.appendChild(img);
        img.addEventListener('mousedown', e => e.preventDefault());
        img.addEventListener('click', async e => await attachmentImgClicked(e), { capture: true });
        img.addEventListener('keydown', async e => {
            if (e.key !== 'Enter' && e.key !== ' ') { return; }
            e.preventDefault();
            await attachmentImgClicked(e);
        });
    }
}

async function attachmentImgClicked(e) {
    e.preventDefault();
    let el = e.target;
    let attachmentId = el.getAttribute('data-index');
    if (!attachmentId) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Attachment Id not found`);
        console.error(el);
        showMessage('Unable to delete the attachment.', 'error');
        return;
    }

    if (!await deleteAttachment(attachmentId)) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to delete attachment ${attachmentId}`);
        showMessage('Unable to delete the attachment.', 'error');
        return;
    }
    el.remove();
    await attachmentDeleted();
}

function createAttachmentImage(theAttachment) {
    if (!checkExtensionState()) { return; }
    if (theAttachment?.type === 'script') {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'script-chip';
        chip.dataset.index = theAttachment.id;
        chip.textContent = theAttachment.title + ' ×';
        chip.title = 'Remove ' + theAttachment.title + '\n' + theAttachment.content;
        return chip;
    }
    const img = document.createElement('img');
    img.src = chrome.runtime.getURL('img/attachment.svg');
    img.style.cursor = `url('${chrome.runtime.getURL('img/del.svg')}'), auto`;
    img.setAttribute('alt', 'Attachment');
    img.setAttribute('title', theAttachment?.title || `${theAttachment?.content?.split(/\s+/)?.slice(0, 5).join(' ')}...` || 'Noname');
    img.setAttribute('role', 'button');
    img.setAttribute('tabindex', '0');
    img.setAttribute('aria-label', `Delete attachment: ${img.getAttribute('title')}`);
    img.setAttribute('data-index', theAttachment?.id);
    img.classList.add('attached');

    return img;
}

async function attachmentDeleted() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Cannot update attachment ribbon: shadow root missing`);
        return;
    }
    const container = shadowRoot.querySelector('#attachContainer');
    if (!container) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Cannot update attachment ribbon: container missing`);
        return;
    }
    if (container.querySelector('img.attached, .script-chip')) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Attachment icons remain`);
        return;
    }
    container.classList.remove('active');
}

function clearAttachments() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const attachmentContainer = shadowRoot.querySelector('#attachContainer');
    if (!attachmentContainer) { return; }
    attachmentContainer.replaceChildren();
    attachmentContainer.classList.remove('active');
}

function adjustHeight(userInput) {
    if (!userInput?.style) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Prompt unavailable for resizing.`);
    } else if (!document.defaultView?.CSS?.supports('field-sizing', 'content')) {
        userInput.style.height = '';
        if (userInput.value && userInput.getClientRects().length > 0) {
            userInput.style.flexGrow = '0';
            const style = document.defaultView.getComputedStyle(userInput);
            const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
            const maxHeight = style.maxHeight.endsWith('px') ? parseFloat(style.maxHeight) : Infinity;
            userInput.style.height = `${Math.min(userInput.scrollHeight + (borders || 0), maxHeight)}px`;
            userInput.style.flexGrow = '';
        }
    }
}

function userInputClicked(e) {
    hidePopups(e);
}

async function userInputFocused(e) {
    try {
        showUserInputRibbon();

        let attachments = await getAttachments();
        if (attachments.length < 1) { return; }
        clearAttachments();
        attachments.forEach(a => showAttachment(a));
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
    }
}

function showUserInputRibbon() {
    const shadowRoot = getShadowRoot();
    shadowRoot?.querySelector('.user-input-ribbon')?.classList.remove('invisible');
}

function userInputBlurred(e) {
    const path = e.composedPath();
    const area = path.find(el => el.classList?.contains('lai-user-area'));
    area?.querySelector('.statusbar')?.classList.remove('invisible');
    area?.querySelector('.user-input-ribbon')?.classList.add('invisible');
}

function hideUserInputRibbon(e) {
    const shadowRoot = getShadowRoot();
    if (shadowRoot?.activeElement?.id === 'laiUserInput') { return; }

    shadowRoot?.querySelector('.statusbar')?.classList.remove('invisible');
    shadowRoot?.querySelector('.user-input-ribbon')?.classList.add('invisible');
}

function hidePopups(e) {
    const shadowRoot = getShadowRoot();

    shadowRoot?.querySelectorAll('#helpPopup').forEach(el => el.remove());
    shadowRoot?.querySelector('#commandListContainer')?.classList.add('invisible');
}

function onSuggestionBoxKeyDown(e) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return false; }
    const suggestionBox = shadowRoot.getElementById('laiSuggestionBox');
    if (suggestionBox.classList.contains('invisible')) { return false; }

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        laiMoveSuggestionSelection(1);
        return true;
    }
    if (e.key === 'ArrowUp') {
        e.preventDefault();
        laiMoveSuggestionSelection(-1);
        return true;
    }
    const enter = e.key === 'Enter' && e.code !== 'NumpadEnter' && !e.shiftKey;
    if (enter || e.key === 'Tab') {
        if (!laiConfirmSuggestion()) {
            if (!enter) { return false; }
            laiHideSuggestions();
        }
        e.preventDefault();
        return true;
    }
    if (e.key === 'Escape') {
        e.preventDefault();
        composerSuggestionsDismissed = true;
        laiHideSuggestions();
        return true;
    }
    return false;
}

async function onPromptTextAreaKeyDown(e) {
    const elTarget = e.target;
    e.stopImmediatePropagation();
    e.stopPropagation();

    if (onSuggestionBoxKeyDown(e)) { return; }

    if (e.key === 'Enter' && e.code !== 'NumpadEnter' && !e.shiftKey) {
        e.preventDefault();
        laiHideSuggestions();

        const isScript = /(?:^|\s)\/script(?:\s|$)/.test(elTarget.value);
        if ((!isScript && isAskingForHelp(e)) || await checkCommandHandler(elTarget)) {
            retainSelectedSkills(elTarget.value);
            return false;
        }

        const shadowRoot = getShadowRoot();
        if (!shadowRoot) { return; }
        shadowRoot.getElementById('laiSysIntructContainer')?.classList.remove('active');

        if (elTarget?.value?.trim() === '') {
            showMessage('It looks like there is no propt yet.', 'warning');
            return;
        }
        if (typeof sidebarActionAllowed === 'function' && !sidebarActionAllowed('send')) { return; }

        const userInput = elTarget.value.trim();
        retainSelectedSkills(userInput);
        const selectedSkills = [...selectedSkillNames];
        clearSelectedSkills();
        if(!userInput) {
            elTarget.value = '';
            adjustHeight(elTarget);
            elTarget?.blur();
            return;
        }

        userScrolled = false;
        await renderUserPromptCard(userInput);
        await addInputCardToUIChatHistory('', 'ai');

        try {
            shadowRoot?.getElementById('laiAbort')?.classList.remove('invisible');
            shadowRoot?.querySelector('#attachContainer')?.classList.remove('active');
            elTarget?.classList.add('invisible');
            elTarget.value = '';
            adjustHeight(elTarget);
            hideUserInputRibbon(e);
            await queryAI(userInput, selectedSkills);
        } catch (e) {
            laiHandleStreamActions('Request failed');
            showMessage(`ERROR: ${e.message}`, 'error');
        } finally {
            attachedRecipeResultId = null;
            document.dispatchEvent(new CustomEvent('laiPromptSent'));
            clearAttachments();
        }
    }
}

function transformTextInHtml(inputText) {
    const lastChatText = document.createElement('span');
    lastChatText.className = "lai-input-text";

    const lines = inputText?.split(/\n/)?.map(line => document.createTextNode(line)) || [];
    lines.forEach((line, index) => {
        lastChatText.appendChild(line);
        if (index < lines.length - 1) {
            lastChatText.appendChild(document.createElement('br'));
        }
    });

    return lastChatText;
}

function buildElements(elements) {
    if (!elements) { return; }
    if (!Array.isArray(elements)) { elements = [elements]; }
    let fragment = document.createDocumentFragment();

    for (let i = 0; i < elements.length; i++) {
        let el = elements[i];
        let tagName = Object.keys(el)[0];
        let attributes = el[tagName];

        let newElement = document.createElement(tagName);

        for (let attribute in attributes) {
            if (attribute === 'children') {
                newElement.appendChild(buildElements(attributes[attribute]));
            } else {
                newElement.setAttribute(attribute, attributes[attribute]);
            }
        }

        fragment.appendChild(newElement);
    }

    return fragment.childNodes.length === 1 ? fragment.firstChild : fragment;
}

function scheduleChatCardMeasurement(text) {
    const card = text.closest('.lai-chat-history');
    const messageList = card?.closest('#laiChatMessageList');
    if (messageList) { scheduleChatScrollArrows(messageList, { card }); }
}

function scheduleChatScrollArrows(messageList, { card, measureAll = false } = {}) {
    const view = messageList.ownerDocument.defaultView;
    if (!view?.requestAnimationFrame) { return; }

    let pending = pendingScrollArrowUpdates.get(messageList);
    if (!pending) {
        pending = { cards: new Set(), measureAll: false };
        pendingScrollArrowUpdates.set(messageList, pending);
        view.requestAnimationFrame(() => {
            pendingScrollArrowUpdates.delete(messageList);
            updateChatScrollArrows(messageList, pending);
        });
    }

    if (card) { pending.cards.add(card); }
    pending.measureAll ||= measureAll;
}

function updateTallChatCards(messageList, cards) {
    const view = messageList.ownerDocument.defaultView;
    const buttonSize = parseFloat(view.getComputedStyle(messageList).getPropertyValue('--lai-chat-scroll-button-size'));
    if (!(buttonSize > 0)) { return; }

    const heights = [];
    for (const card of cards) {
        if (card.parentElement !== messageList) { continue; }
        const textHeight = card.querySelector('.lai-input-text').getBoundingClientRect().height;
        const authorHeight = card.querySelector('.lai-input-label > span').getBoundingClientRect().height;
        heights.push({ card, tall: textHeight >= 2 * buttonSize + authorHeight });
    }
    for (const { card, tall } of heights) {
        if (card.classList.contains('lai-chat-tall') === tall) { continue; }
        card.classList.toggle('lai-chat-tall', tall);
        const ribbon = card.querySelector('.lai-action-icons');
        if (ribbon.style.position === 'fixed') { positionClippedUserRibbon(card, ribbon, true); }
    }
}

function updateChatScrollArrows(messageList, pending) {
    const cards = messageList.querySelectorAll(':scope > .lai-chat-history');
    if (pending.measureAll || pending.cards.size) {
        updateTallChatCards(messageList, pending.measureAll ? cards : pending.cards);
    }

    const { scrollHeight, scrollTop, clientHeight } = messageList;
    const listTop = messageList.getBoundingClientRect().top + messageList.clientTop;
    // Card tops are ordered, so only measure enough cards to find the clipped prefix.
    let firstUnclipped = 0;
    let end = cards.length;
    while (firstUnclipped < end) {
        const middle = Math.floor((firstUnclipped + end) / 2);
        if (cards[middle].getBoundingClientRect().top < listTop) {
            firstUnclipped = middle + 1;
        } else {
            end = middle;
        }
    }

    messageList.classList.toggle('lai-chat-can-scroll-down', scrollHeight - scrollTop - clientHeight > 1);
    cards.forEach((card, index) => {
        card.classList.toggle('lai-chat-start-clipped', index < firstUnclipped);
    });
}

function positionClippedUserRibbon(card, ribbon, clipped) {
    if (card.classList.contains('lai-user-input')) {
        ribbon.style.left = clipped && card.classList.contains('lai-chat-tall') ? `${card.querySelector('.lai-input-label').getBoundingClientRect().right}px` : '';
    }
}

function buildChatScrollButton(direction, label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `lai-chat-scroll-button lai-chat-scroll-${direction}`;
    button.title = label;
    button.setAttribute('aria-label', label);
    const icon = document.createElement('img');
    icon.src = chrome.runtime.getURL(`img/scroll-${direction}.svg`);
    icon.alt = '';
    button.appendChild(icon);
    button.addEventListener('click', onClick);
    return button;
}

async function addInputCardToUIChatHistory(inputText, type, index = -1) {
    if (!checkExtensionState()) { return; }

    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const messageList = shadowRoot.getElementById('laiChatMessageList');
    const lastChatElement = Object.assign(document.createElement('div'), {
        className: `lai-${type}-input lai-chat-history`
    });

    if (type === 'ai') {
        if (index < 0) { lastChatElement.dataset.laiTransient = ''; }
        shadowRoot.querySelector('#laiPreviousAiInput')?.removeAttribute('id');
        shadowRoot.querySelectorAll("#laiActiveAiInput")?.forEach(el => {
            el?.removeAttribute("id");
        });
    }
    const lastChatlabel = document.createElement('span');
    lastChatlabel.className = 'lai-input-label';
    const author = document.createElement('span');
    author.textContent = type === 'ai' ? 'AI:\u00a0' : 'User:\u00a0';
    lastChatlabel.append(
        buildChatScrollButton('down', 'Scroll to the end', () => {
            chatStartScrollTop = null;
            userScrolled = false;
            scrollChatHistoryContainer();
        }),
        author,
        buildChatScrollButton('up', 'Scroll to the start of this message', () => {
            userScrolled = true;
            const listTop = messageList.getBoundingClientRect().top + messageList.clientTop;
            messageList.scrollTop += lastChatElement.getBoundingClientRect().top - listTop;
            chatStartScrollTop = messageList.scrollTop;
            scheduleChatScrollArrows(messageList);
        })
    );
    const lastChatText = transformTextInHtml(inputText);

    const arrButtons = [
        {
            "button": {
                "type": "button", "class": "lai-chat-item-button", "data-type": "copy", "aria-label": "Copy", "title": "Copy",
                "children": [{ "img": { "src": chrome.runtime.getURL('img/paste.svg'), "alt": "" } }]
            }
        },
        {
            "button": {
                "type": "button", "class": "lai-chat-item-button", "data-type": "increase", "aria-label": "Increase font", "title": "Increase font",
                "children": [{ "img": { "src": chrome.runtime.getURL('img/fontup.svg'), "alt": "" } }]
            }
        },
        {
            "button": {
                "type": "button", "class": "lai-chat-item-button", "data-type": "decrease", "aria-label": "Decrease font", "title": "Decrease font",
                "children": [{ "img": { "src": chrome.runtime.getURL('img/fontdown.svg'), "alt": "" } }]
            }
        }
    ];
    const arrAiButtons = [
        {
            "button": {
                "type": "button", "class": "lai-chat-item-button", "data-type": "copy-md", "aria-label": "Copy as Markdown", "title": "Copy as Markdown",
                "children": [{ "img": { "src": chrome.runtime.getURL('img/copy-md.svg'), "alt": "" } }]
            }
        }
    ];
    const arrEditButton = [{
        "button": {
            "type": "button", "class": "lai-chat-item-button", "data-type": "edit", "data-index": index, "aria-label": "Edit", "title": "Edit",
            "children": [{ "img": { "src": chrome.runtime.getURL('img/edit.svg'), "alt": "" } }]
        }
    }, {
        "button": {
            "type": "button", "class": "lai-chat-item-button", "data-type": "add", "aria-label": "Add this prompt as User Command", "title": "Add this prompt as User Command",
            "children": [{ "img": { "src": chrome.runtime.getURL('img/new.svg'), "alt": "" } }]
        }
    }];

    const actionIconsDiv = document.createElement('div');
    actionIconsDiv.classList.add('lai-action-icons', 'lai-action-icons-hidden');
    actionIconsDiv.appendChild(buildElements(type !== 'ai' ? [...arrButtons, ...arrEditButton] : [arrButtons[0], ...arrAiButtons, ...arrButtons.slice(1)]));
    lastChatElement.appendChild(lastChatlabel)
    lastChatElement.appendChild(lastChatText)
    lastChatElement.appendChild(actionIconsDiv);
    if (messageList && !shadowRoot.getElementById('laiSidebar')?.matches(':not(.active)')) {
        messageList.appendChild(lastChatElement);
        scheduleChatScrollArrows(messageList, { card: lastChatElement });
    }

    if (type === 'ai') {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Created AI placeholder`, {
            index,
            aiCardCount: shadowRoot.querySelectorAll('.lai-ai-input').length,
            chatItemCount: messageList.querySelectorAll('.lai-chat-history').length
        });
    }

    const showActionIcons = () => {
        const el = lastChatElement.querySelector('.lai-action-icons');
        if (!el) return;
        const elChatHistRect = lastChatElement.getBoundingClientRect();
        const chatList = lastChatElement.closest('#laiChatMessageList');
        const chatListRect = chatList.getBoundingClientRect();

        const offset = elChatHistRect.top - chatListRect.top;
        positionClippedUserRibbon(lastChatElement, el, offset < 0);

        el.classList.remove('lai-action-icons-hidden');

        if (offset < 0) {
            el.style.position = 'fixed';
            el.style.top = `${chatListRect.offsetTop}px`;
            el.style.bottom = '';
        } else {
            el.style.position = 'absolute';
            if (lastChatElement === chatList.firstElementChild) {
                el.style.top = `${lastChatElement.offsetHeight - 4}px`;
                el.style.bottom = '';
            } else {
                el.style.top = `-${el.getBoundingClientRect().height}px`;
                el.style.bottom = '';
            }
        }
    };

    const hideActionIcons = () => actionIconsDiv.classList.add('lai-action-icons-hidden');

    lastChatElement.addEventListener('mouseenter', showActionIcons);

    lastChatElement.addEventListener('mouseleave', () => {
        const activeElement = shadowRoot.activeElement || document.activeElement;
        let hasKeyboardFocus = false;
        if (lastChatElement.contains(activeElement)) {
            try {
                hasKeyboardFocus = activeElement.matches(':focus-visible');
            } catch {
                hasKeyboardFocus = true;
            }
        }
        if (!hasKeyboardFocus) { hideActionIcons(); }
    });

    lastChatElement.addEventListener('focusin', e => {
        if (!e.composedPath().includes(lastChatlabel)) { showActionIcons(); }
    });

    lastChatElement.addEventListener('focusout', (e) => {
        if (!lastChatElement.contains(e.relatedTarget)) { hideActionIcons(); }
    });

    lastChatElement.querySelectorAll('.lai-chat-item-button').forEach(el => {
        el.addEventListener('click', async (e) => {
            const action = e.target.closest('.lai-chat-item-button')?.dataset.type;
            if (!action) { return; }
            switch (action) {
                case "add":
                    const thisPromptContainer = e.target.closest('.lai-chat-history');
                    prompt2UserCommand(getUserPromptSource(thisPromptContainer.querySelector('.lai-input-text')));
                    break;
                case 'copy':
                    await copyChatElementContent(e, type);
                    break;
                case 'copy-md':
                    await copyChatElementContentAsMarkdown(e, type);
                    break;
                case 'edit':
                    await editUserInput(e, type);
                    break;
                case "increase":
                case "decrease":
                    adjustFontSize(lastChatElement, action === 'increase' ? 1 : -1);
                    scheduleChatCardMeasurement(lastChatText);
                    break;
                default:
                    break;
            }
        });
    });

    lastChatText.addEventListener('click', function (e) { laiSourceTextClicked(e); });

    if (!userScrolled) {
        messageList.scrollTop = messageList.scrollHeight;
        lastAutoScrollTop = messageList.scrollTop;
    }

    return lastChatText;
}

async function renderUserPromptCard(text, index = -1) {
    const el = await addInputCardToUIChatHistory('', 'user', index);
    if (!el) { return; }
    await parseAndRender(text, el, { streamReply: false });
    setMarkdownSource(el, text);
    return el;
}

function laiShowCopyHint(e, anchor = e.target?.closest('.lai-chat-item-button')) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const hint = shadowRoot.getElementById('laiCopyHint');

    if (!hint) return;

    hint.style.opacity = 0;
    hint.classList.remove('invisible');

    var hintWidth = hint.offsetWidth;
    var viewportWidth = window.innerWidth;

    const hasKeyboardCoordinates = e.detail === 0 || (e.clientX === 0 && e.clientY === 0);
    const buttonRect = hasKeyboardCoordinates ? anchor?.getBoundingClientRect() : null;
    const clientX = buttonRect ? buttonRect.left + (buttonRect.width / 2) : e.clientX;
    const clientY = buttonRect ? buttonRect.bottom : e.clientY;

    // Calculate available space on the left and right
    var spaceOnLeft = clientX;
    var spaceOnRight = viewportWidth - clientX;

    if (spaceOnRight < hintWidth + 20 && spaceOnLeft >= hintWidth + 20) {
        hint.style.right = (viewportWidth - clientX - 20) + 'px';
        hint.style.left = 'auto';
    } else {
        hint.style.left = Math.min(clientX, viewportWidth - hintWidth - 20) + 'px';
        hint.style.right = 'auto';
    }

    hint.style.top = clientY + 'px';

    setTimeout(() => hint.style.opacity = 1, 10);  // Show the hint with a slight delay for opacity transition

    setTimeout(function () {
        hint.style.opacity = 0;
        hint.classList.add('invisible');
    }, 2500);
}

// index in the UI chat list
async function findElementHistoryIndex(el) {
    const shadowRoot = getShadowRoot();
    const chatList = shadowRoot?.querySelector('#laiChatMessageList');
    const cards = Array.from(chatList?.querySelectorAll(':scope > .lai-chat-history:not([data-lai-transient])') ?? []);
    return cards.findIndex(card => card.querySelector('.lai-input-text') === el);
}

function readModelCardText(element) {
    const blocks = Array.from(element.querySelectorAll('.think-block'), block => ({
        block, display: block.style.display, priority: block.style.getPropertyPriority('display')
    }));
    try {
        blocks.forEach(({ block }) => { block.style.display = 'none'; });
        return element.innerText || '';
    } finally {
        blocks.forEach(({ block, display, priority }) => { block.style.setProperty('display', display, priority); });
    }
}

async function copyWithFeedback(text, e, anchor, kind) {
    try {
        await navigator.clipboard.writeText(text);
        laiShowCopyHint(e, anchor);
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to copy ${kind}: ${err.message}`, err);
        showMessage(`Copy failed: ${err.message}`, 'error');
    }
}

async function copyChatElementContent(e, type) {
    const button = e.target?.closest('.lai-chat-item-button');
    const element = e.target?.closest(`.lai-${type}-input`)?.querySelector('.lai-input-text');
    const textContent = type === 'ai' ? readModelCardText(element) : element.innerText || '';
    if (type === 'ai' && !textContent.trim()) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Nothing to copy: this response contains only reasoning.`);
        showMessage('Nothing to copy: this response contains only reasoning.', 'warning');
        return;
    }
    await copyWithFeedback(textContent, e, button, 'text');
}

function setMarkdownSource(element, markdown = '') {
    if (!element) { return; }
    if (typeof markdown === 'string' && markdown.trim()) {
        element._laiMarkdownSource = markdown;
    } else {
        delete element._laiMarkdownSource;
    }
}


function getUserPromptSource(element) {
    if (typeof element?._laiMarkdownSource === 'string' && element._laiMarkdownSource.trim()) {
        return element._laiMarkdownSource;
    }
    return element?.innerText || element?.textContent || '';
}

function getMarkdownSource(element) {
    if (typeof element?._laiMarkdownSource === 'string' && element._laiMarkdownSource.trim()) {
        return element._laiMarkdownSource;
    }

    const rawChunks = element?._laiRawResponse || element?.dataset?.laiRawResponse || '';
    return rawChunks.trim().split('\n')
        .reduce((acc, line) => {
            try {
                const chunk = JSON.parse(line);
                return acc + (chunk?.message?.content || '');
            } catch {
                return acc;
            }
        }, '');
}

async function copyChatElementContentAsMarkdown(e, type) {
    const button = e.target?.closest('.lai-chat-item-button');
    const element = e.target?.closest(`.lai-${type}-input`)?.querySelector('.lai-input-text');
    let markdown = getMarkdownSource(element);
    if (!markdown.trim()) {
        showMessage('Markdown source is not available for this response.', 'warning');
        return;
    }

    markdown = stripTranscriptReasoning(markdown).trim();
    if (!markdown) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Nothing to copy: this response contains only reasoning.`);
        showMessage('Nothing to copy: this response contains only reasoning.', 'warning');
        return;
    }

    await copyWithFeedback(markdown, e, button, 'markdown');
}

async function editUserInput(e, type) {
    const element = e.target?.closest(`.lai-${type}-input`)?.querySelector('.lai-input-text');
    const container = element?.closest('#laiChatMessageList');
    const idx = await findElementHistoryIndex(element);
    if (!container || idx == null || idx < 0) {
        const message = 'Could not find the prompt card to edit.';
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${message}`);
        showMessage(message, 'warning');
        return;
    }

    if (activeStreamRequestId) {
        const message = 'Wait for the reply to finish before editing a prompt.';
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${message}`);
        showMessage(message, 'warning');
        return;
    }

    const currentSession = await getSession(null, false, false);
    const messages = currentSession?.messages ?? [];
    const textContent = getUserPromptSource(element);
    const prompt = getVisibleSessionMessages(messages)[idx];
    const pos = messages.indexOf(prompt);
    if (prompt?.role !== 'user' || prompt.content !== textContent) {
        const message = 'Could not edit this prompt in the saved session.';
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${message}`);
        showMessage(message, 'warning');
        return;
    }

    let cut = pos;
    while (cut > 0 && isSessionContextMessage(messages[cut - 1])) { cut--; }

    try {
        const remaining = messages.slice(0, cut);
        if (getVisibleSessionMessages(remaining).length > 0) {
            const turnNumber = getSessionTurnNumber(remaining);
            const response = await chrome.runtime.sendMessage({
                action: 'truncateSessionMemory',
                sessionId: currentSession.id,
                turnNumber
            });
            if (response?.status !== 'success' ||
                !await setActiveSession({ ...currentSession, messages: remaining })) {
                throw new Error('Could not truncate the saved session.');
            }
            await reportTabBinding({ sessionId: currentSession.id });
        } else {
            const deleted = await deleteActiveSession();
            if (!deleted) { throw new Error('Could not delete the empty session.'); }
            await reportTabBinding({ sessionId: null });
        }
    } catch (error) {
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Could not save the prompt edit.`, error);
        showMessage('Could not save the prompt edit.', 'warning');
        return;
    }

    const userInputField = container.parentElement.querySelector('#laiUserInput');
    clearSelectedSkills();
    userInputField.value = textContent;
    adjustHeight(userInputField);
    const card = element.closest('.lai-chat-history');
    const children = Array.from(container.querySelectorAll('.lai-chat-history'));
    children.slice(children.indexOf(card)).forEach(child => child.remove());
    userInputField.focus();
}

async function laiSourceTextClicked(e) {
    const clickedSourceTitle = e.target.closest('.lai-source-title');
    if (!clickedSourceTitle) { return; }
    const thePre = clickedSourceTitle.closest('pre');
    if (!thePre) { return; }
    const theCode = thePre.cloneNode(true);
    theCode.querySelector('span')?.remove();
    const parser = new DOMParser();
    const parsedEl = parser.parseFromString(theCode.textContent, 'text/html');
    const textToCopy = parsedEl.documentElement.textContent;

    try {
        await navigator.clipboard.writeText(textToCopy);
        clickedSourceTitle.classList.add('copied');
        setTimeout(() => clickedSourceTitle.classList.remove('copied'), 3000);
    } catch (err) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to copy text: ${err.message}`, err);
        showMessage(`Copy failed: ${err.message}`, 'error');
    }
}

let panelViewRevision = 0;

async function laiSwapSidebarWithButton(forceClose = false, restoreHistory = true) {
    await applySidebarState(await sidebarChannel.request('setOpen', { open: !forceClose, restoreHistory }));
}

function laiOnRibbonButtonClick(e) {
    e.stopPropagation();
    e.preventDefault();
    const clickedButton = this || e.target;
    const type = clickedButton.getAttribute('data-type').toLowerCase();
    if (!type) { return; }
    switch (type) {
        default:
            showMessage(`Unknown type ${type}`);
    }
}

async function laiAbortRequest(e) {
    if (checkExtensionState()) {
        try {
            await chrome.runtime.sendMessage({ action: "abortFetch" });
            if (chrome.runtime.lastError) { throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }
        } catch (e) {
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - error: ${e.message}`, e);
        }
    }

    laiHandleStreamActions('Request aborted');
}

async function queryAI(userInput, selectedSkills = []) {
    const laiOptions = await getOptions();
    if (!checkExtensionState()) {
        setTimeout(async () => await laiAbortRequest(), 1000);
        return;
    }

    if (laiOptions.aiUrl.trim() === '') {
        showMessage('Please choose API endpoint');
        laiHandleStreamActions('API endpoint missing');
        return;
    }

    const shadowRoot = getShadowRoot();
    const data = { "userInput": userInput };
    let options = getModelModifiers();
    if (options) { data["options"] = options; }

    if (shadowRoot?.querySelector('#modelThinking')?.classList?.contains('disabled') || false) {
        data["think"] = false;
    }

    // tools could be temporary disabled from the UI regardless of the general options state
    const toolFunctions = !shadowRoot?.querySelector('#toolFunctions')?.classList?.contains('disabled') || false;
    const sysInstruct = getCurrentSystemInstructions();
    // The background creates the session record from this id, serialised with every other tab's writes.
    const sessionId = await getOrCreateActiveSessionId();
    if (!sessionId) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - No session available for this sidebar; request not sent.`);
        showMessage('Failed to start a chat session. Please reload the page and try again.', 'error');
        laiHandleStreamActions('Session unavailable');
        return;
    }
    const requestData = {
        action: "fetchData",
        requestId: crypto.randomUUID(),
        sessionId: sessionId,
        systemInstructions: sysInstruct || '',
        url: laiOptions.aiUrl,
        data: data,
        tools: toolFunctions,
        selectedSkills,
        recipeResultId: attachedRecipeResultId || undefined
    };

    try {
        activeStreamRequestId = requestData.requestId;
        activeStreamSeq = 0;
        streamResyncInFlight = false;
        await reportTabBinding({ sessionId });
        updateStatusBar('Prompt sent to the model, awaiting response...');
        if (typeof clearSidebarDraft === 'function') { await clearSidebarDraft(); }
        const response = await chrome.runtime.sendMessage(requestData);
        if (chrome.runtime.lastError) { throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }

        if (response?.status === 'error' && response?.message) {
            activeStreamRequestId = null;
            showMessage(response.message, 'error');
            throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - Response error: ${response.message}`, response);
        }

    } catch (e) {
        activeStreamRequestId = null;
        if (e.message.indexOf('Extension context invalidated.') > -1) {
            showMessage(`${e.message}. Please reload the page.`, 'warning');
        }
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e);
        laiHandleStreamActions('Request failed');
        resetStatusbar();
    }
}

function laiFinalPreFormat() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const chatList = shadowRoot.getElementById('laiChatMessageList');
    if (!chatList) { return; }

    chatList.querySelectorAll('pre.lai-source').forEach(preElement => {
        const replacedHtml = preElement.innerHTML.replace(/<code class="lai-code">(.*?)<\/code>/g, "'$1'");
        preElement.innerHTML = replacedHtml.replace(/<br\/?>/g, '\n');
    });
}

function laiExtractDataFromResponse(response) {
    const responseJson = response.response;
    try {
        response = JSON.parse(responseJson);
    } catch (err) {
        showMessage(err.message, 'error');
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
        logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error parsing response`, response);
        return '';
    }

    const assistantContent = typeof response?.message?.content === 'string' ? response.message.content : '';
    const thinking = typeof response?.message?.thinking === 'string' ? response.message.thinking.trim() : '';

    const isPersistable = isMessagePersistable(response.message);
    if (!isPersistable && thinking) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Skipping thinking-only response (not persisted)`, { thinkingLength: thinking.length });
        return '';
    }

    let fullContent = assistantContent;
    if (thinking && assistantContent.trim().length > 0) {
        fullContent = `<think>\n${thinking}\n</think>\n\n${assistantContent}`;
    }

    if(!response.model || !response.message || !fullContent){
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Wrong response`);
        logDiagnostic('warn', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Wrong response detail`, response);
    }

    setModelNameLabel(response?.model ?? 'unknown');
    return fullContent || '';
}

function composeStreamingPreviewText({ thinking = '', content = '' } = {}) {
    const blocks = [];
    if ((thinking || '').trim().length > 0) {
        blocks.push(`Thinking...\n${thinking}`);
    }
    if ((content || '').trim().length > 0) {
        blocks.push(content);
    }

    return blocks.join('\n\n');
}

function syncRawResponseAttribute(recipient) {
    if (!recipient) { return; }

    const rawResponse = typeof recipient._laiRawResponse === 'string' ? recipient._laiRawResponse : '';
    if (rawResponse) {
        recipient.setAttribute('data-lai-raw-response', rawResponse);
    } else {
        recipient.removeAttribute('data-lai-raw-response');
    }
}

function appendStreamChunkToRecipient(recipient, response = {}) {
    if (!recipient) { return ''; }

    const contentDelta = typeof response?.contentDelta === 'string' ? response.contentDelta : '';
    const thinkingDelta = typeof response?.thinkingDelta === 'string' ? response.thinkingDelta : '';
    const rawChunk = typeof response?.rawChunk === 'string' ? response.rawChunk : '';
    const accumulatedThinking = `${recipient._laiStreamThinking || ''}${thinkingDelta}`;
    const accumulatedContent = `${recipient._laiStreamContent || ''}${contentDelta}`;

    recipient._laiStreamThinking = accumulatedThinking;
    recipient._laiStreamContent = accumulatedContent;
    if (rawChunk) {
        recipient._laiRawResponse = `${recipient._laiRawResponse || ''}${rawChunk}\n`;
        syncRawResponseAttribute(recipient);
    }

    if (response?.model) {
        setModelNameLabel(response.model);
    }

    recipient.classList.add('lai-stream-live');
    recipient.dataset.status = 'streaming';
    recipient.replaceChildren();
    recipient.textContent = composeStreamingPreviewText({
        thinking: accumulatedThinking,
        content: accumulatedContent
    });
    scheduleChatCardMeasurement(recipient);

    return recipient.textContent || '';
}

function resetStreamTracking(recipient, keepRawResponse = true) {
    if (!recipient) { return; }

    delete recipient._laiStreamThinking;
    delete recipient._laiStreamContent;
    if (!keepRawResponse) {
        delete recipient._laiRawResponse;
    }
    syncRawResponseAttribute(recipient);

    recipient.classList.remove('lai-stream-live');
    delete recipient.dataset.status;
}

function clearStreamingRecipient(recipient, keepRawResponse = true) {
    if (!recipient) { return; }

    recipient.replaceChildren();
    resetStreamTracking(recipient, keepRawResponse);
    scheduleChatCardMeasurement(recipient);
}

function isValidFinalStreamMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) { return false; }

    const { content, thinking, tool_calls } = message;
    if (content !== undefined && typeof content !== 'string') { return false; }
    if (thinking !== undefined && typeof thinking !== 'string') { return false; }
    if (tool_calls !== undefined && !Array.isArray(tool_calls)) { return false; }

    return (content || '').trim().length > 0 || (thinking || '').trim().length > 0;
}

function parseFinalStreamResponse(response = {}) {
    if (typeof response?.response !== 'string' || !response.response) { return null; }

    try {
        const parsed = JSON.parse(response.response);
        if (isValidFinalStreamMessage(parsed?.message)) { return parsed; }
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Final streamed response has no valid message; using streamed content`);
        logDiagnostic('warn', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Final streamed response detail`, parsed);
        return null;
    } catch (err) {
        console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Final streamed response could not be parsed; using streamed content`, err);
        return null;
    }
}

async function finaliseStreamRecipient(recipient, response = {}) {
    if (!recipient) { return; }
    const abortText = response.action === 'streamAbort' ? '... Aborted' : recipient.querySelector('.lai-aborted-text')?.textContent || '';

    if (typeof response?.rawResponse === 'string' && response.rawResponse) {
        recipient._laiRawResponse = response.rawResponse;
        syncRawResponseAttribute(recipient);
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Raw streamed response kept for debug`, {
            rawResponseLength: response.rawResponse.length,
            rawResponse: response.rawResponse
        });
    }

    // A valid thinking-only final response is deliberately not rendered; only a missing,
    // malformed or aborted final falls back to the content streamed so far.
    const finalResponse = parseFinalStreamResponse(response);
    const card = recipient.closest('.lai-chat-history[data-lai-transient]');
    if (card && response.action !== 'streamAbort' && finalResponse &&
        isVisibleSessionMessage({ ...finalResponse.message, role: 'assistant' })) {
        delete card.dataset.laiTransient;
    }

    let finalContent = '';
    let markdownSource = '';
    if (finalResponse) {
        finalContent = laiExtractDataFromResponse(response);
        markdownSource = typeof finalResponse.message.content === 'string' ? finalResponse.message.content : '';
    } else {
        const ac = recipient._laiStreamContent || '';
        const at = recipient._laiStreamThinking || '';
        if (at && ac.trim().length > 0) {
            finalContent = `<think>\n${at}\n</think>\n\n${ac}`;
        } else {
            finalContent = ac || at;
        }
        markdownSource = ac;
    }
    clearStreamingRecipient(recipient, !!recipient._laiRawResponse);
    setMarkdownSource(recipient, finalContent ? markdownSource : '');

    if (!finalContent) {
        if (abortText) {
            laiHandleStreamActions("Stream Aborted", recipient, abortText);
        }
        return;
    }

    try {
        await parseAndRender(finalContent, recipient, {
            ...(getParseAndRenderOptions(recipient) || {}),
            streamReply: false
        });
        if (abortText) {
            laiHandleStreamActions("Stream Aborted", recipient, abortText);
        }
    } catch (error) {
        recipient.textContent = finalContent;
        laiHandleStreamActions("Streaming response render fallback", recipient, abortText);
        throw error;
    }
}

function renderStreamSnapshot(recipient, snapshot = {}) {
    if (!recipient) { return; }
    recipient._laiStreamThinking = '';
    recipient._laiStreamContent = '';
    appendStreamChunkToRecipient(recipient, {
        contentDelta: snapshot.content || '',
        thinkingDelta: snapshot.thinking || '',
        model: snapshot.model
    });
}

async function finaliseActiveStreamFromSnapshot(snapshot) {
    const recipient = laiGetRecipient();
    const requestId = snapshot?.requestId ?? activeStreamRequestId;
    activeStreamRequestId = null;

    if (!snapshot || snapshot.status === 'complete') {
        const sessionId = await getActiveSessionId();
        const session = sessionId ? await getActiveSessionById(sessionId) : null;
        if (session) { await renderSessionHistoryMessages(session, { preserveScroll: true }); }
    } else if (snapshot.status === 'aborted') {
        await finaliseStreamRecipient(recipient, { action: 'streamAbort' });
    } else if (snapshot.status === 'error') {
        renderStreamSnapshot(recipient, snapshot);
        laiHandleStreamActions('Stream Error', recipient);
        if (snapshot.error) { showMessage(snapshot.error, 'error'); }
    }

    resetStreamControls();
    if (requestId) { await acknowledgeTabRequestSnapshot(requestId); }
}

function resetStreamControls() {
    laiHandleStreamActions('Stream controls reset');
    resetStatusbar();
}

async function resyncActiveStreamFromSnapshot() {
    // While the snapshot request is in flight its reply supersedes any chunks that
    // arrive meanwhile, so they are dropped instead of appended past the gap.
    const requestId = activeStreamRequestId;
    streamResyncInFlight = true;
    try {
        const startup = await fetchTabStartupState();
        if (activeStreamRequestId !== requestId) { return; }
        const snapshot = startup?.request ?? null;
        if (snapshot && snapshot.status === 'streaming' && snapshot.requestId === activeStreamRequestId) {
            activeStreamSeq = Number(snapshot.seq) || 0;
            renderStreamSnapshot(laiGetRecipient(), snapshot);
            return;
        }
        await finaliseActiveStreamFromSnapshot(snapshot);
    } finally {
        streamResyncInFlight = false;
    }
}

async function handleStreamDataMessage(response) {
    if (streamResyncInFlight) { return ''; }

    const rootRecipient = laiGetRecipient();
    if (!rootRecipient) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Target element not found!`); }

    const seq = Number(response.seq);
    const hasVisibleDelta = !!((response?.contentDelta || '') || (response?.thinkingDelta || ''));
    if (hasVisibleDelta && Number.isFinite(seq)) {
        if (seq <= activeStreamSeq) {
            // Duplicate visible delta; keep only the raw debug chunk.
            appendStreamChunkToRecipient(rootRecipient, { ...response, contentDelta: '', thinkingDelta: '' });
            return '';
        }
        if (seq > activeStreamSeq + 1) {
            await resyncActiveStreamFromSnapshot();
            return '';
        }
        activeStreamSeq = seq;
    }

    updateStatusBar('Receiving and processing data...');
    const previewText = appendStreamChunkToRecipient(rootRecipient, response);
    if (!previewText) { return ''; }
    scrollChatHistoryContainer({ target: rootRecipient });
    return previewText;
}

function showAdoptedStreamControls() {
    const shadowRoot = getShadowRoot();
    shadowRoot?.getElementById('laiAbort')?.classList.remove('invisible');
    shadowRoot?.getElementById('laiUserInput')?.classList.add('invisible');
    updateStatusBar('Receiving and processing data...');
}

async function openSidebarPanelIfClosed(restoreHistory = true) {
    if (!getSideBar()?.classList.contains('active')) {
        await laiSwapSidebarWithButton(false, restoreHistory);
        if (!getSideBar()?.classList.contains('active')) {
            await laiSwapSidebarWithButton(false, restoreHistory);
        }
    }
}

async function presentTerminalRequestSnapshot(snapshot) {
    if (snapshot.status === 'complete') {
        // The assistant message was saved to the durable session before the complete
        // checkpoint, so the rendered history already contains it; no duplicate card.
        await acknowledgeTabRequestSnapshot(snapshot.requestId);
        return;
    }

    await addInputCardToUIChatHistory('', 'ai');
    const recipient = laiGetRecipient();
    renderStreamSnapshot(recipient, snapshot);
    if (snapshot.status === 'aborted') {
        await finaliseStreamRecipient(recipient, { action: 'streamAbort' });
    } else {
        laiHandleStreamActions('Stream Error', recipient);
        if (snapshot.error) { showMessage(snapshot.error, 'error'); }
    }
    resetStreamControls();
    await acknowledgeTabRequestSnapshot(snapshot.requestId);
}

// A bfcache-restored instance may still hold a session the tab is no longer bound to.
async function unbindStaleTabSession() {
    const hadSession = !!(await getActiveSessionId());
    await deleteActiveSessionId();
    if (hadSession) {
        clearChatHistoryUI();
        clearAttachments();
    }
    resetStreamControls();
}

/**
 * Restores this tab's bound session and reconnects its pending response (#40).
 * Runs once the sidebar UI exists, and again after a bfcache restore (pageshow with
 * event.persisted) so a stale instance cannot show or write an outdated session.
 */
async function restoreTabSessionFromBackground({ reconnect = false } = {}) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }

    const previousRequestId = activeStreamRequestId;
    activeStreamRequestId = null;
    activeStreamSeq = 0;
    streamResyncInFlight = false;

    const previousViewRevision = panelViewRevision;
    const startup = await fetchTabStartupState();
    if (previousViewRevision !== panelViewRevision) { return; }
    const binding = startup?.tab;
    const initialSnapshot = startup?.request ?? null;
    if (!binding?.sessionId) {
        await unbindStaleTabSession();
        return;
    }

    const session = await getActiveSessionById(binding.sessionId);
    if (previousViewRevision !== panelViewRevision) { return; }
    if (!session) {
        await reportTabBinding({ sessionId: null });
        await unbindStaleTabSession();
        return;
    }

    const reconnectingOpenSession = reconnect && getSideBar()?.classList.contains('active') &&
        await getActiveSessionId() === binding.sessionId;
    if (previousViewRevision !== panelViewRevision) { return; }
    await setActiveSessionId(binding.sessionId);
    await reportTabBinding({ sessionId: binding.sessionId });
    if (previousViewRevision !== panelViewRevision) { return; }
    // A bfcache-restored instance can still show the controls of a request that ended
    // while it was frozen; a live request re-enables them on adoption below.
    resetStreamControls();

    if (binding.panelOpen) { await openSidebarPanelIfClosed(false); }
    if (!getSideBar()?.classList.contains('active')) { return; }
    const viewRevision = panelViewRevision;
    clearAttachments();
    session.attachments?.forEach(showAttachment);
    const streaming = initialSnapshot?.status === 'streaming';
    const pendingCards = shadowRoot.querySelectorAll('#laiChatMessageList > .lai-ai-input');
    const pendingCard = reconnectingOpenSession && streaming && previousRequestId === initialSnapshot.requestId
        ? pendingCards[pendingCards.length - 1] ?? null
        : null;
    const terminalReplyNeedsCard = initialSnapshot && !streaming && initialSnapshot.status !== 'complete';
    const canReconcile = reconnectingOpenSession &&
        (pendingCard || (!previousRequestId && !terminalReplyNeedsCard));
    let keptPendingCard = false;
    if (canReconcile) {
        keptPendingCard = await reconcileShownChatTurns(session, viewRevision, pendingCard);
    } else {
        await renderSessionHistoryMessages(session, { preserveScroll: reconnectingOpenSession });
    }
    if (viewRevision !== panelViewRevision) { return; }

    if (streaming) {
        if (!keptPendingCard) { await addInputCardToUIChatHistory('', 'ai'); }
        // A fresh snapshot closes the race with chunks that arrived while history was
        // rendering; the request is adopted synchronously with the reply.
        const fresh = await fetchTabStartupState();
        if (viewRevision !== panelViewRevision) { return; }
        const snapshot = fresh?.request ?? null;
        if (snapshot?.status === 'streaming') {
            ignoredForeignRequestIds.delete(snapshot.requestId);
            activeStreamRequestId = snapshot.requestId;
            activeStreamSeq = Number(snapshot.seq) || 0;
            renderStreamSnapshot(laiGetRecipient(), snapshot);
            showAdoptedStreamControls();
            return;
        }
        await finaliseActiveStreamFromSnapshot(snapshot);
        return;
    }

    if (initialSnapshot) {
        await presentTerminalRequestSnapshot(initialSnapshot);
    }
}

function appendSessionCatchUpSeparator(messageList) {
    const separator = document.createElement('div');
    separator.className = 'lai-session-catch-up-separator';
    separator.setAttribute('role', 'separator');
    separator.textContent = 'Added from another tab';
    messageList.appendChild(separator);
    return separator;
}

// Separators are view-only markers, so only .lai-chat-history cards count as turns.
function getShownChatTurns(messageList, pendingCard) {
    return Array.from(messageList.querySelectorAll('.lai-chat-history')).filter(card => card !== pendingCard).map(card => {
        const textElement = card.querySelector('.lai-input-text');
        if (!textElement) { return { role: null, content: '' }; }
        const isUserTurn = card.classList.contains('lai-user-input');
        return {
            role: isUserTurn ? 'user' : 'assistant',
            content: isUserTurn ? getUserPromptSource(textElement) : getMarkdownSource(textElement)
        };
    });
}

/**
 * Appends the turns the bound session gained in another tab while this sidebar was
 * not in the foreground (#61). A strict prefix of the saved turns is appended under
 * one separator; a mismatch in the common part re-renders the whole history, while
 * turns shown beyond the saved ones are local only (aborted or pending) and stay.
 */
async function catchUpActiveSessionFromStorage() {
    if (!getSideBar()?.classList.contains('active')) { return; }
    const viewRevision = panelViewRevision;
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    if (activeStreamRequestId) { return; }
    if (sessionCatchUpInFlight) { return; }

    sessionCatchUpInFlight = true;
    try {
        const sessionId = await getActiveSessionId();
        if (!sessionId || activeStreamRequestId) { return; }

        const session = await getActiveSessionById(sessionId);
        if (!session || activeStreamRequestId || await getActiveSessionId() !== sessionId) { return; }

        if (viewRevision !== panelViewRevision) { return; }
        await reconcileShownChatTurns(session, viewRevision);
    } finally {
        sessionCatchUpInFlight = false;
    }
}

async function reconcileShownChatTurns(session, viewRevision, pendingCard = null) {
    const messageList = getShadowRoot()?.querySelector('#laiChatMessageList');
    if (!messageList) { return false; }

    const savedTurns = (session.messages ?? [])
        .map((message, index) => ({ message, index }))
        .filter(({ message }) => isRenderableSessionMessage(message));
    const shownTurns = getShownChatTurns(messageList, pendingCard);
    const commonLength = Math.min(shownTurns.length, savedTurns.length);
    const commonMatches = shownTurns.slice(0, commonLength).every((turn, i) =>
        turn.role === savedTurns[i].message.role && turn.content === savedTurns[i].message.content);

    if (!commonMatches || (pendingCard && shownTurns.length < savedTurns.length)) {
        await renderSessionHistoryMessages(session, { preserveScroll: true });
        return false;
    }

    if (shownTurns.length >= savedTurns.length) { return Boolean(pendingCard); }

    const scrollTop = userScrolled ? messageList.scrollTop : null;
    appendSessionCatchUpSeparator(messageList);
    for (const turn of savedTurns.slice(shownTurns.length)) {
        if (activeStreamRequestId || await getActiveSessionId() !== session.id) { return false; }
        if (viewRevision !== panelViewRevision) { return false; }
        await renderSessionHistoryMessage(turn.message, turn.index);
    }
    if (viewRevision === panelViewRevision) {
        if (scrollTop !== null) {
            messageList.scrollTop = scrollTop;
            userScrolled = true;
        } else {
            scrollChatHistoryContainer();
        }
    }
    return false;
}

function createAbortHandler(controller, abortBtn, rootEl) {
    return function abortHandler(event) {
        if (!event.composedPath().includes(abortBtn)) { return; }
        controller.abort();
        rootEl._laiAbortCleanup?.();
        resetStatusbar();
        laiHandleStreamActions("Stream Aborted", rootEl, '... Aborted');
    };
}

function scrollChatHistoryContainer(e) {
    const shadowRoot = getShadowRoot();
    const laiChatMessageList = shadowRoot?.querySelector('#laiChatMessageList');
    if (!laiChatMessageList) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - laiChatMessageList not found!`, laiChatMessageList);
        return;
    }
    scheduleChatScrollArrows(laiChatMessageList);
    if (userScrolled) { return; }
    chatStartScrollTop = null;
    laiChatMessageList.scrollTop = laiChatMessageList.scrollHeight;
    lastAutoScrollTop = laiChatMessageList.scrollTop;
}

function renderCompleteFired(e) {
    scrollChatHistoryContainer(e);
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Render completed`, {
        renderedChildCount: e.target?.childNodes?.length,
        renderedTextLength: e.target?.innerText?.length ?? 0,
        renderedHtmlLength: e.target?.innerHTML?.length ?? 0
    });
    resetStatusbar();
    laiHandleStreamActions("Streaming response ended", e.target);
}

function getParseAndRenderOptions(rootEl) {
    if (!rootEl) { throw new Error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Target element not found!`); }

    rootEl._laiAbortCleanup?.();
    const shadowRoot = getShadowRoot();
    const controller = new AbortController();
    const abortBtn = shadowRoot.getElementById('laiAbort');
    const abortHandler = createAbortHandler(controller, abortBtn, rootEl);
    const cleanup = () => {
        abortBtn?.removeEventListener('click', abortHandler);
        rootEl.removeEventListener('renderComplete', renderCompleteFired);
        rootEl.removeEventListener('rendering', scrollChatHistoryContainer);
        delete rootEl._laiAbortCleanup;
    };

    rootEl._laiAbortCleanup = cleanup;
    rootEl.addEventListener('renderComplete', renderCompleteFired);
    rootEl.addEventListener('rendering', scrollChatHistoryContainer);
    abortBtn?.addEventListener('click', abortHandler);

    return { abortSignal: controller.signal };
}

function getSelectionText(response) {
    const liveSelection = (response?.selection ?? '').trim();
    return cleanSelection(liveSelection || response?.selection || '');
}

function wrapInTextFence(text) {
    const longestBacktickRun = (text.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0);
    const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1));
    return `${fence}text\n${text}\n${fence}\n`;
}

async function messageProcessor(response) {
    if (response.action === 'dumpInConsole') {
        dumpInConsole(response.message, response.obj, response.type);
        return;
    }
    if (response.action === 'attachCroppedContextMenuImage') {
        await attachCroppedContextMenuImage(response.base64);
        return { result: true };
    }
    if (response.action === 'attachElement') {
        const attachment = {
            id: crypto.randomUUID(),
            type: 'snippet',
            content: `SNIPPET START:\n${response.content}\nSNIPPET END`,
            filename: 'Selected Element'
        };
        await addAttachment(attachment);
        showAttachment(attachment);
        showMessage('Element picked up successfully.', 'info');
        updateStatusBar('Selected content added to the context.');
        return { result: true };
    }

    if (response?.action?.startsWith('stream') && response.requestId !== activeStreamRequestId) {
        if (!ignoredForeignRequestIds.has(response.requestId)) {
            ignoredForeignRequestIds.add(response.requestId);
            console.debug(`>>> ${manifest?.name ?? ''} - Ignoring stream message for an inactive request`, {
                action: response.action,
                requestId: response.requestId,
                activeStreamRequestId
            });
        }
        return { requestId: null };
    }

    const shadowRoot = getShadowRoot();
    if (response?.action?.startsWith('stream') && !getSideBar()?.classList.contains('active')) {
        return { requestId: null };
    }

    let recipient;
    // TODO: is this still needed?
    try {
        if (['dumpInConsole'].indexOf(response.action) < 0) {
            recipient = shadowRoot.getElementById('laiActiveAiInput');
            if (!recipient) {
                recipient = Array.from(shadowRoot.querySelectorAll('.lai-ai-input .lai-input-text')).pop();
                recipient?.setAttribute("id", "laiActiveAiInput");
            }
            if (!recipient && response.action.toLowerCase().startsWith('stream')) {
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Dropping stream action because no recipient exists`, {
                    action: response.action,
                    aiCardCount: shadowRoot.querySelectorAll('.lai-ai-input').length,
                    activeRecipientCount: shadowRoot.querySelectorAll('#laiActiveAiInput').length,
                    chatItemCount: shadowRoot.querySelectorAll('.lai-chat-history').length
                });
                return;
            }
        }
    } catch (error) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - restarting: ${restartCounter}`, error, response);
    }

    switch (response.action) {
        case "streamData":

            let streamDataError;
            try {
                await handleStreamDataMessage(response);
            } catch (err) {
                streamDataError = err;
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
                logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - stream message detail`, response);
            }
            break;
        case "streamAbort":
        // falls through to streamEnd to render whatever was received before the abort
        case "streamEnd": {
            let finalised = false;
            try {
                await finaliseStreamRecipient(recipient, response);
                finalised = true;
            } catch (error) {
                console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to finalise streamed response`, error);
                logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to finalise streamed response detail`, response);
                showMessage(`Failed to render the response as markdown - ${error.message}`, 'warning');
            }
            if (finalised && response.action === 'streamEnd') {
                lastReplyTokens = response.replyTokens;
                renderUsage();
                void refreshUsage();
                try {
                    await maybeShowFeedbackCard(recipient, response);
                } catch (error) {
                    console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to check feedback card eligibility`, error);
                }
            }
            activeStreamRequestId = null;
            if (shadowRoot.getElementById('laiUserInput')?.classList.contains('invisible')) {
                laiHandleStreamActions('Reply finished', recipient);
            }
            break;
        }
        case "streamError":
            laiHandleStreamActions("Stream Error", recipient);
            activeStreamRequestId = null;
            break;
        case "activePageSelection":
            const cleanedSelection = getSelectionText(response);
            if (!cleanedSelection) {
                showMessage('Element picked up successfully.', 'info')
                logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Selection is missing or empty!`, response);
                break;
            }

            let newActivePageSelectionAttachment = {
                id: crypto.randomUUID(),
                type: "snippet",
                content: cleanedSelection,
                filename: 'Selected Text',
                sourceUrl: response.url
            };
            await addAttachment(newActivePageSelectionAttachment);
            showAttachment(newActivePageSelectionAttachment);
            showMessage('Selection included.', 'info')
            updateStatusBar('Selected content added to the context.');
            break;
        case "inserSelectedInPrompt":
            const insertedSelection = getSelectionText(response);
            if (!insertedSelection) {
                showMessage('Element picked up successfully.', 'info')
                logDiagnostic('error', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Selection is missing or empty!`, response);
                break;
            }
            const isSidebarActive = getSideBar()?.classList.contains('active');
            if (!isSidebarActive) { await laiSwapSidebarWithButton(); }
            const insertPromptInput = shadowRoot.getElementById('laiUserInput');
            const promptVal = insertPromptInput.value;
            if (promptVal.length > 0 && !promptVal.endsWith('\n')) { insertPromptInput.value += '\n'; }
            insertPromptInput.value += wrapInTextFence(insertedSelection);
            adjustHeight(insertPromptInput);
            insertPromptInput.selectionStart = insertPromptInput.selectionEnd = insertPromptInput.value.length;
            insertPromptInput.focus();
            break;
        case "activePageContent":
            const pageContent = response.content;
            let newActivePageContentAttachment = {
                id: crypto.randomUUID(),
                type: "snippet",
                content: pageContent,
                filename: 'Page Content',
                sourceUrl: response.url
            };
            await addAttachment(newActivePageContentAttachment);
            showAttachment(newActivePageContentAttachment);
            showMessage('Page included.', 'info')
            updateStatusBar('Selected content added to the context.');
            break;
        case 'explainSelection':
            await ask2ExplainSelection(response);
            break;
        case "showMessage":
            if (response.message) { showMessage(response.message, response.messageType); }
            break;
        case "updateStatusbar":
            if (response.message) { updateStatusBar(response.message); }
            break;
        default:
            laiHandleStreamActions(`Unknown action: ${response.action}`, recipient);
            break;
    }

    if (response.error) {
        showMessage(response.error, 'error');
        resetStatusbar();
    }

    if (response?.action?.startsWith('stream')) {
        return { requestId: response.requestId };
    }

    return { result: true };
}

function restorePromptFocus(prompt, abortButton) {
    const active = document.activeElement;
    const sidebar = prompt?.closest('#laiSidebar');
    const popup = sidebar?.querySelector(
        '#sessionListContainer:not(.invisible):not([hidden]), #commandListContainer:not(.invisible):not([hidden]), ' +
        '#skillLibrary, #helpPopup, #userCommandEditor, .prompt-menu, #laiSysIntructContainer.active, dialog[open]'
    );

    if (prompt && !prompt.closest('[hidden], .invisible') && document.hasFocus() && !popup &&
        (!active || active === document.body || (active === abortButton && abortButton.classList.contains('invisible')))) {
        prompt.focus({ preventScroll: true });
    } else {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Prompt focus left unchanged.`);
    }
}

function laiHandleStreamActions(logMessage, recipient, abortText = '') {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    let textAres = shadowRoot.getElementById('laiUserInput');
    const laiAbortElem = shadowRoot.getElementById('laiAbort');

    if (laiAbortElem) { laiAbortElem.classList.add('invisible'); }
    if (textAres) {
        textAres.classList.remove('invisible');
        adjustHeight(textAres);
    } else {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - User input area not found!`);
    }

    recipient?._laiAbortCleanup?.();

    if (abortText && recipient && !recipient.querySelector('.lai-aborted-text')) {
        const span = document.createElement('span');
        span.classList.add("lai-aborted-text");
        span.textContent = abortText;
        recipient.appendChild(span);
    }

    if (recipient) {
        resetStreamTracking(recipient);
    }
    restorePromptFocus(textAres, laiAbortElem);
}

function laiGetRecipient() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.error("Root element not found!", shadowRoot);
        return;
    }

    const aiInputs = shadowRoot.querySelectorAll('.lai-ai-input');
    if (!aiInputs) { throw Error('AI reponse element not found!'); }

    const recipient = aiInputs[aiInputs.length - 1].querySelector('.lai-input-text');
    if (!recipient) { throw Error('No recipient found!'); }

    return recipient;
}

async function ask2ExplainSelection(response) {
    if (!response) {
        showMessage('Nothing received to explain!', 'warning');
        logDiagnostic('warn', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - response: `, response);
        return;
    }

    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }

    const sideBar = getSideBar();
    if (!sideBar) {
        console.error(`>>> ${manifest?.name ?? ''} - ${[getLineNumber()]}: Sidebar not found!`);
        return;
    }

    const userInput = shadowRoot.getElementById('laiUserInput');
    if (!userInput) { return; }

    const selection = getSelectionText(response);
    if (!selection) {
        showMessage('Nothing selected to explain!', 'warning');
        return;
    }

    let cleanPageText = '';
    try {
        cleanPageText = (await sidebarChannel.request('readPage', { kind: 'getEnhancedPageContent' })) || '';
    } catch (error) {
        logDiagnostic('warn', `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Could not extract page context; explaining the selection only`, error?.message);
    }

    if (cleanPageText) {
        const pageContextLabel = response.title?.trim() || new URL(response.url).hostname || 'current page';
        const theAttachment = {
            id: crypto.randomUUID(),
            type: "snippet",
            content: `PAGE CONTEXT START:\n${cleanPageText}\nPAGE CONTEXT END`,
            filename: `Page context: ${pageContextLabel}`,
            sourceUrl: response.url
        };
        await addAttachment(theAttachment);
        showAttachment(theAttachment);
    }

    const enterEvent = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter'
    });

    if (!sideBar.classList.contains('active')) {
        await laiSwapSidebarWithButton();
    }

    const contextNote = cleanPageText ? ' Use the attached page context only as context for its meaning.' : '';
    clearSelectedSkills();
    userInput.value = `Explain the meaning of the selected text below.${contextNote}\n\n${wrapInTextFence(selection)}`;
    adjustHeight(userInput);
    userInput?.dispatchEvent(enterEvent);
}

function getRegExpMatches(regex, userInput) {
    if (!(regex instanceof RegExp)) { return; }

    const matches = [];
    let match;

    while ((match = regex.exec(userInput?.value)) !== null) {
        if (match) {
            matches.push(match);
        }
    }

    return matches;
}

function parseSessionSystemCommand(value) {
    const match = (value ?? '').trim().match(/^\/(new|clear|delete|del|skills|skill|copy|copy_md|export|export_md|exp|exp_md|options|option|opt)(?:$|(\s))/i);
    if (!match) { return null; }
    const typedName = match[1];
    const name = typedName.toLowerCase();
    const aliases = { clear: 'new', del: 'delete', skill: 'skills', exp: 'export', exp_md: 'export_md', option: 'options', opt: 'options' };
    return { command: aliases[name] ?? name, typedName, hasArguments: Boolean(match[2]) };
}

async function abortStreamingForSessionCommand() {
    const requestId = activeStreamRequestId;
    if (!requestId) { return; }
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Aborting the streaming reply before a session command.`, { requestId });
    await laiAbortRequest();
    const deadline = Date.now() + 10000;
    while (activeStreamRequestId === requestId && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (activeStreamRequestId === requestId) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - The stream did not settle after abort; continuing with the session command.`, { requestId });
    }
}

async function renderModelTranscriptText(markdown) {
    const container = document.createElement('div');
    container.className = 'lai-ai-input';
    container.style.cssText = 'position: absolute; left: -99999px; visibility: visible;';
    container.setAttribute('aria-hidden', 'true');
    const element = document.createElement('span');
    element.className = 'lai-input-text';
    container.appendChild(element);
    document.body.appendChild(container);
    try {
        await parseAndRender(markdown, element, { streamReply: false });
        return readModelCardText(element);
    } finally {
        container.remove();
    }
}

async function runSessionTranscriptCommand(command, userInput) {
    const format = command.endsWith('_md') ? 'markdown' : 'text';
    try {
        const sessionId = await getActiveSessionId();
        const session = sessionId ? await getSession(sessionId, false, false) : null;
        const transcript = await buildSessionTranscript(session, { format, modelMarkdownToText: renderModelTranscriptText });
        if (!transcript) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - /${command}: the active session has no turns to share.`);
            showMessage('The active session has no turns to share.', 'info');
            return;
        }

        if (command === 'copy' || command === 'copy_md') {
            await copyWithFeedback(transcript, { detail: 0 }, userInput, format);
            return;
        }

        const fileName = getSessionTranscriptFilename(session.title, format);
        const blob = new Blob([transcript], { type: `text/${format === 'markdown' ? 'markdown' : 'plain'};charset=utf-8` });
        const url = URL.createObjectURL(blob);
        try {
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            link.click();
        } finally {
            setTimeout(() => URL.revokeObjectURL(url), 0);
        }
    } catch (err) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - /${command}: ${err.message}`, err);
        showMessage(`Could not prepare the session transcript: ${err.message}`, 'error');
    }
}

async function runSessionSystemCommand(command, userInput) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - /${command}: extension DOM not found.`);
        showMessage('The session controls are not available.', 'error');
        return;
    }
    userInput.value = '';
    adjustHeight(userInput);
    laiHideSuggestions();
    if (command === 'skills') {
        await openSkillsPanel(userInput);
        return;
    }
    if (command === 'options') {
        try {
            await chrome.runtime.sendMessage({ action: 'openOptionsPage' });
            if (chrome.runtime.lastError) { throw new Error(chrome.runtime.lastError.message); }
        } catch (error) {
            console.warn(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Could not open the Options page: ${error.message}`, error);
            showMessage('Could not open the Options page.', 'warning');
        }
        return;
    }
    if (command === 'copy' || command === 'copy_md' || command === 'export' || command === 'export_md') {
        await runSessionTranscriptCommand(command, userInput);
        return;
    }
    await abortStreamingForSessionCommand();
    if (command === 'delete') {
        const deletedSessionId = laiActiveSessionId;
        const deleted = await recycleActiveSession(null, shadowRoot);
        if (deleted) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Deleted session ${deletedSessionId} via /delete.`, { sessionId: deletedSessionId });
        }
        return;
    }
    await createNewSessionClicked(null, shadowRoot);
}

async function checkCommandHandler(userInput) {
    let res = false;
    // const userInput = e.target;
    if (!userInput || (userInput?.value?.trim() || '') === '') { return res; }

    if (/(?:^|\s)\/script(?:\s|$)/.test(userInput.value)) {
        try {
            if (!sidebarActionAllowed('send')) return true;
            const { name, params } = userScriptLibrary.command(userInput.value);
            const sessionId = await getOrCreateActiveSessionId();
            const result = await chrome.runtime.sendMessage({ action: 'testUserScript', name, params, sessionId });
            if (!result?.content || result.error) throw Error(result?.error || result?.message || 'Script failed.');
            if (sessionId !== await getActiveSessionId()) throw Error('Session changed. Result discarded.');
            const attachment = { id: crypto.randomUUID(), type: 'script', filename: result.title,
                title: result.title, content: result.content };
            if (!await addAttachment(attachment)) throw Error('Could not save the script result.');
            showAttachment(attachment);
            userInput.value = '';
            userInput.dispatchEvent(new Event('input', { bubbles: true }));
            adjustHeight(userInput);
        } catch (error) {
            showMessage(error.message, 'error');
        }
        return true;
    }

    const prompt = userInput.value.trim().toLowerCase();
    const recall = /^\/(showmessages(?:\s+0*([1-9]\d*))?|lastmessage|error|lasterror)$/.exec(prompt);
    if (prompt === '/usage' || recall) {
        if (recall) {
            const errorsOnly = recall[1].endsWith('error');
            const limit = recall[1] === 'lastmessage' ? 1 : Number(recall[2] || 50);
            showMessages(limit, errorsOnly);
        } else {
            showUsage();
        }
        userInput.value = '';
        adjustHeight(userInput);
        laiHideSuggestions();
        return true;
    }

    if (prompt === '/close') {
        const shadowRoot = getShadowRoot();
        if (!shadowRoot) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - /close: extension DOM not found.`);
            showMessage('The panel controls are not available.', 'error');
            return true;
        }
        userInput.value = '';
        adjustHeight(userInput);
        laiHideSuggestions();
        await onCloseSidebarClick(null, shadowRoot);
        return true;
    }

    const sessionCommand = parseSessionSystemCommand(userInput.value);
    if (sessionCommand) {
        if (sessionCommand.hasArguments) {
            console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - /${sessionCommand.typedName} takes no arguments; the prompt was left unsent.`, { value: userInput.value });
            showMessage(`/${sessionCommand.typedName} takes no arguments. Send /${sessionCommand.typedName} on its own.`, 'info');
            return true;
        }
        await runSessionSystemCommand(sessionCommand.command, userInput);
        return true;
    }

    const matches = getRegExpMatches(/\/(\w+)(?:\((\w+)\))?[\t\n\s]?/gi, userInput);
    if (matches.length < 1) { return res; }

    const shadowRoot = getShadowRoot();
    if(!shadowRoot){
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Extension DOM not found!`);
        return;
    }

    let continueLoop = true;
    for (let i = 0; i < matches.length; i++) {
        const cmd = matches[i][1]?.toLowerCase();
        const param = matches[i][2]?.toLowerCase();
        switch (cmd) {
            case 'add':
                popUserCommandEditor();
                continueLoop = false;
                res = true;
                break;
            case 'edit':
                continueLoop = false;
                if (!param) {
                    showMessage('Command name to edit is required.', 'error')
                } else {
                    const idx = aiUserCommands.findIndex(el => el.commandName.toLowerCase() === param);
                    if (idx < 0) {
                        showMessage(`${param} custom command not found.`, 'error');
                    } else {
                        popUserCommandEditor(idx);
                    }
                }
                res = true;
                break;
            case 'list':
                continueLoop = false;
                popUserCommandList(userInput);
                res = true;
                break;
            case 'session':
                continueLoop = false;
                popSessionList(userInput);
                res = true;
                break;
            case 'model':
                continueLoop = false;
                try {
                    const model = getActiveModel();
                    updateStatusBar(`Awaiting information about ${model}...`);
                    const response = await chrome.runtime.sendMessage({ action: "modelInfo", model: model });
                    if (chrome.runtime.lastError) { throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - chrome.runtime.lastError: ${chrome.runtime.lastError.message}`); }

                    if (response?.status === 'error' && response?.message) {
                        showMessage(response.message, 'error');
                        throw new Error(`${manifest?.name ?? ''} - [${getLineNumber()}] - Response error: ${response.message}`, response);
                    }

                    showMessage(`${model} capabilities: ${response?.capabilities?.join(', ') ?? 'unknown'}`, 'info', 10000);
                } catch (err) {
                    if (err.message.indexOf('Extension context invalidated.') > -1) {
                        showMessage(`${err.message}. Please reload the page.`, 'warning');
                    }
                    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${err.message}`, err);
                }
                finally {
                    resetStatusbar();
                    shadowRoot?.getElementById('laiUserInput')?.focus();
                }
                res = true;
                break;
            case 'tool':
            case 'tools':
                shadowRoot?.querySelector('#toolFunctions')?.classList.remove('disabled');
                if (typeof refreshMcpServersControl === 'function') { void refreshMcpServersControl(); }
                res = true;
                break;
            case 'notool':
            case 'notools':
                shadowRoot?.querySelector('#toolFunctions')?.classList.add('disabled');
                if (typeof refreshMcpServersControl === 'function') { void refreshMcpServersControl(); }
                res = true;
                break;
            case 'debug':
            case 'nodebug':
                continueLoop = false;
                await toggleDebug(cmd === 'debug');
                showMessage(cmd === 'debug' ? 'Debug is on.' : 'Debug is off.', 'info');
                res = true;
                break;
            case 'dump':
                continueLoop = false;
                if (dumpLastRawResponse()) {
                    showMessage('Raw response written to the console.', 'info');
                } else {
                    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - /dump found no stored raw response; Debug must be on when the reply arrives.`);
                    showMessage('No raw response available. Turn on /debug and send the prompt again.', 'info');
                }
                res = true;
                break;
            case 'rawpage':
            case 'pagetext':
                await handlePageFilterCommand(cmd);
                res = true;
                break;
            case 'pin':
            case 'unpin': {
                continueLoop = false;
                const pinned = cmd === 'pin';
                try {
                    const stored = await chrome.storage.sync.get(storageOptionKey);
                    await chrome.storage.sync.set({
                        [storageOptionKey]: {
                            ...(stored?.[storageOptionKey] || {}),
                            closeOnClickOut: !pinned
                        }
                    });
                    showMessage(pinned ? 'Sidebar pinned.' : 'Sidebar unpinned.', 'success');
                } catch (err) {
                    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Failed to save the pin setting: ${err.message}`, err);
                    showMessage('Failed to save the pin setting.', 'error');
                }
                res = true;
                break;
            }
            default:
                if (isSystemCommandName(cmd)) { res = false; break; }
                const idx = aiUserCommands.findIndex(el => el.commandName.toLowerCase() === cmd);
                if (idx > -1) {
                    userInput.value = `${userInput?.value}${userInput?.value?.trim().length > 0 ? ' ' : ''}${aiUserCommands[idx]?.commandBody || ''}`;
                }
                res = idx > -1;
                break;
        }

        if (res) {
            userInput.value = userInput?.value?.replace(matches[i][0], '');
            if (userInput.value === '\n') { userInput.value = ''; }
            adjustHeight(userInput);
            laiHideSuggestions();
        }
        if (!continueLoop) { break; }
    }

    return res;
}

// popup
function popUserCommandEditor(idx = -1) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const theSidebar = shadowRoot.querySelector('#laiSidebar');
    const template = shadowRoot.getElementById('editorTemplate').content.cloneNode(true);
    var editor = template.getElementById('userCommandEditor');
    const closeBtn = editor.querySelector('.help-close-btn');

    editor.querySelector('#commandName').addEventListener('input', e => e.target.value = e.target.value.replace(/\s/g, '_'));
    closeBtn.addEventListener('click', (e) => { e.target.closest('div#userCommandEditor').remove() });
    const saveButton = editor.querySelector('button');
    saveButton.setAttribute('data-cmd-idx', idx);
    saveButton?.addEventListener('click', e => {
        const cmdIdx = parseInt(e.target.getAttribute('data-cmd-idx') || '-1', 10);
        e.target?.removeAttribute('data-cmd-idx');
        const inputs = editor.querySelectorAll('input, textarea');
        const cmdData = {};
        inputs.forEach(el => {
            cmdData[el.id] = el.value || '';
        });
        if (!cmdData.commandName || !cmdData.commandBody) {
            showMessage('Command must have name and boddy!', 'error');
            return;
        }

        addToUserCommands(cmdData, cmdIdx);
        closeBtn?.click();
    });
    editor = loadUserCommandIntoEditor(idx, editor);
    theSidebar.appendChild(editor);
    editor.focus();

    return editor;

}

function loadUserCommandIntoEditor(idx = -1, editor) {
    if (idx < 0 || !editor) { return editor; }
    if (aiUserCommands.length < idx) { return editor; }

    const cmd = aiUserCommands[idx];
    if (!cmd) { return editor; }

    const cmdName = editor.querySelector('#commandName');
    if (cmdName) { cmdName.value = cmd.commandName; }
    const cmdDesc = editor.querySelector('#commandDescription');
    if (cmdDesc) { cmdDesc.value = cmd.commandDescription; }
    const cmdBody = editor.querySelector('#commandBody');
    if (cmdBody) { cmdBody.value = cmd.commandBody; }

    return editor;
}

function addToUserCommands(cmdData, idx = -1) {
    if (!cmdData || !cmdData.commandName || !cmdData.commandBody) { return; }

    if (idx < 0) {
        aiUserCommands.push(cmdData);
    } else {
        aiUserCommands[idx] = cmdData;
    }

    setAiUserCommands()
        .then(e => showMessage('Successfully saved.', 'success'))
        .catch(e => {
            if (e.message.indexOf('Extension context invalidated.') > -1) {
                showMessage(`${e.message}. Please reload the page.`, 'error');
            }
            console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - ${e.message}`, e);
        });
}

function prompt2UserCommand(prompt = '') {
    if (!prompt) { return; }
    const editor = popUserCommandEditor();
    if (!editor) { return; }
    const cmdBody = editor.querySelector('#commandBody')
    if (!cmdBody) { return; }
    cmdBody.value = prompt;
}

function showHelp() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const theSidebar = shadowRoot.querySelector('#laiSidebar');
    const template = shadowRoot.getElementById('helpTemplate').content.cloneNode(true);
    const helpPopup = template.getElementById('helpPopup');

    const systemList = template.querySelector('#systemCommandList');
    for (const cmd of userPredefinedCmd ?? []) {
        const li = document.createElement('li');
        const cmdName = document.createElement('strong');
        const label = `/${cmd.commandName}`;
        cmdName.textContent = label;
        li.append(cmdName, document.createTextNode(`: ${cmd.commandDescription ?? ''}`));
        systemList.appendChild(li);
        li.addEventListener('click', () => {
            const userInput = shadowRoot.getElementById('laiUserInput');
            if (userInput) {
                userInput.value = (`${userInput.value.trim()} ${label}`).trim();
                adjustHeight(userInput);
            }
        });
    }
    for (const cmd of aiUserCommands ?? []) {
        const shadowed = getShadowedCommandSuffix(cmd.commandName);
        if (!shadowed) { continue; }
        const li = document.createElement('li');
        const cmdName = document.createElement('strong');
        cmdName.textContent = `/${cmd.commandName}`;
        li.append(cmdName, document.createTextNode(`: ${cmd.commandDescription || 'No description provided.'}${shadowed}`));
        systemList.appendChild(li);
    }

    helpPopup.querySelector('.help-close-btn').addEventListener('click', (e) => { e.target.closest('div#helpPopup').remove() })
    theSidebar.appendChild(helpPopup);
}

function isAskingForHelp(e) {
    const userInput = e.target;
    if (!userInput) { return false; }

    const regex = /(\/help|\/\?)[\t\n]?/gi;
    if (regex.test(userInput?.value.trim().toLowerCase())) {
        const usrVal = userInput?.value.replace(regex, '').trim();
        userInput.value = usrVal;
        adjustHeight(userInput);
        showHelp();
        return true;
    }

    return false;
}

function clearChatHistoryUI() {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) { return; }
    const messageList = shadowRoot.getElementById('laiChatMessageList');
    if (messageList) {
        chatStartScrollTop = null;
        messageList.innerHTML = '';
        scheduleChatScrollArrows(messageList);
    }
}

/**
 * When the session this panel is bound to is deleted elsewhere (another tab, Options or "delete all"),
 * unbind it and clear the visible history so the panel never shows a conversation the next prompt would not use.
 */
async function reconcileActiveSessionWithStorage(changes, areaName) {
    if (areaName !== 'local' || !changes || !(allSessionsStorageKey in changes)) { return false; }

    const sessionId = await getActiveSessionId();
    if (!sessionId) { return false; }

    const { oldValue, newValue } = changes[allSessionsStorageKey];
    const wasStored = (Array.isArray(oldValue) ? oldValue : []).some(s => s?.id === sessionId);
    const isStored = (Array.isArray(newValue) ? newValue : []).some(s => s?.id === sessionId);
    if (!wasStored || isStored) { return false; }

    await deleteActiveSessionId();
    await reportTabBinding({ sessionId: null });
    clearChatHistoryUI();
    clearAttachments();
    console.debug(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Active session ${sessionId} was deleted elsewhere; panel unbound.`);
    showMessage('This session was deleted. Your next prompt starts a new session.', 'info');
    return true;
}



function adjustFontSize(elm, direction) {
    if (direction === 0) { return; }
    let scaleFactor = direction > 0 ? 1 : -1;
    let currentFontSize = window.getComputedStyle(elm, null).getPropertyValue('font-size');
    let fontSizeNumber = parseFloat(currentFontSize);
    if (isNaN(fontSizeNumber)) { return; }
    elm.style.fontSize = `${fontSizeNumber + scaleFactor}px`;
    Array.from(elm.children).forEach(child => adjustFontSize(child, direction));
}

let usageState = { cloud: false };
let lastReplyTokens = null;
let usageRevision = 0;
const compactTokens = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });

function usageFigures() {
    const { cloud, balance } = usageState;
    const figures = [];
    const details = [];
    const money = value => '$' + value.toFixed(2);
    const localTime = value => new Date(value).toLocaleString();
    const colour = used => used >= 95 ? 'usage-red' : used >= 80 ? 'usage-amber' : '';

    if (balance) {
        const { limits, left, allowance, credit, endsAt } = balance;
        for (const { label, used, resetsAt } of limits) {
            const percent = Math.round(used) + '%';
            figures.push({ text: label[0] + ' ' + percent, style: colour(used) });
            details.push(`${label} limit: ${percent} used` + (resetsAt == null ? '' : `, resets ${localTime(resetsAt)}`));
        }
        if (left != null) {
            details.push(`Included: ${money(left)} left` + (allowance == null ? '' : ` of ${money(allowance)}`));
            if (endsAt != null) details.push('Period ends ' + localTime(endsAt));
        }
        if (credit != null) details.push('Purchased credit: ' + money(credit));
        if (credit != null && (left === 0 || (left == null && !limits.length))) {
            figures.push({ text: money(credit) + ' credit' });
        } else if (left != null) {
            figures.push({ text: money(left) + ' left', style: allowance > 0 ? colour(100 - left / allowance * 100) : '' });
        }
    } else if (cloud) {
        details.push('Usage is not available.');
    }
    const tokens = [];
    for (const [side, arrow] of [['input', '↑'], ['output', '↓']]) {
        const count = lastReplyTokens?.[side];
        if (!Number.isSafeInteger(count) || count < 0) continue;
        tokens.push(arrow + compactTokens.format(count).replace('K', 'k').replace('m', 'M'));
        details.push(`Last reply: ${count.toLocaleString('en-GB')} ${side} tokens`);
    }
    if (tokens.length) figures.push({ text: tokens.join(' '), style: 'usage-tokens' });
    if (balance) details.push('Balance read ' + localTime(balance.readAt));
    if (!details.length) details.push('No reply yet.');
    return { figures, details };
}

function showUsage() {
    const content = document.createElement('div');
    content.className = 'lai-usage-details';
    content.textContent = usageFigures().details.join('\n');
    showPanelCard('Usage', content);
}

function renderUsage() {
    const root = getShadowRoot();
    const button = root?.querySelector('#laiUsage');
    if (!button) return;
    const { figures, details } = usageFigures();
    button.hidden = !figures.length;
    button.title = details.join('\n');
    button.setAttribute('aria-label', 'Show usage. ' + details.join('. '));
    button.replaceChildren();
    for (const { text, style } of figures) {
        const span = document.createElement('span');
        span.className = style || '';
        span.textContent = text;
        button.append(span);
    }
    const card = root.querySelector('.lai-usage-details');
    if (card) card.textContent = button.title;
}

async function refreshUsage() {
    const revision = ++usageRevision;
    try {
        const result = await chrome.runtime.sendMessage({ action: 'getCloudUsage' });
        if (revision === usageRevision) usageState = result || { cloud: false };
    } catch {
        console.debug('Usage is unavailable.');
        if (revision === usageRevision) usageState = { cloud: usageState.cloud };
    }
    renderUsage();
}

function onUsageChanged(changes, area) {
    if (area === 'session' && changes.usageResult && usageState.cloud) {
        const result = changes.usageResult.newValue;
        usageState.balance = result?.address === usageState.address ? result?.balance : null;
        renderUsage();
    }
    const options = changes[storageOptionKey];
    if (area === 'sync' && options && ['aiUrl', 'aiModel'].some(key => options.oldValue?.[key] !== options.newValue?.[key])) {
        usageState = { cloud: false };
        renderUsage();
        void refreshUsage();
    }
}

function initUsage(button) {
    button.addEventListener('click', showUsage);
    document.addEventListener('laiActiveSessionChanged', () => {
        lastReplyTokens = null;
        renderUsage();
    });
    chrome.storage.onChanged.addListener(onUsageChanged);
    void refreshUsage();
}

function updateStatusBar(status) {
    if (!status) { return; }
    const sidebar = getSideBar();
    const statusbar = sidebar?.querySelector('div.statusbar');
    if (!statusbar) { return; }
    const notificationBlock = statusbar.querySelector('.notification');
    if (!notificationBlock) { return; }
    notificationBlock.textContent = status;
}

function resetStatusbar() {
    updateStatusBar('Ready.');
}

function micClicked(e) {
    if (!stt && !sidebarActionAllowed('dictation')) {
        logSpeechError('Speech input requires a fully visible sidebar.');
        return;
    }
    toggleRecording(getSideBar()?.querySelector('#laiUserInput'), e.currentTarget);
}

function dumpInConsole(message = '', obj, consoleAction = 'log') {
    try {
        obj = obj && typeof (obj) === 'string' ? JSON.parse(obj) : obj;
        if (!message) { return; }
        if (isDebugEnabled() && obj) {
            console[consoleAction](message, obj);
            return;
        }
        console[consoleAction](message);
    } catch (error) {
        console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error parsing JSON or logging message: ${error.message}`, error);
    }
}

function getLastRawResponseRecipient() {
    const shadowRoot = typeof getShadowRoot === 'function'
        ? getShadowRoot()
        : document.getElementById('shadowRoot');
    if (!shadowRoot) { return null; }

    const recipients = Array.from(shadowRoot.querySelectorAll('.lai-ai-input .lai-input-text'));
    for (let index = recipients.length - 1; index >= 0; index--) {
        if (typeof recipients[index]?._laiRawResponse === 'string' && recipients[index]._laiRawResponse.trim()) {
            return recipients[index];
        }
    }

    return null;
}

function getLastRawResponse() {
    return getLastRawResponseRecipient()?._laiRawResponse || '';
}

function dumpLastRawResponse() {
    const rawResponse = getLastRawResponse();
    if (!rawResponse) {
        console.warn('No raw AI response is currently available.');
        return '';
    }

    console.log(rawResponse);
    return rawResponse;
}

globalThis.localAIHelpers = {
    ...(globalThis.localAIHelpers || {}),
    getLastRawResponse,
    dumpLastRawResponse
};
