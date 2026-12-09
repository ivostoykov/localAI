async function quickPromptClicked(e) {
    e.stopImmediatePropagation();
    e.stopPropagation();

    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Shadow root not found!`);
        return;
    }

    closeSessionListOnOutsideClick();
    closeAllDropDownRibbonMenus();
    shadowRoot.querySelector('.prompt-menu')?.remove();

    const tmpl = shadowRoot.querySelector('#promptMenuTemplate');
    if (!tmpl) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Prompt menu template not found!`);
        return;
    }

    const root = getRootElement();
    if (!root) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Sidebar root not found!`);
        return;
    }

    const clone = tmpl.content.cloneNode(true);
    root.appendChild(clone);

    const menu = shadowRoot.querySelector('.prompt-menu');
    if (!menu) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Prompt menu not found!`);
        return;
    }

    await buildPromptList(menu.querySelector('.dynamic-prompt-list'));
    if (!menu.isConnected) { return; }

    const searchInput = menu.querySelector('.search-input')
    if (!searchInput) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Search input not found!`);
        return;
    }

    searchInput.addEventListener('input', quickPromptFilterChanged);
    searchInput.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            e.preventDefault();
            removeQuickPromptMenu(e);
        }
    });
    menu.querySelector('.clear-btn')?.addEventListener('click', clearBtnClicked);
    menu.querySelector('.bottom-cmd')?.addEventListener('click', quickPromptBtnClicked);

    menu.style.zIndex = LAI_MAX_Z_INDEX;

    menu.classList.remove('invisible');
    const maxLeft = document.documentElement.clientWidth - menu.offsetWidth - 8;
    menu.style.left = `${Math.max(8, Math.min(e.clientX + 20, maxLeft))}px`;
    searchInput.focus();

}

async function buildPromptList(list) {
    if (!list) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Dynamic prompt list not found!`);
        return;
    }

    const cmd = await getAiUserCommands();
    cmd?.forEach((c, index) => {
        const promptDiv = document.createElement('div')
        promptDiv.textContent = c.commandName ?? 'Unknown';
        promptDiv.dataset.index = index;
        promptDiv.addEventListener('click', async e => await insertClickedPrompt(e, promptDiv));
        list.appendChild(promptDiv);
    });
}

async function insertClickedPrompt(e, promptDiv) {
    removeQuickPromptMenu(e);
    const cmd = await getAiUserCommands();
    const index = parseInt(promptDiv?.dataset?.index, 10);
    let prompt = cmd?.[index]?.commandBody ?? 'Unknown';
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Shadow root not found!`);
        return;
    }

    const userInput = shadowRoot.querySelector('#laiUserInput')
    if (!userInput) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: User input not found!`);
        return;
    }

    clearSelectedSkills();
    userInput.value = prompt;
    adjustHeight(userInput);
    userInput.focus();
}

function quickPromptFilterChanged(e) {
    const input = e.target;
    const promptMenu = input.closest('.prompt-menu');
    const pronptListItems = Array.from(promptMenu.querySelector('.dynamic-prompt-list')?.children);
    const clearBtn = input.parentElement.querySelector('.clear-btn');
    const val = input.value.trim().toLowerCase();
    if (val) {
        clearBtn?.classList.remove('invisible');
        pronptListItems.forEach(el => {
            if (el.textContent.toLowerCase().indexOf(val) < 0) {
                el.classList.add('invisible');
            } else {
                el.classList.remove('invisible');
            }
        });
    } else {
        clearBtn?.classList.add('invisible');
        removeQuickPromptListFilter(e);
    }
}

async function libraryBtnClicked(e) {
    e.stopImmediatePropagation();
    e.stopPropagation();
    return openSkillsPanel(e.composedPath()[0].closest('#libraryBtn'));
}

