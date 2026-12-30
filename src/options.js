document.title = manifest?.name || 'Unknown' || '';
document.getElementById('pageTitle').textContent = `${manifest?.name ?? ''} - ${manifest.version}`;

async function getOptions() {
    const stored = await chrome.storage.sync.get('laiOptions');
    return {
        closeOnClickOut: false,
        aiUrl: 'http://localhost:11434/api/chat',
        ...getDecisionModelDefaults(),
        ...migrateModelOptions(stored.laiOptions)
    };
}

function getDecisionModelDefaults() {
    return { decisionModelEnabled: false, decisionModelUrl: '', decisionModel: 'clef:27b-cloud' };
}

function getDecisionModelUrl(aiUrl) {
    try { return new URL('/v1/systemone', aiUrl).href; }
    catch (error) {
        console.debug(`[${getLineNumber()}]: Cannot derive decision-model endpoint`, error);
        return '';
    }
}

document.addEventListener('DOMContentLoaded', async (e) => {
    document.querySelector('.menu-item')?.click();
    await loadSettings(e);
    await loadDecisionModelSettings();
    await attachDataListListeners(e);
    await getAiUserCommands();
    attachListeners(e);
    attachOptionsSkills();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'sync' || !changes[storageOptionKey]) { return; }
    const { oldValue, newValue } = changes[storageOptionKey];
    const values = migrateModelOptions(newValue).modelOptions;
    if (JSON.stringify(values) !== JSON.stringify(migrateModelOptions(oldValue).modelOptions)) {
        loadModelSettings(values);
    }
    if (newValue?.debug !== oldValue?.debug) {
        const debug = document.getElementById('debug');
        if (debug) { debug.checked = !!newValue?.debug; }
    }
    if (newValue?.closeOnClickOut !== oldValue?.closeOnClickOut) {
        const pin = document.getElementById('closeOnClickOut');
        if (pin) { pin.checked = !newValue?.closeOnClickOut; }
    }
});

document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (document.querySelector('#scripts:not(.invisible)')) {
            document.getElementById('saveScript').click();
            return;
        }
        const form = document.querySelector('#optionsSkillEditor[open] form') ?? document.getElementById('laiOptionsForm');
        form?.requestSubmit();
        return;
    }

    if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        const menuItems = Array.from(document.querySelectorAll('.menu-item'));
        if (menuItems.length === 0) return;

        const activeItem = menuItems.find(item => item.classList.contains('active'));
        const currentIndex = activeItem ? menuItems.indexOf(activeItem) : 0;
        let targetIndex = currentIndex;


        switch (e.key) {
            case 'Home':
                e.preventDefault();
                targetIndex = 0;
                break;
            case 'End':
                e.preventDefault();
                targetIndex = menuItems.length - 1;
                break;
            case 'PageUp':
                e.preventDefault();
                targetIndex = currentIndex > 0 ? currentIndex - 1 : menuItems.length - 1;
                break;
            case 'PageDown':
                e.preventDefault();
                targetIndex = currentIndex < menuItems.length - 1 ? currentIndex + 1 : 0;
                break;
            default:
                return;
        }

        menuItems[targetIndex]?.click();
    }
}, true);

document.addEventListener('pendingChanges', () => {
    const btn = document.getElementById('cancelButton');
    if(!btn){
        console.warn(`[${getLineNumber()}]: 'cancelButton' not found!`);
        return;
    }
    btn.textContent = "Cancel";
    btn.onclick = () => location.reload();
});
document.addEventListener('changesSaved', () => {
    const btn = document.getElementById('cancelButton');
    if(!btn){
        console.warn(`[${getLineNumber()}]: 'cancelButton' not found!`);
        return;
    }
    btn.textContent = "Close";
});

document.getElementById('allowNavigation')?.addEventListener('change', e => {
    e.target.dataset.permissionChanged = 'true';
});

document.getElementById('laiOptionsForm').addEventListener('submit', async e => await saveSettings(e));
setTimeout(() => {
    document.getElementById('laiOptionsForm').addEventListener('input', () => {
        document.dispatchEvent(new CustomEvent('pendingChanges'));
    });
}, 500)
document.getElementById('cancelButton').addEventListener('click', e => {
    if (e.target.textContent === 'Close') { window.close(); }
});

document.getElementById('tempRange').addEventListener('input', updateTempValue);
document.getElementById('tempInput').addEventListener('input', updateTempValue);

document.querySelectorAll('.menu-item').forEach(item => {
    item.addEventListener('click', async e => {
        const sectionClicked = e.target?.dataset?.section || '';
        if (!sectionClicked) {
            console.error(`[${getLineNumber()}]: Section [${sectionClicked}] is empty or missing!`);
            return;
        }
        await selectOptionsSection(sectionClicked);
    });
});

async function selectOptionsSection(sectionId) {
    await mainMenuSwitched(sectionId);
    document.querySelectorAll('.menu-item').forEach(menu => {
        menu.classList.toggle('active', menu.dataset.section === sectionId);
    });
    document.querySelectorAll('.content-section').forEach(section => {
        section.classList.toggle('invisible', section.id !== sectionId);
    });
}

function loadModelSettings(values) {
    fillModelFields(document.querySelectorAll('#modelSettings input[name]'), values);
    updateTempValue();
}

function updateTempValue(e) {
    const range = document.getElementById('tempRange');
    const input = document.getElementById('tempInput');
    if (e?.target === range) { input.value = range.value; }
    else { range.value = input.value || range.defaultValue; }
    document.getElementById('tempOutput').textContent = temperatureLabel(input.value);
}

