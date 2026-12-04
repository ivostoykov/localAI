function attachOptionsSkills() {
    const section = document.getElementById('skills');
    if (!section) { return; }
    const library = createSkillLibrary();
    const list = section.querySelector('#optionsSkillList');
    const template = document.getElementById('optionsSkillRow');
    const editor = document.getElementById('optionsSkillEditor');
    const form = editor.querySelector('form');
    const name = form.querySelector('#optionsSkillName');
    const description = form.querySelector('#optionsSkillDescription');
    const body = form.querySelector('#optionsSkillBody');
    const errorMessage = form.querySelector('#optionsSkillError');
    const newButton = section.querySelector('#newSkillBtn');
    const fileInput = section.querySelector('#skillFiles');
    const report = section.querySelector('#skillImportReport');
    let editing;
    let editorOpener;
    let renderRequest = 0;

    function reportError(error) {
        console.debug('Skills operation failed.', error);
        showMessage(error.message, 'error');
    }

    function openEditor(skill, opener) {
        editing = skill;
        editorOpener = opener;
        editor.querySelector('h2').textContent = skill ? 'Edit skill' : 'New skill';
        name.value = skill?.name ?? '';
        description.value = skill?.description ?? '';
        body.value = skill?.body ?? '';
        errorMessage.hidden = true;
        editor.showModal();
        name.focus();
    }

    function closeConfirmation(confirmation, restoreFocus = false) {
        confirmation.hidden = true;
        if (restoreFocus) { confirmation.parentElement.querySelector('.options-skill-delete').focus(); }
    }

    async function refresh() {
        const request = ++renderRequest;
        const skills = await library.list();
        if (request !== renderRequest) { return; }
        section.querySelector('#skillsEmpty').hidden = skills.length > 0;
        list.replaceChildren(...skills.map(skill => {
            const row = template.content.firstElementChild.cloneNode(true);
            row.querySelector('.options-skill-name').textContent = skill.name;
            row.querySelector('.options-skill-description').textContent = skill.description;
            const edit = row.querySelector('.options-skill-edit');
            const remove = row.querySelector('.options-skill-delete');
            const exportButton = row.querySelector('.options-skill-export');
            const confirmation = row.querySelector('.options-skill-confirm');
            const approve = row.querySelector('.options-skill-approve');
            edit.setAttribute('aria-label', `Edit ${skill.name}`);
            remove.setAttribute('aria-label', `Delete ${skill.name}`);
            exportButton.setAttribute('aria-label', `Export ${skill.name} as SKILL.md`);
            edit.addEventListener('click', () => openEditor(skill, edit));
            exportButton.addEventListener('click', () => {
                downloadOptionsFile(formatSkillMarkdown(skill), `${skill.name}.SKILL.md`, 'text/markdown');
            });
            remove.addEventListener('click', () => {
                confirmation.hidden = false;
                approve.focus();
            });
            row.querySelector('.options-skill-cancel').addEventListener('click', () => closeConfirmation(confirmation, true));
            approve.addEventListener('click', async () => {
                approve.disabled = true;
                try {
                    await library.delete(skill.name);
                    newButton.focus();
                    showMessage('Skill deleted.', 'success');
                } catch (error) {
                    reportError(error);
                    approve.disabled = false;
                    approve.focus();
                }
            });
            return row;
        }));
    }

    section.addEventListener('click', event => {
        const confirmation = list.querySelector('.options-skill-confirm:not([hidden])');
        if (confirmation && !event.composedPath().includes(confirmation.closest('li'))) {
            closeConfirmation(confirmation, confirmation.contains(document.activeElement));
        }
    }, { capture: true });
    section.addEventListener('keydown', event => {
        const confirmation = list.querySelector('.options-skill-confirm:not([hidden])');
        if (event.key === 'Escape' && confirmation) {
            event.preventDefault();
            closeConfirmation(confirmation, true);
        }
    });

    newButton.addEventListener('click', () => openEditor(undefined, newButton));
    editor.querySelector('#cancelSkillBtn').addEventListener('click', () => editor.close());
    editor.addEventListener('close', () => (editorOpener?.isConnected ? editorOpener : newButton).focus());
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const save = form.querySelector('button[type="submit"]');
        if (save.disabled) { return; }
        save.disabled = true;
        const skill = {
            name: name.value,
            description: editing && description.value === editing.description.replace(/\r\n?/g, '\n')
                ? editing.description : description.value,
            body: editing && body.value === editing.body.replace(/\r\n?/g, '\n') ? editing.body : body.value
        };
        try {
            if (editing) { await library.update(editing.name, skill); }
            else { await library.create(skill); }
            editor.close();
            showMessage('Skill saved.', 'success');
        } catch (error) {
            console.debug('Could not save skill.', error);
            errorMessage.textContent = error.message;
            errorMessage.hidden = false;
        } finally {
            save.disabled = false;
        }
    });

    const importButton = section.querySelector('#importSkillsBtn');
    importButton.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const files = Array.from(fileInput.files);
        fileInput.value = '';
        if (!files.length) { return; }
        importButton.disabled = true;
        report.replaceChildren();
        report.hidden = false;
        try {
            for (const file of files) {
                const result = await importSkillFile(file, library);
                const item = document.createElement('li');
                item.textContent = `${file.name} — ${result}`;
                report.appendChild(item);
            }
        } finally {
            importButton.disabled = false;
        }
    });

    section.querySelector('#exportSkillsBtn').addEventListener('click', async () => {
        try {
            const skills = await library.list();
            downloadJson(buildFullExport({ [storageSkillsKey]: skills }, manifest.version), `localAI_skills_${exportDateSuffix()}`);
        } catch (error) { reportError(error); }
    });
    section.querySelector('#deleteSkillsBtn').addEventListener('click', async () => {
        if (!window.confirm('Delete all skills?')) {
            console.debug('Delete All Skills cancelled.');
            showMessage('No skills were deleted.', 'info');
            return;
        }
        try {
            await library.deleteAll();
            showMessage('All skills deleted.', 'success');
        } catch (error) { reportError(error); }
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && changes[storageSkillsKey]) { void refresh().catch(reportError); }
    });
    void refresh().catch(reportError);
}

async function importSkillFile(file, library) {
    if (file.size > skillImportByteLimit) { return 'Too large. Choose a file no larger than 256 KiB.'; }
    if (file.size === 0) { return 'Empty file.'; }

    let text;
    try {
        text = await readSkillFile(file, window);
    } catch (error) {
        console.debug('Could not read skill file.', error);
        return 'Unreadable file.';
    }
    if (!text.trim()) { return 'Empty file.'; }
    const skill = parseSkillMarkdown(text);
    const error = validateSkill(skill);
    if (error) { return `Invalid. ${error}`; }

    try {
        await library.create(skill);
        return 'Imported.';
    } catch (error) {
        console.debug('Could not import skill.', error);
        return error.message === 'A skill with this name already exists.'
            ? `Duplicate name. ${error.message}` : `Import failed. ${error.message}`;
    }
}