async function openSkillsPanel(opener) {
    const root = getShadowRoot();
    const sidebar = root?.querySelector('#laiSidebar');
    const template = root?.getElementById('skillLibraryTemplate');
    const entryTemplate = root?.getElementById('skillEntryTemplate');
    if (!sidebar || !template || !entryTemplate) {
        console.debug('Skills panel or template is unavailable.');
        showMessage('Could not open Skills.', 'error');
        return;
    }

    const existing = sidebar.querySelector('#skillLibrary');
    if (existing) {
        existing.focus();
    } else {
        const panel = template.content.firstElementChild.cloneNode(true);
        laiSetImg(panel.querySelector('.skill-import img'));
        const library = createSkillLibrary();
        const catalogue = panel.querySelector('.skill-catalogue');
        const list = panel.querySelector('.skill-list');
        const form = panel.querySelector('.skill-editor');
        const name = form.querySelector('#skillName');
        const description = form.querySelector('#skillDescription');
        const body = form.querySelector('#skillBody');
        const newButton = panel.querySelector('.skill-new');
        const importButton = panel.querySelector('.skill-import');
        let editing;
        let editorOpener;
        let displayedBody;
        let displayedDescription;
        let renderedSkills;
        let panelUrl = '';
        let runningRecipe = false;
        let runTargets = [];
        let previewState;
        let promptSentListener;

        const preview = panel.querySelector('.skill-recipe-preview');
        const previewTitle = preview.querySelector('.skill-recipe-title');
        const previewMeta = preview.querySelector('.skill-recipe-meta');
        const previewNote = preview.querySelector('.skill-recipe-note');
        const previewTableWrap = preview.querySelector('.skill-recipe-table-wrap');
        const previewHead = preview.querySelector('thead');
        const previewBody = preview.querySelector('tbody');
        const attachButton = preview.querySelector('.skill-recipe-attach');
        const discardButton = preview.querySelector('.skill-recipe-discard');

        async function loadPanelUrl() {
            try {
                const state = await sidebarChannel.request('getHostState');
                panelUrl = typeof state?.url === 'string' ? state.url : '';
            } catch {
                panelUrl = '';
            }
        }

        function renderRunState() {
            for (const target of runTargets) {
                target.button.disabled = runningRecipe || !target.enabled;
                target.button.title = target.title;
                target.button.setAttribute('aria-label', target.title);
            }
        }

        function clearPreview() {
            previewState = undefined;
            preview.hidden = true;
            previewNote.hidden = true;
            previewTableWrap.hidden = true;
            attachButton.hidden = false;
            attachButton.disabled = false;
            discardButton.hidden = false;
        }

        function stopPromptWatch() {
            if (!promptSentListener) { return; }
            document.removeEventListener('laiPromptSent', promptSentListener);
            promptSentListener = undefined;
        }

        function watchNextPrompt() {
            stopPromptWatch();
            promptSentListener = () => {
                promptSentListener = undefined;
                if (previewState?.attached) { clearPreview(); }
            };
            document.addEventListener('laiPromptSent', promptSentListener, { once: true });
        }

        function discardPreview() {
            const id = previewState?.id;
            if (previewState?.attached) {
                attachedRecipeResultId = null;
                stopPromptWatch();
            }
            clearPreview();
            if (id) {
                void chrome.runtime.sendMessage({ action: 'discardRecipeResult', id }).catch(console.debug);
            }
        }

        function showRecipeError(skillName, message) {
            previewState = undefined;
            previewTitle.textContent = `Recipe result from ${skillName}`;
            previewMeta.textContent = '';
            previewNote.textContent = message;
            previewNote.hidden = false;
            previewTableWrap.hidden = true;
            attachButton.hidden = true;
            discardButton.hidden = false;
            preview.hidden = false;
        }

        function showRecipeResult(payload) {
            previewState = { id: payload.id, attached: false };
            previewTitle.textContent = `Recipe result from ${payload.skillName}`;
            previewMeta.textContent = `${payload.rows.length} of ${payload.matched} items · ${payload.url}`;
            const notes = [];
            if (payload.truncatedItems) { notes.push(`Stopped at the item limit (${payload.limit?.items ?? skillRecipeLimits.defaultItems}).`); }
            if (payload.truncatedChars) { notes.push(`Stopped at the character limit (${payload.limit?.chars ?? skillRecipeLimits.defaultChars}).`); }
            if (payload.rows.length > 10) { notes.push('Showing the first 10 rows.'); }
            previewNote.textContent = notes.join(' ');
            previewNote.hidden = notes.length === 0;

            const columns = Array.from(new Set(payload.rows.flatMap(row => Object.keys(row))));
            previewHead.replaceChildren();
            const headRow = document.createElement('tr');
            for (const column of columns) {
                const cell = document.createElement('th');
                cell.scope = 'col';
                cell.textContent = column;
                headRow.appendChild(cell);
            }
            previewHead.appendChild(headRow);
            previewBody.replaceChildren(...payload.rows.slice(0, 10).map(row => {
                const tr = document.createElement('tr');
                for (const column of columns) {
                    const cell = document.createElement('td');
                    cell.textContent = row[column] ?? '—';
                    tr.appendChild(cell);
                }
                return tr;
            }));
            previewTableWrap.hidden = false;
            attachButton.hidden = false;
            attachButton.disabled = false;
            discardButton.hidden = false;
            preview.hidden = false;
        }

        async function runRecipe(skill) {
            if (runningRecipe) { return; }
            runningRecipe = true;
            renderRunState();
            discardPreview();
            try {
                const response = await chrome.runtime.sendMessage({
                    action: 'runSkillRecipe',
                    requestId: crypto.randomUUID(),
                    skillName: skill.name
                });
                if (!response?.ok) {
                    showRecipeError(skill.name, response?.error ?? 'The recipe could not run.');
                    return;
                }
                showRecipeResult(response);
            } catch (error) {
                showRecipeError(skill.name, error?.message ?? 'The recipe could not run.');
            } finally {
                runningRecipe = false;
                renderRunState();
            }
        }

        function openEditor(skill, button, draft = skill) {
            discardPreview();
            editing = skill;
            editorOpener = button;
            name.value = draft?.name ?? '';
            description.value = draft?.description ?? '';
            body.value = draft?.body ?? '';
            displayedBody = body.value;
            displayedDescription = description.value;
            newButton.disabled = true;
            importButton.disabled = true;
            catalogue.hidden = true;
            form.hidden = false;
            name.focus();
        }

        function closeEditor() {
            form.hidden = true;
            catalogue.hidden = false;
            newButton.disabled = false;
            importButton.disabled = false;
            (editorOpener?.isConnected ? editorOpener : newButton).focus();
        }

        async function run(action) {
            panel.inert = true;
            try {
                await action();
            } catch (error) {
                console.debug('Skills operation failed.', error);
                showMessage(error.message, 'error');
            } finally {
                panel.inert = false;
            }
        }

        function closeConfirmation(confirmation, restoreFocus = false) {
            confirmation.hidden = true;
            if (restoreFocus) {
                confirmation.closest('li').querySelector('.skill-delete').focus();
            }
        }

        async function refresh() {
            const skills = await library.list();
            if (!panel.isConnected) { return; }
            await loadPanelUrl();
            const snapshot = JSON.stringify([skills, panelUrl]);
            if (snapshot === renderedSkills) { return; }
            renderedSkills = snapshot;
            runTargets = [];
            list.replaceChildren(...skills.map(skill => {
                const row = entryTemplate.content.firstElementChild.cloneNode(true);
                row.querySelector('.skill-name').textContent = skill.name;
                row.querySelector('.skill-description').textContent = skill.description;
                const confirmation = row.querySelector('.skill-confirmation');
                const editButton = row.querySelector('.skill-edit');
                const deleteButton = row.querySelector('.skill-delete');
                const confirmButton = row.querySelector('.skill-confirm-delete');
                const runButton = row.querySelector('.skill-run');
                const parsed = typeof extractSkillRecipe === 'function' ? extractSkillRecipe(skill.body) : { recipe: null };
                if (!parsed.recipe) {
                    runButton.remove();
                } else {
                    const matches = typeof skillRecipeMatchesUrl === 'function'
                        && skillRecipeMatchesUrl(parsed.recipe.match, panelUrl);
                    const title = matches
                        ? `Run ${skill.name} on this page`
                        : (panelUrl ? `This page does not match ${skill.name}` : 'The page address is unavailable.');
                    runTargets.push({ button: runButton, enabled: matches, title });
                    runButton.addEventListener('click', async () => { await runRecipe(skill); });
                    if (!matches) {
                        runButton.disabled = true;
                        runButton.title = title;
                        runButton.setAttribute('aria-label', title);
                    }
                }
                for (const [button, label] of [
                    [editButton, `View or edit ${skill.name}`],
                    [deleteButton, `Delete ${skill.name}`]
                ]) {
                    button.setAttribute('title', label);
                    button.setAttribute('aria-label', label);
                }
                editButton.addEventListener('click', event => {
                    openEditor(skill, event.composedPath()[0]);
                });
                deleteButton.addEventListener('click', () => {
                    const openConfirmation = list.querySelector('.skill-confirmation:not([hidden])');
                    if (openConfirmation) { closeConfirmation(openConfirmation); }
                    confirmation.hidden = false;
                    confirmButton.focus();
                });
                row.querySelector('.skill-cancel-delete').addEventListener('click', () => {
                    closeConfirmation(confirmation, true);
                });
                confirmButton.addEventListener('click', async () => {
                    await run(async () => {
                        await library.delete(skill.name);
                        await refresh();
                        showMessage('Skill deleted.', 'success');
                    });
                    (confirmButton.isConnected ? confirmButton : newButton).focus();
                });
                return row;
            }));
            panel.querySelector('.skill-empty').hidden = skills.length !== 0;
            renderRunState();
        }

        function onSkillsChanged(changes, areaName) {
            if (areaName === 'local' && changes[storageSkillsKey]) {
                refresh().catch(error => {
                    console.debug('Could not refresh Skills.', error);
                    showMessage('Could not refresh Skills.', 'error');
                });
            }
        }

        function closePanel() {
            if (previewState && !previewState.attached) { discardPreview(); }
            chrome.storage.onChanged?.removeListener(onSkillsChanged);
            panel.remove();
            opener?.focus();
        }

        panel.querySelector('.skill-close').addEventListener('click', closePanel);
        panel.addEventListener('click', event => {
            const confirmation = list.querySelector('.skill-confirmation:not([hidden])');
            if (confirmation && !event.composedPath().includes(confirmation.closest('li'))) {
                const focused = root.activeElement;
                closeConfirmation(confirmation, !focused || confirmation.contains(focused));
            }
        }, { capture: true });
        panel.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                const confirmation = list.querySelector('.skill-confirmation:not([hidden])');
                if (confirmation) { closeConfirmation(confirmation, true); }
                else if (!preview.hidden) { discardPreview(); }
                else if (form.hidden) { closePanel(); }
                else { closeEditor(); }
            }
        });
        newButton.addEventListener('click', event => openEditor(undefined, event.composedPath()[0]));
        importButton.addEventListener('click', event => {
            const button = event.composedPath()[0];
            const ownerDocument = panel.ownerDocument;
            const input = ownerDocument.createElement('input');
            input.type = 'file';
            input.accept = '.md,.markdown,text/markdown';
            input.className = 'skill-import-input';
            input.hidden = true;
            ownerDocument.body.appendChild(input);
            const remove = () => input.remove();
            const fail = message => {
                remove();
                showMessage(message, 'error');
            };
            input.addEventListener('cancel', remove);
            input.addEventListener('change', async () => {
                const file = input.files?.[0];
                if (!file) { remove(); return; }
                if (file.size > skillImportByteLimit) {
                    fail('Choose a SKILL.md file no larger than 256 KiB.');
                    return;
                }
                if (file.size === 0) {
                    fail('This SKILL.md file is empty.');
                    return;
                }
                let text;
                try {
                    text = await readSkillFile(file, ownerDocument.defaultView);
                } catch (error) {
                    console.debug('The selected SKILL.md file could not be read.', error);
                    fail('The selected SKILL.md file could not be read.');
                    return;
                }
                remove();
                openEditor(undefined, button, parseSkillMarkdown(text));
            });
            input.click();
        });
        form.querySelector('.skill-cancel').addEventListener('click', closeEditor);
        name.addEventListener('input', event => {
            const input = event.composedPath()[0];
            const normalised = input.value.toLowerCase().replace(/\s+/g, '-');
            if (input.value !== normalised) { input.value = normalised; }
        });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const skill = {
                name: name.value,
                description: editing && description.value === displayedDescription
                    ? editing.description : description.value,
                body: editing && body.value === displayedBody ? editing.body : body.value
            };
            let saved = false;
            await run(async () => {
                if (editing) { await library.update(editing.name, skill); }
                else { await library.create(skill); }
                saved = true;
                showMessage('Skill saved.', 'success');
                await refresh();
            });
            if (saved) { closeEditor(); }
            else { name.focus(); }
        });
        attachButton.addEventListener('click', async () => {
            if (!previewState || previewState.attached) { return; }
            attachButton.disabled = true;
            try {
                const response = await chrome.runtime.sendMessage({ action: 'attachRecipeResult', id: previewState.id });
                if (!response?.ok) {
                    attachButton.disabled = false;
                    showMessage(response?.error ?? 'Could not attach the result.', 'error');
                    return;
                }
                previewState.attached = true;
                attachedRecipeResultId = previewState.id;
                watchNextPrompt();
                previewNote.textContent = 'Attached. It goes with your next prompt.';
                previewNote.hidden = false;
            } catch (error) {
                attachButton.disabled = false;
                showMessage(error?.message ?? 'Could not attach the result.', 'error');
            }
        });
        discardButton.addEventListener('click', discardPreview);

        sidebar.appendChild(panel);
        chrome.storage.onChanged?.addListener(onSkillsChanged);
        await run(refresh);
        panel.focus();
    }
}