async function loadSettings(e) {
    try {
        const formData = await getOptions();
        if (Object.keys(formData).length < 1) {
            showMessage("No options found!", "error");
            return;
        }

        console.debug(`[${getLineNumber()}]: Stored form data`, formData);
        const dataLists = ['modelList', 'embeddingModelList', 'titleGeneratorModelList', 'decisionModelList'];
        for (let i = 0; i < dataLists.length; i++) {
            const list = dataLists[i];
            console.debug(`[${getLineNumber()}]: Stored form data`, { i, list, dataLists: dataLists[i] });
            if (!formData[list]) { continue; }

            const el = document.querySelector(`select[data-list="${list}"]`);
            if (!el) { continue; }
            const op0 = el.options[0] || null;
            el.replaceChildren();
            if (op0) { el.appendChild(op0); }
            const selectedValue = formData[el.id] ?? '';
            formData[list]?.forEach(value => addSelectOptions(el, { "val": value, "isSelected": (value === selectedValue) }));
            if (el.options.length === 1) { el.selectedIndex = 0; }
        }

        Object.keys(formData)?.forEach(key => {
            const element = document.getElementById(key);
            console.debug(`[${getLineNumber()}]: ${key}: ${element?.id} is ${element?.type}; formData: ${formData?.[key]} is ${typeof formData?.[key]}`);
            if (!element) {  return;  }
            if (element.type === 'checkbox') {
                const checked = !!formData[key];
                element.checked = element.hasAttribute('data-inverted') ? !checked : checked;
            } else {
                element.value = formData[key];
            }
        });

        const webAccess = document.getElementById('allowNavigation');
        if (webAccess) {
            webAccess.indeterminate = formData.allowNavigation === true && formData.webAccessIncludesSearch !== true;
        }

        loadModelSettings(formData.modelOptions);
        renderSavedUrlNotice(formData);
        if (typeof settingsCheck !== 'undefined') await settingsCheck.refreshCloudKey();

    } catch (err) {
        console.error(`>>> [${getLineNumber()}] - Error loading data:`, err);
        showMessage(`Failed to load data - ${err?.message}`, 'error');
    }
}

async function saveSettings(e) {
    try {
        e.preventDefault();

        const optionsData = {};
        const elements = e.target.elements;
        if (!elements) {
            showMessage(`Failed to save changes!`, 'error');
            console.error(`[${getLineNumber()}]: Form element not found or empty: ${e.target?.id}`, e.target);
            return;
        }

        const invalidControls = Array.from(elements).filter(element =>
            element.willValidate !== false && !element.checkValidity());
        if (invalidControls.length > 0) {
            await showInvalidFormFields(invalidControls);
            return;
        }

        const password = e.target.querySelector('#cloudCredentials input');
        if (password?.value && cloudKey.isDirect(elements.namedItem('aiUrl').value)) {
            try {
                await cloudKey.save(password.value);
            } catch {
                await selectOptionsSection('general');
                password.focus();
                showMessage('Could not save the Ollama Cloud API key. Use a key without spaces, line breaks or non-ASCII characters and check browser storage.', 'error');
                return;
            }
            password.value = '';
            await settingsCheck.refreshCloudKey();
        }

        for (let i = 0; i < elements.length; i++) {
            const element = elements[i];
            if (element.closest('#modelSettings')) { continue; }
            console.debug(`[${getLineNumber()}]: ${element?.id} is ${element?.type}`);
            if (['select', 'select-one', 'checkbox', 'text', 'textarea', 'number', 'range', 'url'].indexOf(element.type) < 0) {
                continue;
            }
            if(!element.id || !element.type){
                console.warn('Problem with saving data from the element', element)
            }

            switch (element.type) {
                case 'checkbox': {
                    const checked = element?.checked || false;
                    optionsData[element.id || i] = element.hasAttribute('data-inverted') ? !checked : checked;
                    break;
                }
                case 'number':
                case 'range':
                    optionsData[element.id || i] = element.value ? Number(element.value) : null;
                    break;
                default:
                    optionsData[element.id || i] = element?.value || '';
            }
        }

        const dataLists = ['modelList', 'embeddingModelList', 'titleGeneratorModelList', 'decisionModelList'];
        for (let i = 0; i < dataLists.length; i++) {
            const list = dataLists[i];
            const el = document.querySelector(`select[data-list="${list}"]`);
            if (!el) {
                console.warn(`[${getLineNumber()}]: Element with data-list="${list}" not found`);
                continue;
            }
            const options = Array.from(el.options);
            const hasEmptyFirstOption = options[0] && (/^Select/i.test(options[0].text) || !options[0].text);
            const selectedIdx = el.selectedIndex >= 0 ? el.selectedIndex : 0;

            optionsData[el.id] = el.options[selectedIdx]?.value || '';

            const startIdx = hasEmptyFirstOption ? 1 : 0;
            let attributeValues = Array.from(el.options)
                .slice(startIdx)
                .map(e => e.getAttribute('value'))
                .filter(v => v)
                .sort();
            optionsData[list] = attributeValues ?? [];
        }

        const { laiOptions } = await chrome.storage.sync.get(storageOptionKey);
        optionsData.modelOptions = readModelFields(e.target.querySelectorAll('#modelSettings input[name]'), laiOptions?.modelOptions);
        const webAccess = elements.namedItem('allowNavigation');
        if (webAccess) {
            if (webAccess.dataset.permissionChanged === 'true') {
                optionsData.webAccessIncludesSearch = webAccess.checked;
            } else {
                optionsData.allowNavigation = laiOptions?.allowNavigation === true;
                optionsData.webAccessIncludesSearch = laiOptions?.webAccessIncludesSearch === true;
            }
        }

        console.debug(`>>> [${getLineNumber()}] - Options Data:`, optionsData);
        await chrome.storage.sync.set({ 'laiOptions': optionsData });
        if (webAccess) { delete webAccess.dataset.permissionChanged; }
        clearSavedUrlNotice();
        showMessage('Settings saved', 'success');
        document.dispatchEvent(new CustomEvent('changesSaved', { detail: { submission: e, optionsData } }));
    } catch (err) {
        console.error(`>>> [${getLineNumber()}] - Error saving data:`, err);
        showMessage(`Failed to save data - ${err?.message}`, 'error');
    }
}

function cancelOptions() {
    window.close();
}

