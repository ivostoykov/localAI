const settingsCheck = (() => {
    const guide = 'https://github.com/ivostoykov/localAI/blob/main/docs/install.md';
    const websiteAccess = { origins: ['*://*/*'] };
    const field = id => document.getElementById(id);
    const results = field('settingsResults');
    const problem = (text, link) => ({ problem: true, text, link });
    const deadline = () => AbortSignal.timeout(5000);
    let revision = 0;
    const submissions = new WeakMap();

    const credentials = field('cloudCredentials');
    const password = credentials.querySelector('input');
    const endpointField = field('aiUrl');

    async function refreshCloudKey() {
        const direct = cloudKey.isDirect(endpointField.value);
        credentials.hidden = !direct;
        field('cloudSteps').hidden = !direct;
        field('localSteps').hidden = direct;
        field('startCloud').setAttribute('aria-pressed', String(direct));
        field('startLocal').setAttribute('aria-pressed', String(!direct));
        field('savedCloudKey').hidden = true;
        if (!direct) {
            password.value = '';
            return;
        }
        try {
            const saved = await cloudKey.has();
            field('savedCloudKey').hidden = !saved || !!password.value;
        } catch {
            showMessage('Could not check for a saved Ollama Cloud API key.', 'error');
        }
    }

    endpointField.addEventListener('input', refreshCloudKey);
    password.addEventListener('input', () => {
        if (password.value) field('savedCloudKey').hidden = true;
        else void refreshCloudKey();
    });
    field('cloudKeyForm').addEventListener('submit', event => {
        event.preventDefault();
        field('laiOptionsForm').requestSubmit();
    });
    for (const id of ['startLocal', 'startCloud']) {
        field(id).addEventListener('click', () => {
            endpointField.value = id === 'startCloud' ? 'https://ollama.com/api/chat' : 'http://localhost:11434/api/chat';
            endpointField.dispatchEvent(new Event('input', { bubbles: true }));
            if (id === 'startCloud') password.focus();
        });
    }
    field('removeCloudKey').addEventListener('click', async () => {
        try {
            await cloudKey.remove();
            await refreshCloudKey();
            showMessage('Ollama Cloud API key removed from this browser.', 'success');
        } catch {
            showMessage('Could not remove the Ollama Cloud API key.', 'error');
        }
    });

    async function checkCloudKey(origin) {
        if (password.value) return problem('Select Save before checking the new Ollama Cloud API key.');
        const result = await cloudKey.check(deadline()).catch(() => 'unknown');
        if (result === 'ok') return { text: 'Ollama Cloud accepted the key.', origin };
        if (result === 'missing') return problem('Ollama Cloud needs an API key. Enter it and select Save. Keys are not synced between computers.');
        if (result === 'refused') return problem('Ollama Cloud refused the key.');
        return problem('The Ollama Cloud API key could not be checked. Try again.');
    }

    function link(url, label) {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = label;
        return a;
    }

    function render(rows) {
        const list = document.createElement('ul');
        rows.sort((a, b) => Number(Boolean(b.problem)) - Number(Boolean(a.problem)));
        for (const row of rows) {
            const item = document.createElement('li');
            const label = document.createElement('strong');
            label.textContent = row.problem ? 'Problem: ' : row.info ? 'Info: ' : 'OK: ';
            item.append(label, row.text);
            if (row.permission) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Allow access';
                button.addEventListener('click', async () => {
                    const current = revision;
                    try {
                        const granted = await chrome.permissions.request(websiteAccess);
                        if (current === revision && granted) await check();
                    } catch {
                        if (current === revision) button.after(' Allow website access in your browser’s extension settings.');
                    }
                });
                item.append(' ', button);
            }
            if (row.link) item.append(' ', row.link);
            list.append(item);
        }
        results.replaceChildren(...(rows.length ? [list] : []));
    }

    function showModel(origin, model, signal) {
        return cloudKey.request(origin + '/api/show', {
            method: 'POST', signal, redirect: 'error', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model })
        });
    }

    async function endpoint(value, label = 'Main endpoint', checkPost = true) {
        if (!value) return problem('The main endpoint is empty. Enter the Ollama address, usually http://localhost:11434/api/chat.');
        const url = URL.canParse(value) ? new URL(value) : null;
        if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            return problem(`${label} is invalid. Enter a full address starting with http:// or https://.`);
        }
        const { origin } = url;
        try {
            if (cloudKey.isDirect(origin)) return await checkCloudKey(origin);
            const response = await fetch(origin, { signal: deadline() });
            if (response.status >= 500 || (label === 'Main endpoint' && !response.ok)) {
                return problem(`${label} returned HTTP ${response.status}. Check the address and server settings.`);
            }
            if (checkPost) {
                const show = await showModel(origin, 'local-ai-connection-check', deadline());
                if (show.status >= 500) return problem(`${label} returned HTTP ${show.status}. Check the server and try again.`);
                if (show.status === 403) {
                    return problem(`${label} refused the extension (HTTP 403). Allow the extension in Ollama and restart Ollama.`,
                        link(guide + '#allow-the-extension', 'How to allow the extension'));
                }
            }
            return { text: `${label} responded at ${origin}.`, origin };
        } catch {
            return problem(`${label} did not respond. Check the address and start ${label === 'Main endpoint' ? 'Ollama' : 'the service'}.`);
        }
    }

    async function models(origin, selected) {
        const unavailable = { info: true, text: 'The model could not be checked. This server does not provide an Ollama model list.' };
        const signal = deadline();
        try {
            const { payload } = await fetchModelCataloguePayload(origin, signal);
            if (!Array.isArray(payload?.models) || payload.models.some(model =>
                typeof (model?.name || model?.model) !== 'string')) return unavailable;
            const catalogue = buildCatalogueFromPayload(origin, payload, cloudKey.isDirect(origin) ? 'cloud' : 'local');
            if (selected) {
                const available = { text: `The model “${selected}” is available.` };
                if (findMatchingModelSummary(catalogue, selected)) return available;
                for (const candidate of buildModelNameCandidates(selected, catalogue)) {
                    const response = await showModel(origin, candidate, signal);
                    if (response.ok) return available;
                    if (response.status !== 404) return problem('The model could not be checked. Check the endpoint and try again.');
                }
            }
            if (!catalogue.models.length) {
                if (cloudKey.isDirect(origin)) return problem('No Ollama Cloud models are available. Try Reload models.');
                return problem('No models are available. Download a model and check again.',
                    link(guide + '#download-a-model', 'How to download a model'));
            }
            if (!selected) {
                return { ...problem('No model is selected. Choose one from the model list and select Save.'), choices: catalogue.models };
            }
            return problem(`The model “${selected}” was not found. Reload the model list and choose an available model.`);
        } catch (error) {
            if (error.name === 'SyntaxError' || [404, 405].includes(error.status)) return unavailable;
            return problem('The model list could not be read. Check the endpoint and try Reload models.');
        }
    }

    function formValues() {
        return {
            aiUrl: field('aiUrl').value, aiModel: field('aiModel').value, embedUrl: field('embedUrl').value,
            tika: field('tika').value, decisionModelEnabled: field('decisionModelEnabled').checked,
            decisionModelUrl: field('decisionModelUrl').value
        };
    }

    async function inspect(values, manual) {
        if (!await chrome.permissions.contains(websiteAccess)) {
            const row = problem('Website access is off. Allow access so the extension can reach your servers.');
            row.permission = true;
            if (location.protocol === 'moz-extension:') {
                row.link = link('https://github.com/ivostoykov/localAI/blob/main/ff.md', 'Firefox instructions');
            }
            return [row];
        }
        const main = await endpoint(values.aiUrl.trim());
        const rows = [{ text: 'Website access is on.' }, main];
        if (cloudKey.isDirect(values.aiUrl) && !values.embedUrl?.trim()) {
            rows.push({ info: true, text: 'Searching earlier messages by meaning is unavailable with Ollama Cloud unless you set a separate embedding endpoint.' });
        }
        if (main.problem) return rows;
        const tasks = [models(main.origin, values.aiModel)];
        for (const [value, label] of [[values.embedUrl, 'Embedding endpoint'], [values.tika, 'Document converter'],
            [values.decisionModelEnabled && values.decisionModelUrl, 'Decision model endpoint']]) {
            if (!value || !value.trim()) continue;
            const post = label === 'Embedding endpoint' && URL.canParse(value) && new URL(value).origin !== main.origin;
            tasks.push(endpoint(value.trim(), label, post));
        }
        rows.push(...await Promise.all(tasks));
        if (manual) {
            const allowed = await chrome.permissions.contains({ permissions: ['userScripts'] });
            const { scriptsEnabled } = await chrome.storage.local.get('scriptsEnabled');
            rows.push({ info: true, text: `Scripts are optional. Script permission is ${allowed ? 'on' : 'off'}. Enable scripts is ${scriptsEnabled ? 'on' : 'off'}.` });
        }
        return rows;
    }

    async function check(saved) {
        const current = ++revision;
        results.textContent = saved ? '' : 'Checking settings…';
        try {
            const rows = await inspect(saved || formValues(), !saved);
            if (current !== revision) return;
            if (!saved) {
                const select = field('aiModel');
                const existing = new Set(Array.from(select.options, option => option.value));
                for (const model of rows.find(row => row.choices)?.choices || []) {
                    if (!existing.has(model.name)) select.add(new Option(model.name, model.name));
                }
            }
            render(saved ? rows.filter(row => row.problem) : rows);
        } catch {
            if (current === revision) render([problem('The check could not finish. Choose Check settings to try again.')]);
        }
    }

    field('checkSettings').addEventListener('click', () => check());
    field('laiOptionsForm').addEventListener('submit', event => {
        submissions.set(event, ++revision);
        results.replaceChildren();
    });
    document.addEventListener('changesSaved', event => {
        field('startPanel').hidden = true;
        const { submission, optionsData } = event.detail;
        if (!submissions.has(submission) || submissions.get(submission) === revision) void check(optionsData);
    });
    chrome.storage.sync.get('laiOptions').then(stored => {
        field('startPanel').hidden = stored.laiOptions !== undefined;
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.laiOptions) field('startPanel').hidden = changes.laiOptions.newValue !== undefined;
    });
    return { endpoint, refreshCloudKey };
})();