function removeQuickPromptListFilter(e) {
    const promptMenu = e.target.closest('.prompt-menu');
    const pronptListItems = Array.from(promptMenu.querySelector('.dynamic-prompt-list')?.children);
    pronptListItems.forEach(el => el.classList.remove('invisible'));
}

function clearBtnClicked(e) {
    e.target.classList.add('invisible');
    removeQuickPromptListFilter(e);
    const input = e.target.parentElement.querySelector('input');
    input.value = '';
    input.focus();
}

function quickPromptBtnClicked(e) {
    popUserCommandList();
    removeQuickPromptMenu(e);
}

function removeQuickPromptMenu(e) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Shadow root not found!`);
        return;
    }

    const menu = shadowRoot.querySelector('.prompt-menu');
    if (!menu) {
        return;
    }

    menu.remove();
}

function eraseUserInputArea(e) {
    const shadowRoot = getShadowRoot();
    if (!shadowRoot) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: Shadow root not found!`);
        return;
    }

    const userInput = shadowRoot.querySelector('#laiUserInput')
    if (!userInput) {
        console.error(`${manifest?.name ?? "Extension"} - [${getLineNumber()}]: User input not found!`);
        return;
    }

    clearSelectedSkills();
    userInput.value = '';
    adjustHeight(userInput);
    updateStatusBar("User input area updated.");
    setTimeout(resetStatusbar, 2000);
    userInput.focus();
}