async function mainMenuSwitched(section) {
    if (!section) {
        console.error(`>>> [${getLineNumber()}] - [${getLineNumber()}] - Expected section is null or missing - ${section}`);
        return;
    }

    switch (section) {
        case 'prompts':
            await showPromptSection();
            break;
        case 'scripts':
        case 'mcpServers':
        case 'skills':
        case 'filtering':
        case 'general':
            break;
        default:
            console.error(`>>> [${getLineNumber()}] - error: Wrong section Id - ${section}!`);
            break;
    }
}

function attachListeners(e) {
    document.getElementById('showEmbeddedButton').addEventListener('click', onshowEmbeddedButtonClicked);
    document.getElementById('showEmbeddedButton').addEventListener('change', onshowEmbeddedButtonClicked);

    document.querySelectorAll('.prompt-buttons img')?.forEach(btn => btn.addEventListener('click', async (e) => { await applyPromptCardAction(e); }));
    document.querySelector('#newPromptBtn')?.addEventListener('click', async e => { e.preventDefault(); await createNewPrompt(e); });
    document.querySelectorAll('#exportPromptBtn')?.forEach(btn => {
        btn.addEventListener('click', async e => { e.preventDefault(); await exportAsFile(e); });
    });
    document.querySelectorAll('#importPromptBtn')?.forEach(btn => btn.addEventListener('click', e => { e.preventDefault(); importUserCommand(e); }));
    document.querySelectorAll('#deletePromptBtn')?.forEach(btn => btn.addEventListener('click', async e => { e.preventDefault(); await deleteStorageCollection(e); }));

    document.querySelector('#exportAllBtn')?.addEventListener('click', async e => { e.preventDefault(); await exportAllAsFile(); });
    document.querySelector('#importAllBtn')?.addEventListener('click', e => { e.preventDefault(); importUserCommand(e); });

    document.getElementById("dlgBtnOK").addEventListener('click', e => { e.preventDefault(); closeDialog(e); });
    document.getElementById("dlgBtnCancel").addEventListener('click', e => { e.preventDefault(); closeDialog(e); });

    document.getElementById('fileInput').addEventListener('change', importFromFile);
}

function invalidFieldLabel(control) {
    const label = control.labels?.[0]?.textContent || control.getAttribute('aria-label') || control.id || 'field';
    return label.trim().replace(/:$/, '') || 'field';
}

async function showInvalidFormFields(invalidControls) {
    const first = invalidControls[0];
    const section = first.closest('.content-section');
    if (section && section.classList.contains('invisible')) {
        await selectOptionsSection(section.id);
    }
    for (const control of invalidControls) {
        const details = control.closest('details');
        if (details) { details.open = true; }
    }
    first.focus();
    const urlFields = invalidControls.filter(control => control.type === 'url');
    const otherFields = invalidControls.filter(control => control.type !== 'url');
    const parts = [];
    if (urlFields.length > 0) {
        const names = urlFields.map(invalidFieldLabel);
        parts.push(names.length === 1
            ? `${names[0]} needs an address starting with http:// or https://`
            : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} need addresses starting with http:// or https://`);
    }
    if (otherFields.length > 0) {
        const names = otherFields.map(invalidFieldLabel);
        parts.push(`${names.join(', ')} ${names.length === 1 ? 'needs a valid value' : 'need valid values'}`);
    }
    showMessage(`${parts.join('. ')}.`, 'error');
}

function savedUrlNoticeEntries(formData = {}) {
    const fields = [
        { label: 'Endpoint', values: formData.urlList, active: formData.aiUrl },
        { label: 'Embedding endpoint', values: formData.embedUrlList, active: formData.embedUrl }
    ];
    const entries = new Map();
    for (const { label, values, active } of fields) {
        if (!Array.isArray(values)) { continue; }
        const activeValue = typeof active === 'string' ? active.trim() : '';
        for (const item of values) {
            if (typeof item !== 'string') { continue; }
            const value = item.trim();
            if (!value || value === activeValue) { continue; }
            if (!entries.has(value)) { entries.set(value, []); }
            if (!entries.get(value).includes(label)) { entries.get(value).push(label); }
        }
    }
    return entries;
}

function renderSavedUrlNotice(formData = {}) {
    const notice = document.getElementById('savedUrlNotice');
    if (!notice) { return; }
    const entries = savedUrlNoticeEntries(formData);
    if (entries.size === 0) {
        clearSavedUrlNotice();
        return;
    }
    const lines = ['These saved addresses will be removed when you next save. Copy any you want to keep.'];
    for (const [value, labels] of entries) {
        lines.push(`${labels.join(' and ')}: ${value}`);
    }
    notice.textContent = lines.join('\n');
    notice.hidden = false;
}

function clearSavedUrlNotice() {
    const notice = document.getElementById('savedUrlNotice');
    if (!notice) { return; }
    notice.textContent = '';
    notice.hidden = true;
}

function addSelectOptions(selectEl, objData) {
    try {
        if (!selectEl || Object.keys(objData).length === 0) { return; }
        const op = document.createElement('option');
        if (!op) { return; }
        op.text = objData?.text ?? objData?.val;
        op.value = objData?.val ?? 'unknown!';
        if (objData?.isSelected) { op.setAttribute('selected', 'selected'); }
        selectEl.appendChild(op);
        return true;
    } catch (e) {
        console.error(`>>> [${getLineNumber()}] - ${e.message}`, e);
        return false;
    }
}

function showHint(e) {
    const hint = document.querySelector('#laiCopyHint');
    if (!hint) { return; }
    hint.style.left = `${e.clientX}px`;
    hint.style.top = `${e.clientY}px`;
    hint.style.opacity = '1';
    hint.classList.remove('invisible');
    setTimeout(() => {
        hint.style.opacity = '0';
        setTimeout(() => { hint.classList.add('invisible'); }, 500);  // 500ms matches the transition duration
    }, 3000);
}

// user commands
async function showPromptSection() {
    showSpinner();
    try {
        await getAiUserCommands();
    } catch (error) {
        console.error(`>>> [${getLineNumber()}] - error: ${error.message}`, error);
    } finally { hideSpinner(); }
}

