async function attachOptionsScripts() {
    const lib = userScriptLibrary;
    const field = id => document.getElementById(id);
    field('optionsScriptsForm').addEventListener('submit', event => event.preventDefault());
    const select = field('scriptList');
    const enabled = field('scriptsEnabled');
    const remember = field('rememberScripts');
    const status = field('scriptStatus');
    let scripts = [];
    const unavailable = 'Requires the userScripts permission and Chrome 135+ or Firefox 153+. In Chrome, turn on Allow User Scripts in the extension details.';

    function handle(fn) {
        return async event => {
            try { await fn(event); }
            catch (error) {
                status.textContent = error.message;
                console.warn(error);
            }
        };
    }

    function edit() {
        const script = scripts.find(item => item.name === select.value);
        field('scriptName').value = script?.name ?? '';
        field('scriptDescription').value = script?.description ?? '';
        field('scriptSource').value = script?.source ?? '';
        field('scriptSchema').value = script?.schema ? JSON.stringify(script.schema, null, 2) : '';
        field('deleteScript').disabled = !script;
    }

    async function refresh(name = '') {
        const data = await chrome.storage.local.get(['scripts', 'scriptsEnabled', 'rememberScripts']);
        scripts = data.scripts || [];
        select.replaceChildren(new Option('New script', ''), ...scripts.map(s => new Option(s.name, s.name)));
        select.value = name;
        edit();
        enabled.checked = !!data.scriptsEnabled;
        remember.parentElement.hidden = !lib.canRemember();
        remember.checked = lib.canRemember() && !!data.rememberScripts;
        status.textContent = await lib.available()
            ? (enabled.checked ? 'Scripts enabled.' : 'Scripts disabled.')
            : unavailable;
    }

    async function renderLog() {
        const rows = await lib.log();
        field('scriptLog').textContent = rows.length ? JSON.stringify(rows, null, 2) : 'No runs yet.';
    }

    enabled.onchange = handle(async () => {
        const requested = enabled.checked;
        if (requested) {
            const allowed = await chrome.permissions.request({ permissions: ['userScripts'] }).catch(() => false);
            enabled.checked = allowed && await lib.available();
        }
        await chrome.storage.local.set({ scriptsEnabled: enabled.checked });
        status.textContent = enabled.checked ? 'Scripts enabled.' : requested ? unavailable : 'Scripts disabled.';
    });
    remember.onchange = handle(() => lib.remember(remember.checked));
    select.onchange = edit;
    field('saveScript').onclick = handle(async () => {
        const schema = field('scriptSchema').value.trim();
        const script = { name: field('scriptName').value, description: field('scriptDescription').value,
            source: field('scriptSource').value, ...(schema && { schema: lib.parseJson(schema, 'schema') }) };
        await lib.save(script, select.value);
        await refresh(script.name);
        status.textContent = 'Saved ' + script.name + '.';
    });
    field('deleteScript').onclick = handle(async () => {
        if (!confirm('Delete ' + select.value + '?')) return;
        await lib.save(null, select.value);
        await refresh();
    });
    field('exportScripts').onclick = () => downloadJson(scripts, 'scripts');
    field('importScriptsBtn').onclick = () => field('scriptsFile').click();
    field('scriptsFile').onchange = handle(async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        const list = lib.validate(lib.parseJson(await file.text(), 'file'));
        if (!confirm('Replace all scripts and clear their grants? Review imported code before running it.')) return;
        await lib.replace(list);
    });
    field('clearScriptLog').onclick = handle(async () => {
        if (confirm('Clear the script run log?')) await lib.log(null, true);
    });
    field('exportScriptLog').onclick = handle(async () => downloadJson(await lib.log(), 'script-log'));
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.scripts) void refresh();
        if (changes.scriptLog) void renderLog();
    });
    await refresh();
    await renderLog();
    if (location.hash === '#scripts') await selectOptionsSection('scripts');
}

document.addEventListener('DOMContentLoaded', attachOptionsScripts);