function closeQuickPromptListMenu(e) {
    const path = e?.composedPath() ?? [];
    const menu = getShadowRoot()?.querySelector('.prompt-menu');
    if (menu && !path.includes(menu)) { removeQuickPromptMenu(e); }
}

async function debugBtnClicked(e){
    let el = e.composedPath()[0]
    await toggleDebug();
    el = el.tagName === 'IMG' ? el.closest('button') : e.target;
    await debugBtnInit(el);
}

async function pageFilterBtnInit() {
    const shadowRoot = getShadowRoot();
    const el = shadowRoot?.querySelector('#pageFilterBtn');
    if (!el) {
        console.error(`${manifest?.name ?? ""} - [${getLineNumber()}]: Page filter button not found!`);
        return;
    }
    const options = await getOptions();
    el.textContent = (options.contentFilteringEnabled ?? true) ? 'text' : 'html';
}

async function pageFilterBtnClicked(e) {
    let el;
    try {
        if(e){  el = e?.composedPath()?.[0];  }
        else {
            const shadowRoot = getShadowRoot();
            el = shadowRoot?.querySelector('#pageFilterBtn');
        }
        if (!el) {
            console.error(`${manifest?.name ?? ""} - [${getLineNumber()}]: Page filter button not found!`, e?.composedPath());
            return;
        }

        const label = el?.textContent?.trim()?.toLowerCase();
        el.textContent = label === 'html' ? 'text' : 'html';
        const options = await getOptions();
        options["contentFilteringEnabled"] = el?.textContent?.trim()?.toLowerCase() === 'text';
        await setOptions(options);
    } catch (err) {
        console.error(`${manifest?.name ?? ""} - [${getLineNumber()}]: Page filter button error - ${err.message}!`, err);
    }
}

async function handlePageFilterCommand(cmd = ''){
    const options = await getOptions();
    const isContentFilteringEnabled = options.contentFilteringEnabled ?? true;
    if(isContentFilteringEnabled && cmd === "pagetext"){  return;  }
    if(!isContentFilteringEnabled && cmd === "rawpage"){  return;  }
    await pageFilterBtnClicked(null);
}

async function debugBtnInit(btn){
    const options = await getOptions();
    const debug = options?.debug ?? false;
    const debugImg = btn.querySelector('img[data-type="debug"]');
    const noDebugImg = btn.querySelector('img[data-type="nodebug"]');

    if(debug){
        noDebugImg.classList.remove('invisible');
        debugImg.classList.add('invisible');
    } else {
        debugImg.classList.remove('invisible');
        noDebugImg.classList.add('invisible');
    }
}

chrome.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'sync' || changes[storageOptionKey]?.newValue?.debug === undefined) { return; }
    const btn = getShadowRoot()?.querySelector('#debugBtn');
    if (btn) { void debugBtnInit(btn); }
});