async function getAiUserCommands() {
    const commands = await chrome.storage.local.get(['aiUserCommands']);
    const generalSection = document.getElementById('general');
    const height = generalSection?.offsetHeight || -1;
    const aiUserCommands = commands.aiUserCommands || [];
    const promptContainer = document.querySelector('#promptsContainer');
    if (!promptContainer) {
        console.error(`[${getLineNumber()}]: ${promptContainer} not found!`, promptContainer)
        return;
    }
    promptContainer.replaceChildren();
    if (aiUserCommands.length < 1) { return; }

    const promptTemplate = document.getElementById('promptTemplate')?.content;
    if (!promptTemplate) {
        console.error(`[${getLineNumber()}]: promptTemplate [${promptTemplate}] not found!`);
        return;
    }
    if (height > 0) { promptContainer.style.height = `${height}px`; }

    for (let x = 0, l = aiUserCommands.length; x < l; x++) {
        const cmd = aiUserCommands[x];
        const clone = document.importNode(promptTemplate, true);
        const commandName = String(cmd?.commandName || '');
        const commandSlug = commandName.toLowerCase().replace(/\s+/g, '-');
        clone.querySelector('.prompt-title').textContent = commandName;
        clone.querySelector('.prompt-command').textContent = commandSlug ? `/${commandSlug}` : '';
        clone.querySelector('.prompt-description').textContent = cmd?.commandDescription || 'No description';
        clone.querySelector('.prompt-body').textContent = cmd?.commandBody || '';
        clone.querySelectorAll('.prompt-buttons img')?.forEach(btn => btn.addEventListener('click', async (e) => { await applyPromptCardAction(e); }));
        promptContainer.appendChild(clone);
    }
}

async function attachDataListListeners(e) {

    const containers = ['modelButtons', 'urlButtons', 'tikaButtons', 'embeddingModelButtons', 'embedUrlButtons', 'titleGeneratorModelButtons', 'decisionModelButtons'];
    for (let x = 0; x < containers.length; x++) {
        const container = document.querySelector(`#${containers[x]}`);
        if (!container) { continue; }
        const buttons = container.querySelectorAll('img');

        for (let i = 0; i < buttons.length; i++) {
            const b = buttons[i];
            const runIfEnabled = handler => e => {
                if (b.classList.contains('disabled')) { return; }
                return handler(e);
            };
            const action = b.getAttribute('data-action')?.toLowerCase();
            switch (action) {
                case 'add':
                case 'edit':
                    b.addEventListener('click', runIfEnabled(extendList));
                    break;
                case 'copy':
                    b.addEventListener('click', runIfEnabled(copyValue));
                    break;
                case 'remove':
                    b.addEventListener('click', runIfEnabled(shrinkList));
                    break;
                case 'asc':
                case 'desc':
                    b.addEventListener('click', runIfEnabled(sortDatalist));
                    break;
                case 'reload':
                    b.addEventListener('click', runIfEnabled(loadModels));
                    break;
                case 'test-connection':
                    b.addEventListener('click', runIfEnabled(testConnection));
                    break;
            }
        }
    }
}

function onshowEmbeddedButtonClicked(e) {
    const el = e?.target || document.getElementById('showEmbeddedButton');
    const mainButtonIcon = document.getElementById('mainButtonIcon');
    if (document.getElementById('showEmbeddedButton').checked) {
        mainButtonIcon.classList.remove('invisible');
    } else {
        mainButtonIcon.classList.add('invisible');
    }
    document.dispatchEvent(new CustomEvent('pendingChanges'));
}

async function createNewPrompt(e) {
    const promptSection = document.querySelector('#promptsContainer');
    if (!promptSection) { return; }

    const promptTemplate = document.getElementById('promptTemplate')?.content;
    if (!promptTemplate) {
        console.error(`[${getLineNumber()}]: promptTemplate not found!`);
        return;
    }
    const clone = document.importNode(promptTemplate, true);
    const promptItem1 = promptSection.querySelector('.prompt-item');
    if (promptItem1) {
        promptSection.insertBefore(clone, promptItem1);
    } else {
        promptSection.appendChild(clone);
    }
    const newPromptItem = promptSection.querySelector('.prompt-item')
    newPromptItem?.classList.add('prompt-item-edit');
    newPromptItem.querySelectorAll('.prompt-buttons img')
        ?.forEach(btn => {
            btn.classList.remove('invisible');
            if (["edit", "copy"].includes(btn.dataset.action)) { btn.classList.add('invisible'); }
            btn.addEventListener('click', async (e) => { await applyPromptCardAction(e); });
        });
}

async function applyPromptCardAction(e) {
    const parent = e.target.closest('.prompt-item');
    const action = e.target.getAttribute('data-action');
    const copyBtn = parent.querySelector('img[src="img/copy.svg"][data-action="copy"]');
    const delBtn = parent.querySelector('img[src="img/remove-all.svg"][data-action="delete"]');
    const undoBtn = parent.querySelector('img[src="img/undo.svg"][data-action="undo"]');
    const editBtn = parent.querySelector('img[src="img/edit2.svg"][data-action="edit"]');
    const saveBtn = parent.querySelector('img[src="img/tick.svg"][data-action="save"]');
    const isDeleteActive = e.target.dataset?.action === 'delete' && e.target.classList.contains('delete-active');
    delBtn?.classList?.remove('delete-active');
    if (!parent || !action) { return; }

    const closestSection = e?.target?.closest('section');

    switch (action) {
        case 'copy':
            let data = parent.querySelector('.prompt-body');
            const getParentEvent = () => e;
            navigator.clipboard.writeText(data?.textContent || '')
                .then(() => { showHint(getParentEvent()); })
                .catch(err => console.error(`>>> [${getLineNumber()}] - Failed to copy text: ${err.message}`, err));
            break;
        case 'undo':
            copyBtn.classList.remove('invisible');
            undoBtn.classList.add('invisible');
            editBtn.classList.remove('invisible');
            saveBtn.classList.add('invisible');
            parent.classList.remove('prompt-item-edit');
            parent.querySelectorAll('.js-ptompt-card-item').forEach(el => el.setAttribute('contenteditable', false));
            break;
        case 'edit':
            copyBtn.classList.add('invisible');
            undoBtn.classList.remove('invisible');
            parent.classList.add('prompt-item-edit');
            editBtn.classList.add('invisible');
            saveBtn.classList.remove('invisible');
            parent.querySelectorAll('.js-ptompt-card-item').forEach(el => el.setAttribute('contenteditable', true));
            break;
        case 'save':
            undoBtn.classList.add('invisible');
            copyBtn.classList.remove('invisible');
            editBtn.classList.remove('invisible');
            saveBtn.classList.add('invisible');
            parent.classList.remove('prompt-item-edit');
            parent.querySelectorAll('.js-ptompt-card-item').forEach(el => el.setAttribute('contenteditable', false));
            await savePrompts(closestSection);
            break;

        case 'delete':
            if (isDeleteActive) {
                parent.classList.remove('prompt-item-edit');
                e.target.classList.remove('delete-active');
                parent.remove();
                await savePrompts(closestSection);
            } else {
                e.target.classList.add('delete-active');
                setTimeout(() => { e.target.classList.remove('delete-active'); }, 30000);
                showMessage('Click the same button again to delete it or wait to dismiss the action.');
            }
            break;
    }
}

async function savePrompts(section) {
    if (!section) {
        showMessage('No section provided! Save is not possible!', "error");
        return;
    }
    const storageData = [];
    let storageKey = '';
    switch (section?.id) {
        case 'prompts':
            storageKey = 'aiUserCommands';
            section.querySelectorAll('.prompt-item')?.forEach(item => {
                const cmd = {};
                cmd['commandName'] = item.querySelector('.prompt-title').textContent.toLowerCase().replace(/\s+/g, '-');
                cmd['commandDescription'] = item.querySelector('.prompt-description').textContent;
                cmd['commandBody'] = item.querySelector('.prompt-body').textContent;
                storageData.push(cmd);
            });
            break;
        default:
            console.error(`[${getLineNumber()}]: Missing section id!`, section);
            showMessage('Missing section id!', "error");
            return;
    }

    await chrome.storage.local.set({ [storageKey]: storageData });
    showMessage('Data updated successfully.', 'success');
}

function showDialog(title, options) {
    const dialog = document.getElementById('laiDialog');
    const dlgTitle = document.getElementById('dlgTitle');
    if (dlgTitle) { dlgTitle.textContent = title; }

    const userInput = document.getElementById('dlgValue');
    if (options.selectedValue) { userInput.value = options.selectedValue; };
    userInput.setAttribute("data-options", JSON.stringify(options));
    document.getElementById('dlgIsSelected').checked = options.selectedIndex > 0;

    dialog.showModal();
}

function closeDialog(e) {
    const elId = e.target.id;
    const dialog = document.getElementById('laiDialog');
    const userInput = document.getElementById('dlgValue');
    const dlgIsSelected = document.getElementById('dlgIsSelected');
    if (elId === 'dlgBtnCancel') {
        resetDialog(userInput, dlgIsSelected, dialog);
        return;
    }

    try {
        var options = userInput.getAttribute("data-options");
        options = JSON.parse(options);
        options.newValue = userInput.value.trim();
        options.dlgIsSelected = dlgIsSelected.checked || false;
        refreshTarget(options);
    } catch (e) {
        showMessage(e.message, "error");
        return;
    } finally {
        resetDialog(userInput, dlgIsSelected, dialog);
    }
}

function resetDialog(userInput, dlgIsSelected, dialog) {
    dlgIsSelected.checked = false;
    userInput.value = '';
    userInput.removeAttribute("data-options");
    dialog.close();
}

function refreshTarget(gldValues) {
    if (Object.keys(gldValues).length < 1) { return; }
    const target = document.querySelector(`#${gldValues.targetId || ''}`);
    if (!target || !gldValues?.newValue) { return; }

    if (gldValues?.selectedIndex > 0 && target.options[gldValues.selectedIndex]) {
        target.options[gldValues.selectedIndex].value = gldValues.newValue;
        if (gldValues.dlgIsSelected || false) {
            Array.from(target.options).forEach(opt => opt.removeAttribute('selected'));
            target.options[gldValues.selectedIndex].setAttribute('selected', 'selected');
        }
    } else {
        const op = document.createElement('option');
        op.text = op.value = gldValues.newValue;
        if (gldValues.dlgIsSelected || false) {
            Array.from(target.options).forEach(opt => opt.removeAttribute('selected'));
            op.setAttribute('selected', 'selected');
        }
        target.appendChild(op);
    }
}

// utils

async function fillModelList(models = [], selector = '') {
    if (!selector) {
        showMessage("Missing selector!", "success");
        console.error(`>>> [${getLineNumber()}] - Missing selector! ${selector || 'empty string'}`, models);
        return;
    }

    let modelDataList = document.querySelector(selector);
    if (!modelDataList) {
        console.error(`>>> [${getLineNumber()}] - Cannot find modelList element!`);
        return;
    }

    const laiOptions = await getOptions();
    let activeModelName = laiOptions?.[selector.replace(/^#/, '')];
    let op = modelDataList.options?.[0] || null;
    modelDataList.replaceChildren();
    if (op) {
        modelDataList.appendChild(op);
        op.setAttribute('selected', 'selected');
    }

    const flatModels = Array.isArray(models)
        ? models
        : [
            ...(models?.local || []),
            ...(models?.cloud || [])
        ];

    for (let i = 0; i < flatModels.length; i++) {
        op = document.createElement('option');
        op.value = op.text = flatModels[i]?.name || '';
        op.disabled = !!flatModels[i]?.unavailable || !flatModels[i]?.name;
        if (flatModels[i]?.name === activeModelName) { op.setAttribute('selected', 'selected'); }
        modelDataList.appendChild(op);
    }
}

function extendList(e) {
    let datalist = e.target.closest('div.el-holder');
    datalist = datalist?.querySelector('select');
    if (!datalist) { return; }
    const options = {};

    options.action = e.target.getAttribute('data-action')?.toLowerCase();
    options.targetId = datalist.id;
    if (options.action === 'edit') {
        options.selectedIndex = datalist.selectedIndex;
        options.selectedValue = datalist.selectedIndex >= 0 && datalist.options[datalist.selectedIndex] ? datalist.options[datalist.selectedIndex].value : '';
    } else {
        options.selectedIndex = -1;
        options.selectedValue = '';
    }

    showDialog('test', options);
}

function showSpinner() {
    const spinner = document.querySelector('#spinner');
    if (!spinner) { return; }
    spinner.classList.remove('invisible');
}

function hideSpinner() {
    const spinner = document.querySelector('#spinner');
    if (!spinner) { return; }
    spinner.classList.add('invisible');
}

function showMessage(message, type) {
    const msg = document.querySelector('.message-box');
    if (!msg) {
        console.error(`[${getLineNumber()}]: message-box not found!`);
        return;
    }
    msg.textContent = message;
    msg.classList.remove('invisible', 'success', 'error', 'warning', 'info');
    msg.classList.add(type || 'info');
    setTimeout(() => msg.classList.add('invisible'), 5000);
}

async function testConnection(e) {
    showSpinner();
    let response;
    let url;
    try {
        const container = e.target.closest('.el-holder')
        if (!container) { throw new Error(`Failed to find main element!`); }
        const el = container.querySelector('input[type="url"]') || container.querySelector('select');
        if (!el) { throw new Error(`No API endpoint value found - ${el?.value}!`); }

        if (el.tagName === 'INPUT') {
            url = el.value.trim();
        } else {
            const idx = el.selectedIndex >= 0 ? el.selectedIndex : 0;
            url = el.options[idx]?.value || '';
        }
        if (el.id === 'aiUrl' || cloudKey.isDirect(url)) {
            const result = await settingsCheck.endpoint(url);
            showMessage(result.text, result.problem ? 'error' : 'success');
            return;
        }
        if (!url || !url.startsWith('http')) { throw new Error(`Invalid API endpoint - ${url}!`); }
        url = (new URL(url)).origin;

        response = await fetch(url);
        if (!response.ok) { throw new Error(`Server returned status code ${response.status}`); }
        showMessage(`Connection to ${url} successfull.`, "success");
    } catch (e) {
        showMessage(`Connection to ${url} failed! - ${e.message}`, "error");
        console.error(`>>> [${getLineNumber()}] - ${e.message}`, e);
        console.error(`>>> [${getLineNumber()}] - response`, response);
    } finally {
        hideSpinner();
    }
}

async function deleteStorageCollection(e) {
    if (e.target?.id !== 'deletePromptBtn') {
        console.debug('Delete All skipped: unknown collection.');
        showMessage('Could not find the user prompts collection.', 'error');
        return;
    }
    try {
        await chrome.storage.local.remove('aiUserCommands');
        document.querySelector('#promptsContainer')?.replaceChildren();
        showMessage('All User Prompts have been deleted.', 'success');
    } catch (error) {
        console.debug('Could not delete user prompts.', error);
        showMessage('Could not delete user prompts.', 'error');
    }
}

async function exportAsFile(e) {
    let storageKey;
    let fileName = 'export';
    switch (e.target.id) {
        case 'exportSessions':
            storageKey = 'aiSessions';
            fileName = `localAI_session_export_${(new Date).toISOString().split('T')[0].replace(/\D/g, '')}`;
            break;
        case 'exportPromptBtn':
            storageKey = 'aiUserCommands';
            fileName = `localAI_user_commands_export_${(new Date).toISOString().split('T')[0].replace(/\D/g, '')}`;
            break;
        default:
            break;
    }

    if (!storageKey) {
        console.debug('Export skipped: unknown collection.');
        showMessage('Could not find the collection to export.', 'error');
        return;
    }

    try {
        const obj = await chrome.storage.local.get([storageKey]);
        const json = obj[storageKey] || [];
        downloadJson(json, fileName);
    } catch (error) {
        console.debug('Could not complete the export:', error);
        showMessage(`Export failed - ${error?.message}`, 'error');
    }
}

const FULL_EXPORT_COLLECTIONS = ['laiOptions', 'aiUserCommands', storageSkillsKey, 'scripts'];
const FULL_EXPORT_LABELS = { laiOptions: 'settings', aiUserCommands: 'user prompts', [storageSkillsKey]: 'skills', scripts: 'scripts' };

function exportDateSuffix(date = new Date()) {
    return date.toISOString().split('T')[0].replace(/\D/g, '');
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function downloadJson(json, fileName) {
    downloadOptionsFile(JSON.stringify(json, null, 4), `${fileName}.json`, 'application/json');
}

function downloadOptionsFile(contents, fileName, type) {
    const blob = new Blob([contents], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    try {
        link.click();
    } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

function buildFullExport(stored = {}, version = '', now = new Date()) {
    const data = {};
    FULL_EXPORT_COLLECTIONS.forEach(key => {
        if (Object.prototype.hasOwnProperty.call(stored, key)) { data[key] = stored[key]; }
    });

    return {
        app: 'localAI',
        type: 'full-export',
        formatVersion: 1,
        extensionVersion: version,
        exportedAt: now.toISOString(),
        data
    };
}

function validateFullImport(obj) {
    if (!isPlainObject(obj)) { return { ok: false, error: 'the file does not contain a JSON object' }; }
    if (obj.app !== 'localAI') { return { ok: false, error: 'the file is not a localAI export' }; }
    if (obj.type !== 'full-export') { return { ok: false, error: 'the file is not a full export' }; }
    if (obj.formatVersion !== 1) { return { ok: false, error: `unsupported export format version (${obj.formatVersion})` }; }
    if (!isPlainObject(obj.data)) { return { ok: false, error: 'the export has no data object' }; }

    const keys = FULL_EXPORT_COLLECTIONS.filter(key => Object.prototype.hasOwnProperty.call(obj.data, key));
    const ignoredFunctions = Object.hasOwn(obj.data, 'aiTools');
    if (keys.length < 1 && !ignoredFunctions) { return { ok: false, error: 'the export contains none of the supported collections' }; }
    if (keys.includes('laiOptions') && !isPlainObject(obj.data.laiOptions)) { return { ok: false, error: 'the exported settings are not an object' }; }
    if (keys.includes('aiUserCommands') && !Array.isArray(obj.data.aiUserCommands)) { return { ok: false, error: 'the exported user prompts are not a list' }; }

    if (keys.includes('scripts')) {
        try { userScriptLibrary.validate(obj.data.scripts); }
        catch (error) { return { ok: false, error: error.message }; }
    }
    if (keys.includes(storageSkillsKey)) {
        const skills = obj.data[storageSkillsKey];
        if (!Array.isArray(skills)) { return { ok: false, error: 'the exported skills are not a list' }; }
        const validated = [];
        for (const [index, skill] of skills.entries()) {
            const error = validateSkill(skill, validated);
            if (error) { return { ok: false, error: `skill ${index + 1}: ${error}` }; }
            validated.push({ name: skill.name.trim() });
        }
    }

    return { ok: true, keys, ...(ignoredFunctions && { ignoredFunctions }) };
}

function describeCollections(keys = []) {
    const labels = keys.map(key => FULL_EXPORT_LABELS[key]).filter(Boolean);
    if (labels.length < 2) { return labels[0] || ''; }
    return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

async function exportAllAsFile() {
    try {
        const syncData = await chrome.storage.sync.get(['laiOptions']);
        const localData = await chrome.storage.local.get(['aiUserCommands', storageSkillsKey, 'scripts']);
        const envelope = buildFullExport({ ...syncData, ...localData }, manifest?.version || '', new Date());
        downloadJson(envelope, `localAI_full_export_${exportDateSuffix()}`);
    } catch (err) {
        console.error(`>>> [${getLineNumber()}] - ${err.message}`, err);
        showMessage(`Export failed - ${err?.message}`, 'error');
    }
}

function readFileAsText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => (reader.error ? reject(reader.error) : resolve(reader.result));
        reader.onerror = () => reject(reader.error || new Error('the file could not be read'));
        reader.readAsText(file);
    });
}

async function writeFullImport(data, keys = []) {
    if (keys.includes('laiOptions')) {
        const settings = { ...data.laiOptions };
        delete settings.toolFunc;
        await chrome.storage.sync.set({ [storageOptionKey]: settings });
    }

    if (keys.includes('scripts')) await userScriptLibrary.replace(data.scripts);
    const localData = {};
    if (keys.includes('aiUserCommands')) { localData.aiUserCommands = data.aiUserCommands; }
    if (keys.includes(storageSkillsKey)) {
        localData[storageSkillsKey] = data[storageSkillsKey].map(skill => ({
            ...skill,
            name: skill.name.trim(),
            description: skill.description.trim()
        }));
        await navigator.locks.request(storageSkillsKey, () => chrome.storage.local.set(localData));
    } else if (Object.keys(localData).length > 0) {
        await chrome.storage.local.set(localData);
    }
}

async function refreshAfterFullImport(keys = [], refreshers = {}) {
    const callbacks = { loadSettings, getAiUserCommands, ...refreshers };
    if (keys.includes('laiOptions')) { await callbacks.loadSettings(); }
    if (keys.includes('aiUserCommands')) { await callbacks.getAiUserCommands(); }
}

async function importAllFromFile(file, refreshers) {
    const fileName = file?.name || 'the selected file';
    showSpinner();
    try {
        let parsed;
        try {
            parsed = JSON.parse(await readFileAsText(file));
        } catch (err) {
            console.error(`>>> [${getLineNumber()}] - ${err.message}`, err);
            showMessage(`${fileName} could not be read: ${err?.message}. Nothing was imported.`, 'error');
            return;
        }

        const validation = validateFullImport(parsed);
        if (!validation.ok) {
            console.error(`>>> [${getLineNumber()}] - Rejected full import: ${validation.error}`, parsed);
            showMessage(`${fileName} was rejected: ${validation.error}. Nothing was imported.`, 'error');
            return;
        }

        const ignored = validation.ignoredFunctions ? ' Stored functions in this backup will be ignored.' : '';
        const question = validation.keys.length
            ? `Replace ${describeCollections(validation.keys)} with the contents of ${fileName}?${ignored}`
            : `${fileName} contains only stored functions. Continue without importing them?`;
        if (!window.confirm(question)) {
            console.debug('Full import cancelled.');
            showMessage('Import cancelled. Nothing was changed.', 'info');
            return;
        }

        await writeFullImport(parsed.data, validation.keys);
        await refreshAfterFullImport(validation.keys, refreshers);
        const result = validation.keys.length ? `${fileName} imported successfully.` : 'No collections were imported.';
        showMessage(result + (validation.ignoredFunctions ? ' Stored functions were ignored.' : ''), 'success');
    } catch (err) {
        console.error(`>>> [${getLineNumber()}] - ${err.message}`, err);
        showMessage(`Import failed - ${err?.message}`, 'error');
    } finally {
        hideSpinner();
    }
}

function importUserCommand(e) {
    const fileInput = document.getElementById('fileInput');;
    fileInput.value = '';
    fileInput.dataset.key = e.target.id || 'unknown';
    fileInput.click();
}

async function importFromFile(e) {
    let storageKey = e.target.dataset.key || 'unknown';
    let callback;
    if (storageKey === 'unknown') {
        showMessage("Failed to locate data storage!", "error");
        console.error(`[${getLineNumber()}] - Wrong storage key!`, e.target);
        return;
    }

    const file = e.target.files[0];
    if (!file) {
        showMessage("No file was selected!", "error");
        return;
    }

    switch (storageKey) {
        case 'importAllBtn':
            await importAllFromFile(file);
            return;
        case 'importSessions':
            storageKey = 'aiSessions';
            break;
        case 'importPromptBtn':
            storageKey = 'aiUserCommands';
            callback = getAiUserCommands;
            break;

        default:
            showMessage("Failed to locate data storage!", "error");
            console.error(`[${getLineNumber()}] - Wrong storage key!`, e.target);
            return;
            break;
    }

    var reader = new FileReader();
    reader.onloadend = async () => {
        showSpinner();
        try {
            var json = JSON.parse(reader.result);
            if (storageKey === 'aiSessions' && Array.isArray(json)) {
                for (const session of json) {
                    if (!isPlainObject(session)) { continue; }
                    if (!isPlainObject(session.lastPage)
                        || typeof session.lastPage.domain !== 'string'
                        || typeof session.lastPage.title !== 'string') {
                        delete session.lastPage;
                    } else {
                        session.lastPage = { domain: session.lastPage.domain, title: session.lastPage.title };
                    }
                }
            }
            await chrome.storage.local.set({ [storageKey]: json });

            showMessage(`${file.name} imported successfully.`, 'success');
            if (typeof callback === 'function') { await callback(); }
        } catch (err) {
            console.error(`>>> [${getLineNumber()}] - ${err.message}`, err);
        } finally {
            hideSpinner();
        }
    };

    reader.readAsText(file);
}

function shrinkList(e) {
    let datalist = e.target.closest('div.el-holder');
    datalist = datalist?.querySelector('select');
    if (!datalist || datalist?.options.length < 2) { return; }

    const idx = datalist.selectedIndex;
    if (idx < 1) { return; }
    datalist.remove(idx);
    showMessage("The element was removed from the list.", "success");
}

async function sortDatalist(e) {
    let datalist = e.target.closest('div.el-holder');
    datalist = datalist?.querySelector('select');
    if (!datalist) { return; }
    const optionId = datalist?.id;
    const direction = e.target.getAttribute('data-action');
    if (!['asc', 'desc'].includes(direction)) { return; }

    const options = Array.from(datalist.options);
    if (options?.length === 1) { return; }

    var op0;
    if (/^Select/i.test(options[0].text) || !options[0].text) { op0 = options.shift(); }

    if (direction === 'desc') {
        options.sort((a, b) => b.value.localeCompare(a.value));
    }
    if (direction === 'asc') {
        options.sort((a, b) => a.value.localeCompare(b.value));
    }

    const laiOptions = await getOptions();
    datalist.replaceChildren();
    if (op0) datalist.appendChild(op0);
    options.forEach(option => datalist.appendChild(option));
    const idx = options.findIndex(e => e.value === laiOptions[optionId]);
    datalist.selectedIndex = idx < 0 ? idx : idx + 1;
    showMessage("List sorted successfully.", "success");
}

function copyValue(e) {
    const container = e.target.closest('div.el-holder');
    const field = container?.querySelector('select, input[type="url"]');
    if (!field) { return; }
    const value = field.tagName === 'INPUT'
        ? field.value || ''
        : field.options[field.selectedIndex >= 0 ? field.selectedIndex : 0]?.value || '';
    const getParentEvent = () => e;
    navigator.clipboard.writeText(value)
        .then(() => { showHint(getParentEvent()); })
        .catch(err => console.error(`>>> [${getLineNumber()}] - Failed to copy text: ${err.message}`, err));
}

async function loadModels(e) {
    showSpinner();
    let response;
    let success = false;
    try {
        response = await chrome.runtime.sendMessage({ action: 'getModels', forceRefresh: true, endpoint: document.getElementById('aiUrl')?.value || '' });
        if (response?.status === 'success') {
            await fillModelList(response.models, '#aiModel');
            await fillModelList(response.models, '#embeddingModel');
            await fillModelList(response.models, '#titleGeneratorModel');
            await loadDecisionModelSettings(true);
            success = true;
        } else {
            throw new Error(response?.message || 'Failed to load models');
        }
    } catch (e) {
        console.error(`>>> [${getLineNumber()}] - ${e.message}`, e);
        console.error(`>>> [${getLineNumber()}] - response`, response);
        showMessage(`Failed to load models - ${e.message}`, 'error');
    } finally {
        hideSpinner();
        if (success) {
            showMessage("Model list successfully updated.", "success");
        }
    }
}

function setDecisionModelAvailability(available, message = '') {
    const group = document.getElementById('decisionModelGroup');
    const status = document.getElementById('decisionModelStatus');
    group?.querySelectorAll('input, select, img').forEach(element => {
        if ('disabled' in element) { element.disabled = !available; }
        element.classList.toggle('disabled', !available);
    });
    group?.classList.toggle('disabled', !available);
    if (status) { status.textContent = message; }
}

async function loadDecisionModelSettings(forceRefresh = false) {
    const endpoint = document.getElementById('decisionModelUrl');
    const selectedEndpoint = document.getElementById('aiUrl')?.value || (await getOptions()).aiUrl;
    if (endpoint && !endpoint.value) { endpoint.placeholder = getDecisionModelUrl(selectedEndpoint); }
    let response;
    try { response = await chrome.runtime.sendMessage({ action: 'getDecisionModels', forceRefresh, endpoint: document.getElementById('aiUrl')?.value || '', decisionModelUrl: endpoint?.value || '' }); }
    catch (error) {
        console.debug(`[${getLineNumber()}]: Decision-model availability check failed`, error);
        setDecisionModelAvailability(false, 'Ollama is unreachable.');
        return;
    }
    if (response?.status === 'unsupported') {
        setDecisionModelAvailability(false, 'Not supported. Requires Ollama >= 0.40.6');
        return;
    }
    if (response?.status !== 'success') {
        console.debug(`[${getLineNumber()}]: Decision-model availability check failed`, response);
        setDecisionModelAvailability(false, 'Ollama is unreachable.');
        return;
    }
    setDecisionModelAvailability(true);
    await fillModelList(response.models, '#decisionModel');
    const select = document.getElementById('decisionModel');
    const selected = (await getOptions()).decisionModel;
    if (select && selected && !Array.from(select.options).some(option => option.value === selected)) {
        addSelectOptions(select, { val: selected, isSelected: true });
    }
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
