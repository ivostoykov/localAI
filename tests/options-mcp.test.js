import { afterEach, describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const MCP_SOURCE = read('src/options-mcp.js').split("document.addEventListener('DOMContentLoaded'")[0];
let activeDocument;
const openWindows = [];
afterEach(() => {
    while (openWindows.length) { openWindows.pop().close(); }
});

function deferred() {
    let resolve;
    const promise = new Promise(settle => { resolve = settle; });
    return { promise, resolve };
}

const toolView = overrides => ({
    name: 'search_products', title: 'Search products', description: 'Find products by name.',
    enabled: false, alwaysAsks: false, unsupported: null, bytes: 2048, ...overrides
});
const serverView = overrides => ({
    id: 'a', name: 'CRM', url: 'https://crm.example.test/mcp', auth: 'none', hasToken: false,
    omitOrigin: false, status: 'disconnected', protocolVersion: null, serverInfo: null,
    permission: 'ask', default: true, tools: [], toolsUpdatedAt: null, error: null,
    requestedScopes: '', signedIn: false, grantedScopes: null, ...overrides
});

async function loadPage(reply = async () => ({ servers: [] })) {
    const dom = new JSDOM(read('src/options.html'), { runScripts: 'outside-only', url: 'https://options.example.test/' });
    const { window } = dom;
    openWindows.push(window);
    const calls = [];
    let respond = reply;
    window.chrome = {
        runtime: {
            sendMessage: vi.fn(message => {
                calls.push(message);
                return respond(message);
            })
        }
    };
    window.confirm = vi.fn(() => true);
    window.eval(`${MCP_SOURCE}\nwindow.attachOptionsMcp = attachOptionsMcp;`);
    window.attachOptionsMcp();
    activeDocument = window.document;
    return {
        dom,
        window,
        document: window.document,
        calls,
        chrome: window.chrome,
        setRespond: fn => { respond = fn; }
    };
}

const rows = document => Array.from(document.querySelectorAll('#mcpServerList > li'));
const actionLabels = row => Array.from(row.querySelectorAll('.mcp-server-actions button'), button => button.textContent);
const button = (row, label) => Array.from(row.querySelectorAll('.mcp-server-actions button')).find(item => item.textContent === label);
const field = id => activeDocument.getElementById(id);

describe('Options MCP Servers', () => {
    it('lists servers with only the actions valid for each status', async () => {
        const env = await loadPage(async () => ({
            servers: [
                serverView({ id: 'a', name: 'Disconnected', status: 'disconnected' }),
                serverView({ id: 'b', name: 'Connecting', status: 'connecting' }),
                serverView({ id: 'c', name: 'Connected', status: 'connected', protocolVersion: '2025-11-25' }),
                serverView({ id: 'd', name: 'Failed', status: 'error', error: { code: 'unreachable', message: 'The server could not be reached.' } })
            ]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(4));
        const [disconnected, connecting, connected, failed] = rows(env.document);

        expect(actionLabels(disconnected)).toEqual(['Connect', 'Edit', 'Remove']);
        expect(actionLabels(connecting)).toEqual(['Disconnect']);
        expect(actionLabels(connected)).toEqual(['Refresh tools', 'Disconnect', 'Edit', 'Remove']);
        expect(actionLabels(failed)).toEqual(['Connect', 'Refresh tools', 'Disconnect', 'Edit', 'Remove']);
        expect(field('mcpEmpty').hidden).toBe(true);
        expect(connected.querySelector('.mcp-server-status').textContent).toBe('Connected');
        expect(connected.querySelector('.mcp-server-status').getAttribute('role')).toBeNull();
        expect(failed.querySelector('.mcp-server-error').textContent).toBe('The server could not be reached. (unreachable)');
        expect(failed.querySelector('.mcp-server-error').getAttribute('role')).toBeNull();
    });

    it('runs Connect, Refresh tools and Disconnect and shows the returned server', async () => {
        const env = await loadPage(async () => ({ servers: [serverView()] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));

        const tools = [
            { name: 'lookup_company', title: 'Lookup company', description: 'Find a company by name.' },
            { name: 'recent_notes', title: 'Recent notes', description: 'List recent notes.' }
        ];
        env.setRespond(async message => {
            if (message.action === 'mcpConnect') {
                return { server: serverView({ status: 'connected', protocolVersion: '2026-07-28', serverInfo: { name: 'CRM', version: '1.0' }, tools }) };
            }
            if (message.action === 'mcpRefresh') {
                return { server: serverView({ status: 'connected', protocolVersion: '2026-07-28', serverInfo: { name: 'CRM', version: '1.0' }, tools: tools.slice(0, 1) }) };
            }
            return { server: serverView({ status: 'disconnected', hasToken: false }) };
        });

        button(rows(env.document)[0], 'Connect').click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));
        expect(env.calls[1]).toEqual({ action: 'mcpConnect', id: 'a' });
        expect(rows(env.document)[0].querySelector('.mcp-server-tools summary').textContent).toBe('2 tools');
        expect(rows(env.document)[0].querySelector('.mcp-server-meta').textContent).toContain('Protocol 2026-07-28');
        expect(rows(env.document)[0].querySelector('.mcp-server-meta').textContent).toContain('CRM 1.0');

        button(rows(env.document)[0], 'Refresh tools').click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-tools summary').textContent).toBe('1 tool'));
        expect(env.calls[2]).toEqual({ action: 'mcpRefresh', id: 'a' });

        button(rows(env.document)[0], 'Disconnect').click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Disconnected'));
        expect(env.calls[3]).toEqual({ action: 'mcpDisconnect', id: 'a' });
    });

    it('confirms Remove and ignores cancellation', async () => {
        const env = await loadPage(async () => ({ servers: [serverView()] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        env.window.confirm.mockReturnValueOnce(false);
        button(rows(env.document)[0], 'Remove').click();
        expect(env.calls).toHaveLength(1);
        expect(rows(env.document)).toHaveLength(1);

        env.setRespond(async () => ({ removed: true }));
        button(rows(env.document)[0], 'Remove').click();
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(0));
        expect(env.calls[1]).toEqual({ action: 'mcpRemove', id: 'a' });
        expect(env.window.confirm).toHaveBeenLastCalledWith('Remove CRM? This deletes its saved token and cached tools.');
        expect(field('mcpEmpty').hidden).toBe(false);
    });

    it('saves a new server, keeps tokens out of the form and clears them after saving', async () => {
        const env = await loadPage();
        await vi.waitFor(() => expect(env.calls).toHaveLength(1));
        const token = field('mcpToken');
        expect(token.type).toBe('password');
        expect(token.autocomplete).toBe('off');
        expect(token.value).toBe('');
        field('mcpAuth').value = 'bearer';
        field('mcpAuth').dispatchEvent(new env.window.Event('change'));
        expect(field('mcpTokenRow').hidden).toBe(false);
        field('mcpName').value = 'CRM';
        field('mcpUrl').value = 'https://crm.example.test/mcp';
        token.value = 'secret-token';
        field('mcpOmitOrigin').checked = true;
        env.setRespond(async () => ({ server: serverView({ id: 'new', hasToken: true, omitOrigin: true, auth: 'bearer' }) }));
        field('mcpSave').click();
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        expect(env.calls[1]).toEqual({
            action: 'mcpSave',
            server: { name: 'CRM', url: 'https://crm.example.test/mcp', auth: 'bearer', omitOrigin: true, token: 'secret-token' }
        });
        expect(token.value).toBe('');
        expect(field('mcpName').value).toBe('');
        expect(field('mcpUrl').value).toBe('');
        expect(field('mcpOmitOrigin').checked).toBe(false);
        expect(field('mcpAuth').value).toBe('none');
    });

    it('edits a server without filling the saved token and keeps it when the token field is blank', async () => {
        const env = await loadPage(async () => ({ servers: [serverView({ auth: 'bearer', hasToken: true, omitOrigin: true })] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        button(rows(env.document)[0], 'Edit').click();
        expect(field('mcpName').value).toBe('CRM');
        expect(field('mcpUrl').value).toBe('https://crm.example.test/mcp');
        expect(field('mcpAuth').value).toBe('bearer');
        expect(field('mcpOmitOrigin').checked).toBe(true);
        expect(field('mcpToken').value).toBe('');
        expect(field('mcpTokenSaved').hidden).toBe(false);
        expect(field('mcpTokenSaved').textContent).toBe('Token saved.');
        expect(field('mcpTokenRow').hidden).toBe(false);
        expect(field('mcpCancelEdit').hidden).toBe(false);

        env.setRespond(async () => ({ server: serverView({ auth: 'bearer', hasToken: true, omitOrigin: true, name: 'CRM 2' }) }));
        field('mcpName').value = 'CRM 2';
        field('mcpSave').click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-name').textContent).toBe('CRM 2'));
        expect(env.calls[1]).toEqual({
            action: 'mcpSave',
            server: { id: 'a', name: 'CRM 2', url: 'https://crm.example.test/mcp', auth: 'bearer', omitOrigin: true }
        });
        expect(field('mcpToken').value).toBe('');
    });

    it('displays errors with role=status and points to the Origin checkbox without ticking it', async () => {
        const env = await loadPage(async () => ({ servers: [serverView()] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const error = { code: 'origin-rejected', message: 'The server rejected the extension Origin header.' };
        env.setRespond(async () => ({ error, server: serverView({ status: 'error', error }) }));
        button(rows(env.document)[0], 'Connect').click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Error'));
        expect(field('mcpStatus').getAttribute('role')).toBe('status');
        expect(field('mcpStatus').textContent).toContain('The server rejected the extension Origin header. (origin-rejected)');
        expect(field('mcpStatus').textContent).toContain('Connect without the Origin header');
        expect(rows(env.document)[0].querySelector('.mcp-server-error').textContent).toContain('Connect without the Origin header');
        expect(field('mcpOmitOrigin').checked).toBe(false);

        env.setRespond(async () => ({ error: { code: 'invalid-url', message: 'Enter an HTTPS URL, or an HTTP URL on localhost, 127.0.0.0/8 or [::1].' } }));
        field('mcpUrl').value = 'ftp://bad';
        field('mcpToken').value = 'secret';
        field('mcpSave').click();
        await vi.waitFor(() => expect(field('mcpSaveStatus').textContent).toContain('Enter an HTTPS URL'));
        expect(field('mcpSaveStatus').textContent).toContain('(invalid-url)');
        expect(field('mcpStatus').textContent).toContain('(origin-rejected)');
        expect(field('mcpStatus').textContent).not.toContain('Enter an HTTPS URL');
        expect(field('mcpToken').value).toBe('');
    });

    it('renders hostile names, URLs and tool descriptions as text', async () => {
        const hostile = {
            name: '<img src=x onerror="alert(1)">',
            url: 'https://example.test/<script>alert(2)</script>',
            toolName: '<b>bold</b>',
            toolDescription: '<img src=x onerror="alert(3)">'
        };
        const env = await loadPage(async () => ({
            servers: [serverView({
                status: 'connected',
                name: hostile.name,
                url: hostile.url,
                tools: [{ name: hostile.toolName, title: hostile.toolName, description: hostile.toolDescription }]
            })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        expect(row.querySelectorAll('img, b, script')).toHaveLength(0);
        expect(row.querySelector('.mcp-server-name').textContent).toBe(hostile.name);
        expect(row.querySelector('.mcp-server-url').textContent).toBe(hostile.url);
        const tool = row.querySelector('.mcp-server-tools li');
        expect(tool.querySelector('strong').textContent).toBe(hostile.toolName);
        expect(tool.querySelector('p').textContent).toBe(hostile.toolDescription);
        expect(row.querySelector('.mcp-server-tools summary').textContent).toBe('1 tool');
    });

    it('keeps actions independent between servers and allows Disconnect while connecting', async () => {
        const env = await loadPage(async () => ({
            servers: [serverView({ id: 'a', name: 'A' }), serverView({ id: 'b', name: 'B' })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(2));
        const pending = { a: deferred(), b: deferred() };
        env.setRespond(message => pending[message.id].promise);

        button(rows(env.document)[0], 'Connect').click();
        button(rows(env.document)[1], 'Connect').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(3));
        expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connecting…');
        expect(actionLabels(rows(env.document)[0])).toEqual(['Disconnect']);
        expect(button(rows(env.document)[0], 'Disconnect').disabled).toBe(false);
        expect(actionLabels(rows(env.document)[1])).toEqual(['Disconnect']);

        pending.b.resolve({ server: serverView({ id: 'b', name: 'B', status: 'connected' }) });
        await vi.waitFor(() => expect(rows(env.document)[1].querySelector('.mcp-server-status').textContent).toBe('Connected'));
        expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connecting…');

        pending.a.resolve({ server: serverView({ id: 'a', name: 'A', status: 'connected' }) });
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));
    });

    it('ignores late replies after Disconnect and Remove supersede pending work', async () => {
        const env = await loadPage(async () => ({ servers: [serverView()] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const connect = deferred();
        const disconnect = deferred();
        const remove = deferred();
        env.setRespond(message => {
            if (message.action === 'mcpConnect') return connect.promise;
            if (message.action === 'mcpDisconnect') return disconnect.promise;
            return remove.promise;
        });

        button(rows(env.document)[0], 'Connect').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(2));
        button(rows(env.document)[0], 'Disconnect').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(3));
        disconnect.resolve({ server: serverView({ status: 'disconnected' }) });
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Disconnected'));

        button(rows(env.document)[0], 'Remove').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(4));
        remove.resolve({ removed: true });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(0));
        connect.resolve({ server: serverView({ status: 'connected' }) });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(rows(env.document)).toHaveLength(0);
        expect(field('mcpStatus').textContent).toBe('CRM removed.');
    });

    it('reloads the list when the page becomes visible again without resetting the form', async () => {
        const env = await loadPage(async () => ({ servers: [serverView()] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        field('mcpName').value = 'Unsaved name';
        env.setRespond(async () => ({ servers: [serverView({ name: 'Updated' }), serverView({ id: 'b', name: 'Second' })] }));
        Object.defineProperty(env.document, 'visibilityState', { configurable: true, get: () => 'visible' });
        env.document.dispatchEvent(new env.window.Event('visibilitychange'));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(2));
        expect(env.calls[1]).toEqual({ action: 'mcpList' });
        expect(rows(env.document)[0].querySelector('.mcp-server-name').textContent).toBe('Updated');
        expect(field('mcpName').value).toBe('Unsaved name');
    });

    it('keeps all section controls out of the main form, Save and Export All', async () => {
        const env = await loadPage(async () => ({ servers: [serverView({ status: 'connected', tools: [toolView()] })] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const { document, window } = env;
        const mcpForm = document.getElementById('optionsMcpForm');
        expect(document.getElementById('laiOptionsForm').contains(mcpForm)).toBe(false);
        for (const control of document.querySelectorAll('#mcpServers :is(input,textarea,select,button)')) {
            expect(control.form, control.id || control.textContent).toBe(mcpForm);
        }
        expect(mcpForm.dispatchEvent(new window.Event('submit', { cancelable: true }))).toBe(false);

        const chrome = {
            storage: {
                sync: { get: async () => ({}), set: vi.fn() },
                local: { get: async () => ({}) }
            }
        };
        const fieldsCode = read('src/jslib/constants.js').match(/function readModelFields\([\s\S]*?\n}\n/)[0];
        const source = fieldsCode + read('src/options.js').match(/async function saveSettings\([\s\S]*?\n}\n/)[0];
        const save = new Function('chrome', 'storageOptionKey', 'getLineNumber', 'showMessage',
            `${source}\nreturn saveSettings;`)(chrome, 'laiOptions', () => 0, vi.fn());
        field('mcpName').value = 'CRM';
        field('mcpUrl').value = 'https://crm.example.test/mcp';
        field('mcpToken').value = 'secret-token';
        field('mcpAuth').value = 'bearer';
        field('mcpOmitOrigin').checked = true;
        const mainForm = document.getElementById('laiOptionsForm');
        await save({ target: mainForm, preventDefault() {} });
        expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
        const { laiOptions } = chrome.storage.sync.set.mock.calls[0][0];
        expect(Object.keys(laiOptions).filter(key => /mcp/i.test(key))).toEqual([]);
        expect(JSON.stringify(laiOptions)).not.toContain('secret-token');
        expect(Array.from(mainForm.elements).filter(element => element.closest('#mcpServers'))).toEqual([]);

        const collections = read('src/options.js').match(/const FULL_EXPORT_COLLECTIONS = \[[^\]]*\];/)[0];
        const labels = read('src/options.js').match(/const FULL_EXPORT_LABELS = \{[^}]*\};/)[0];
        const build = read('src/options.js').match(/function buildFullExport\([\s\S]*?\n}\n/)[0];
        const suffix = read('src/options.js').match(/function exportDateSuffix\([\s\S]*?\n}\n/)[0];
        const exported = read('src/options.js').match(/async function exportAllAsFile\([\s\S]*?\n}\n/)[0];
        let downloaded;
        const exportAll = new Function('chrome', 'manifest', 'storageSkillsKey', 'downloadJson', 'showMessage', 'getLineNumber',
            `${collections}\n${labels}\n${build}\n${suffix}\n${exported}\nreturn exportAllAsFile;`)(
            {
                storage: {
                    sync: { get: async () => ({ laiOptions: { debug: true } }) },
                    local: { get: vi.fn(async () => ({ aiUserCommands: [], aiSkills: [], scripts: [], mcpServers: [{ token: 'secret-token' }] })) }
                }
            },
            { version: '1.35.14' },
            'aiSkills',
            (json, name) => { downloaded = { json, name }; },
            vi.fn(),
            () => 0
        );
        await exportAll();
        expect(downloaded.name).toMatch(/^localAI_full_export_/);
        expect(Object.keys(downloaded.json.data).filter(key => /mcp/i.test(key))).toEqual([]);
        expect(JSON.stringify(downloaded.json)).not.toContain('secret-token');
    });

    it('keeps keyboard focus after Connect and Disconnect, and moves it after Remove', async () => {
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') {
                return { servers: [serverView({ id: 'a', name: 'A' }), serverView({ id: 'b', name: 'B' })] };
            }
            if (message.action === 'mcpConnect') {
                return { server: serverView({ id: message.id, name: message.id.toUpperCase(), status: 'connected', tools: [] }) };
            }
            if (message.action === 'mcpDisconnect') {
                return { server: serverView({ id: message.id, name: message.id.toUpperCase(), status: 'disconnected' }) };
            }
            return { removed: true };
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(2));
        const rowA = rows(env.document)[0];
        const rowB = rows(env.document)[1];

        const connect = button(rowA, 'Connect');
        connect.focus();
        connect.click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));
        expect(env.document.activeElement).toBe(button(rows(env.document)[0], 'Refresh tools'));

        const disconnect = button(rows(env.document)[0], 'Disconnect');
        disconnect.focus();
        disconnect.click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Disconnected'));
        expect(env.document.activeElement).toBe(button(rows(env.document)[0], 'Connect'));

        const removeA = button(rows(env.document)[0], 'Remove');
        removeA.focus();
        removeA.click();
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        expect(env.document.activeElement).toBe(button(rows(env.document)[0], 'Connect'));

        const removeB = button(rows(env.document)[0], 'Remove');
        removeB.focus();
        removeB.click();
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(0));
        expect(env.document.activeElement).toBe(field('mcpName'));
        expect(rowB).toBeTruthy();
    });

    it('does not move focus if the user moved it elsewhere while an action was pending', async () => {
        const pending = deferred();
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') { return { servers: [serverView()] }; }
            return pending.promise;
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const connect = button(rows(env.document)[0], 'Connect');
        connect.focus();
        connect.click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connecting…'));
        field('mcpName').focus();
        pending.resolve({ server: serverView({ status: 'connected' }) });
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));
        expect(env.document.activeElement).toBe(field('mcpName'));
    });

    it('keeps an open tool list on another server across actions and visibility reloads', async () => {
        const tools = [{ name: 'lookup_company', title: 'Lookup company', description: 'Find a company.' }];
        const env = await loadPage(async message => {
            if (message.action === 'mcpConnect') {
                return { server: serverView({ id: 'a', name: 'A', status: 'connected' }) };
            }
            return {
                servers: [
                    serverView({ id: 'a', name: 'A', status: 'disconnected' }),
                    serverView({ id: 'b', name: 'B', status: 'connected', tools })
                ]
            };
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(2));
        const detailsB = rows(env.document)[1].querySelector('.mcp-server-tools');
        detailsB.open = true;
        button(rows(env.document)[0], 'Connect').click();
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));
        expect(rows(env.document)[1].querySelector('.mcp-server-tools').open).toBe(true);

        Object.defineProperty(env.document, 'visibilityState', { configurable: true, get: () => 'visible' });
        env.document.dispatchEvent(new env.window.Event('visibilitychange'));
        await vi.waitFor(() => expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(2));
        expect(rows(env.document)[1].querySelector('.mcp-server-tools').open).toBe(true);
    });

    it('ignores a stale list reply after Remove, Connect and a new save', async () => {
        for (const scenario of ['remove', 'connect', 'save']) {
            const stale = deferred();
            let phase = 'initial';
            const saved = serverView({ id: 'new', name: 'Saved', status: 'disconnected' });
            const env = await loadPage(message => {
                if (message.action === 'mcpList') {
                    if (phase === 'initial') {
                        return Promise.resolve({ servers: scenario === 'save' ? [] : [serverView()] });
                    }
                    if (phase === 'stale') { return stale.promise; }
                    if (scenario === 'remove') { return Promise.resolve({ servers: [] }); }
                    return Promise.resolve({
                        servers: scenario === 'save' ? [saved] : [serverView({ status: 'connected' })]
                    });
                }
                if (message.action === 'mcpConnect') {
                    return Promise.resolve({ server: serverView({ status: 'connected' }) });
                }
                if (message.action === 'mcpSave') {
                    return Promise.resolve({ server: saved });
                }
                return Promise.resolve({ removed: true });
            });
            await vi.waitFor(() => expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(1));
            await new Promise(resolve => setTimeout(resolve, 0));
            phase = 'stale';
            Object.defineProperty(env.document, 'visibilityState', { configurable: true, get: () => 'visible' });
            env.document.dispatchEvent(new env.window.Event('visibilitychange'));
            await vi.waitFor(() => expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(2));
            phase = 'fresh';

            if (scenario === 'remove') {
                await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
                button(rows(env.document)[0], 'Remove').click();
                await vi.waitFor(() => expect(rows(env.document)).toHaveLength(0));
            } else if (scenario === 'connect') {
                await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
                button(rows(env.document)[0], 'Connect').click();
                await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));
            } else {
                field('mcpName').value = 'Saved';
                field('mcpUrl').value = 'https://saved.example.test/mcp';
                field('mcpSave').click();
                await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
            }

            stale.resolve({ servers: scenario === 'save' ? [] : [serverView()] });
            await vi.waitFor(() => expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(3));
            await new Promise(resolve => setTimeout(resolve, 0));
            if (scenario === 'remove') {
                expect(rows(env.document)).toHaveLength(0);
            } else if (scenario === 'connect') {
                expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected');
            } else {
                expect(rows(env.document)).toHaveLength(1);
                expect(rows(env.document)[0].querySelector('.mcp-server-name').textContent).toBe('Saved');
            }
        }
    });

    it('disables the save form, Cancel edit and Edit buttons while a save is pending', async () => {
        const pending = deferred();
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') { return { servers: [serverView()] }; }
            return pending.promise;
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        button(rows(env.document)[0], 'Edit').click();
        field('mcpName').value = 'Changed';
        field('mcpSave').click();
        await vi.waitFor(() => expect(field('mcpName').disabled).toBe(true));
        for (const id of ['mcpName', 'mcpUrl', 'mcpAuth', 'mcpToken', 'mcpOmitOrigin', 'mcpCancelEdit', 'mcpSave']) {
            expect(field(id).disabled, id).toBe(true);
        }
        expect(button(rows(env.document)[0], 'Edit').disabled).toBe(true);
        expect(button(rows(env.document)[0], 'Connect').disabled).toBe(false);
        pending.resolve({ server: serverView({ name: 'Changed' }) });
        await vi.waitFor(() => expect(field('mcpName').disabled).toBe(false));
        expect(button(rows(env.document)[0], 'Edit').disabled).toBe(false);
    });

    it('returns keyboard focus to Save after a save, unless the user moved it', async () => {
        for (const moved of [false, true]) {
            const pending = deferred();
            const env = await loadPage(async message => {
                if (message.action === 'mcpList') { return { servers: [serverView()] }; }
                return pending.promise;
            });
            await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
            field('mcpSave').focus();
            field('mcpSave').click();
            await vi.waitFor(() => expect(field('mcpSave').disabled).toBe(true));
            env.document.activeElement.blur();
            const connect = button(rows(env.document)[0], 'Connect');
            if (moved) { connect.focus(); }
            pending.resolve({ server: serverView({ id: 'new', name: 'New' }) });
            await vi.waitFor(() => expect(field('mcpSave').disabled).toBe(false));
            expect(env.document.activeElement.textContent).toBe(moved ? 'Connect' : 'Save server');
        }
    });

    it('reloads the list every 2 seconds while a listed server is connecting without a pending action', async () => {
        vi.useFakeTimers();
        try {
            let listCalls = 0;
            const env = await loadPage(async () => {
                listCalls += 1;
                if (listCalls <= 2) { return { servers: [serverView({ status: 'connecting' })] }; }
                return { servers: [serverView({ status: 'error', error: { code: 'cancelled', message: 'The connection was cancelled.' } })] };
            });
            await vi.advanceTimersByTimeAsync(0);
            expect(rows(env.document)).toHaveLength(1);
            expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(1);

            await vi.advanceTimersByTimeAsync(2000);
            expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(2);
            await vi.advanceTimersByTimeAsync(2000);
            expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(3);
            expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Error');
            await vi.advanceTimersByTimeAsync(4000);
            expect(env.calls.filter(call => call.action === 'mcpList')).toHaveLength(3);
        } finally {
            vi.useRealTimers();
        }
    });

    it('shows permissions, tool ticks, always-asks, unsupported reasons, sizes and totals', async () => {
        const tools = [
            toolView({ name: 'search_products', description: 'Find products.', enabled: false, bytes: 2048 }),
            toolView({ name: 'write_note', description: 'Write a note.', enabled: true, alwaysAsks: true, bytes: 4096 }),
            toolView({ name: 'bad_tool', description: 'Bad schema.', enabled: false, unsupported: 'patternProperties', bytes: 1024 })
        ];
        const env = await loadPage(async () => ({
            servers: [serverView({ status: 'connected', permission: 'readonly', tools })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        const select = row.querySelector('.mcp-permission-select');
        expect(select.value).toBe('readonly');
        expect(Array.from(select.options, option => option.textContent)).toEqual([
            'Ask every time',
            'Allow read-only tools without asking'
        ]);
        const items = Array.from(row.querySelectorAll('.mcp-tool'));
        expect(items).toHaveLength(3);
        expect(items[0].querySelector('.mcp-tool-name').textContent).toBe('search_products');
        expect(items[0].querySelector('.mcp-tool-description').textContent).toBe('Find products.');
        expect(items[0].querySelector('.mcp-tool-size').textContent).toBe('2.0 kB');
        expect(items[0].querySelector('.mcp-tool-always').hidden).toBe(true);
        expect(items[0].querySelector('.mcp-tool-enabled').disabled).toBe(false);
        expect(items[0].querySelector('.mcp-tool-enabled').checked).toBe(false);
        expect(items[1].querySelector('.mcp-tool-always').hidden).toBe(false);
        expect(items[1].querySelector('.mcp-tool-always').textContent).toBe('Always asks');
        expect(items[1].querySelector('.mcp-tool-enabled').checked).toBe(true);
        expect(items[2].querySelector('.mcp-tool-enabled').disabled).toBe(true);
        expect(items[2].querySelector('.mcp-tool-reason').textContent).toBe('Unsupported: patternProperties');
        expect(items[2].querySelector('.mcp-tool-reason').hidden).toBe(false);
        expect(row.querySelector('.mcp-server-summary').textContent).toBe('1 of 3 tools ticked · 4.0 kB · about 1024 tokens');
        expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 4.0 kB · about 1024 tokens');
        expect(row.querySelector('.mcp-server-warning')).toBeNull();
        expect(field('mcpTotalWarning')).toBeNull();
        expect(row.querySelector('.mcp-server-tools summary').textContent).toBe('3 tools');
        expect(row.querySelector('.mcp-tool-filter').hidden).toBe(true);
    });

    it('saves ticks and permissions at once and reports tool and permission errors with codes', async () => {
        const initialTools = [toolView({ name: 'first' }), toolView({ name: 'bad', unsupported: 'anyOf' })];
        const env = await loadPage(async () => ({
            servers: [serverView({ status: 'connected', tools: initialTools })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        let row = rows(env.document)[0];
        const firstCheckbox = row.querySelectorAll('.mcp-tool-enabled')[0];
        const badCheckbox = row.querySelectorAll('.mcp-tool-enabled')[1];
        expect(badCheckbox.disabled).toBe(true);
        badCheckbox.checked = true;
        badCheckbox.dispatchEvent(new env.window.Event('change'));
        expect(env.calls).toHaveLength(1);
        expect(badCheckbox.checked).toBe(false);

        const updatedTools = [
            toolView({ name: 'first', enabled: true }),
            toolView({ name: 'bad', unsupported: 'anyOf' })
        ];
        env.setRespond(async message => {
            if (message.action === 'mcpSetTool') {
                return { server: serverView({ status: 'connected', tools: updatedTools }) };
            }
            if (message.action === 'mcpSetPermission') {
                return { server: serverView({ status: 'connected', permission: 'readonly', tools: updatedTools }) };
            }
            return { servers: [] };
        });
        firstCheckbox.checked = true;
        firstCheckbox.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(env.calls).toHaveLength(2));
        expect(env.calls[1]).toEqual({ action: 'mcpSetTool', id: 'a', name: 'first', enabled: true });
        expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 2.0 kB · about 512 tokens');

        row = rows(env.document)[0];
        const select = row.querySelector('.mcp-permission-select');
        select.value = 'readonly';
        select.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(env.calls).toHaveLength(3));
        expect(env.calls[2]).toEqual({ action: 'mcpSetPermission', id: 'a', permission: 'readonly' });

        env.setRespond(async message => {
            if (message.action === 'mcpSetTool') {
                return {
                    error: { code: 'unsupported-tool', message: 'This tool uses an unsupported schema.' },
                    server: serverView({ status: 'connected', permission: 'readonly', tools: updatedTools })
                };
            }
            return {
                error: { code: 'invalid-permission', message: 'Choose a valid permission.' },
                server: serverView({ status: 'connected', permission: 'readonly', tools: updatedTools })
            };
        });
        row = rows(env.document)[0];
        const second = row.querySelectorAll('.mcp-tool-enabled')[0];
        second.checked = false;
        second.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(field('mcpStatus').textContent).toContain('(unsupported-tool)'));
        const permission = row.querySelector('.mcp-permission-select');
        permission.value = 'ask';
        permission.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(field('mcpStatus').textContent).toContain('(invalid-permission)'));
        expect(field('mcpStatus').getAttribute('role')).toBe('status');
    });

    it('serialises rapid ticks in order and keeps focus, open list and scroll', async () => {
        const tools = [
            toolView({ name: 'one', bytes: 1024 }),
            toolView({ name: 'two', bytes: 1024 }),
            toolView({ name: 'three', bytes: 1024 })
        ];
        const pending = [];
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') { return { servers: [serverView({ status: 'connected', tools })] }; }
            const gate = deferred();
            pending.push(gate);
            return gate.promise;
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        const details = row.querySelector('.mcp-server-tools');
        details.open = true;
        const container = row.closest('.container');
        container.scrollTop = 80;
        const boxes = Array.from(row.querySelectorAll('.mcp-tool-enabled'));
        boxes[0].focus();
        boxes[0].checked = true;
        boxes[0].dispatchEvent(new env.window.Event('change'));
        boxes[1].checked = true;
        boxes[1].dispatchEvent(new env.window.Event('change'));
        boxes[1].focus();
        boxes[0].checked = false;
        boxes[0].dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(env.calls).toHaveLength(2));
        expect(env.calls[1]).toEqual({ action: 'mcpSetTool', id: 'a', name: 'one', enabled: true });
        expect(boxes[0].checked).toBe(false);
        expect(boxes[1].checked).toBe(true);
        expect(env.document.activeElement).toBe(boxes[1]);

        pending[0].resolve({
            server: serverView({
                status: 'connected',
                tools: [toolView({ name: 'one', enabled: true, bytes: 1024 }), toolView({ name: 'two', bytes: 1024 }), toolView({ name: 'three', bytes: 1024 })]
            })
        });
        await vi.waitFor(() => expect(env.calls).toHaveLength(3));
        expect(env.calls[2]).toEqual({ action: 'mcpSetTool', id: 'a', name: 'two', enabled: true });
        expect(rows(env.document)[0].querySelectorAll('.mcp-tool-enabled')[0].checked).toBe(false);
        expect(rows(env.document)[0].querySelectorAll('.mcp-tool-enabled')[1].checked).toBe(true);

        pending[1].resolve({
            server: serverView({
                status: 'connected',
                tools: [toolView({ name: 'one', enabled: true, bytes: 1024 }), toolView({ name: 'two', enabled: true, bytes: 1024 }), toolView({ name: 'three', bytes: 1024 })]
            })
        });
        await vi.waitFor(() => expect(env.calls).toHaveLength(4));
        expect(env.calls[3]).toEqual({ action: 'mcpSetTool', id: 'a', name: 'one', enabled: false });

        pending[2].resolve({
            server: serverView({
                status: 'connected',
                tools: [toolView({ name: 'one', enabled: false, bytes: 1024 }), toolView({ name: 'two', enabled: true, bytes: 1024 }), toolView({ name: 'three', bytes: 1024 })]
            })
        });
        await vi.waitFor(() => expect(field('mcpTotalSummary').textContent).toContain('1 tools ticked'));
        expect(rows(env.document)[0].querySelectorAll('.mcp-tool-enabled')[0].checked).toBe(false);
        expect(rows(env.document)[0].querySelectorAll('.mcp-tool-enabled')[1].checked).toBe(true);
        expect(env.document.activeElement).toBe(rows(env.document)[0].querySelectorAll('.mcp-tool-enabled')[1]);
        expect(rows(env.document)[0].querySelector('.mcp-server-tools').open).toBe(true);
        expect(container.scrollTop).toBe(80);
    });

    it('shows a filter only for more than ten tools and filters by name, title and description', async () => {
        const many = Array.from({ length: 12 }, (_, index) => toolView({
            name: `tool_${index}`,
            title: index === 3 ? 'Alpha title' : '',
            description: index === 7 ? 'Contains alpha in description' : 'Plain description'
        }));
        const env = await loadPage(async () => ({ servers: [serverView({ status: 'connected', tools: many })] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        const filterLabel = row.querySelector('.mcp-tool-filter');
        const filterInput = row.querySelector('.mcp-tool-filter-input');
        expect(filterLabel.hidden).toBe(false);
        expect(row.querySelectorAll('.mcp-tool')).toHaveLength(12);
        filterInput.focus();
        filterInput.value = 'alpha';
        filterInput.dispatchEvent(new env.window.Event('input'));
        const visible = Array.from(row.querySelectorAll('.mcp-tool')).filter(item => !item.hidden);
        expect(visible).toHaveLength(2);
        expect(visible.map(item => item.querySelector('.mcp-tool-name').textContent)).toEqual(['tool_3', 'tool_7']);
        expect(env.document.activeElement).toBe(filterInput);
        filterInput.value = 'tool_11';
        filterInput.dispatchEvent(new env.window.Event('input'));
        expect(Array.from(row.querySelectorAll('.mcp-tool')).filter(item => !item.hidden)).toHaveLength(1);
        filterInput.value = '';
        filterInput.dispatchEvent(new env.window.Event('input'));
        expect(Array.from(row.querySelectorAll('.mcp-tool')).filter(item => !item.hidden)).toHaveLength(12);
    });

    it('counts only connected servers with the default on and keeps size estimates without fixed warnings', async () => {
        const big = [toolView({ name: 'big', enabled: true, bytes: 16 * 1024 + 1 })];
        const env = await loadPage(async () => ({
            servers: [
                serverView({ id: 'on', status: 'connected', tools: big }),
                serverView({ id: 'off', status: 'connected', default: false, tools: big }),
                serverView({ id: 'disconnected', status: 'disconnected', tools: big })
            ]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(3));
        expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 16.0 kB · about 4097 tokens');
        for (const row of rows(env.document)) {
            expect(row.querySelector('.mcp-server-warning')).toBeNull();
        }
        expect(field('mcpTotalWarning')).toBeNull();
        expect(rows(env.document)[0].querySelector('.mcp-server-default-checkbox').checked).toBe(true);
        expect(rows(env.document)[1].querySelector('.mcp-server-default-checkbox').checked).toBe(false);
    });

    it('saves the default through the mutation queue and reverts on failure', async () => {
        const tool = [toolView({ name: 'one', enabled: true, bytes: 2048 })];
        const pending = [];
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') {
                return { servers: [
                    serverView({ id: 'a', name: 'A', status: 'connected', default: true, tools: tool }),
                    serverView({ id: 'b', name: 'B', status: 'connected', default: false, tools: tool })
                ] };
            }
            if (message.action === 'mcpSetDefault') {
                const gate = deferred();
                pending.push(gate);
                return gate.promise;
            }
            return { servers: [] };
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(2));
        expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 2.0 kB · about 512 tokens');
        const firstCheckbox = rows(env.document)[0].querySelector('.mcp-server-default-checkbox');
        const secondCheckbox = rows(env.document)[1].querySelector('.mcp-server-default-checkbox');
        firstCheckbox.checked = false;
        firstCheckbox.dispatchEvent(new env.window.Event('change'));
        secondCheckbox.checked = true;
        secondCheckbox.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(env.calls.some(call => call.action === 'mcpSetDefault')).toBe(true));
        expect(env.calls.find(call => call.action === 'mcpSetDefault')).toEqual({ action: 'mcpSetDefault', id: 'a', enabled: false });
        expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 2.0 kB · about 512 tokens');
        pending[0].resolve({ server: serverView({ id: 'a', name: 'A', status: 'connected', default: false, tools: tool }) });
        await vi.waitFor(() => expect(env.calls.filter(call => call.action === 'mcpSetDefault')).toHaveLength(2));
        expect(env.calls.filter(call => call.action === 'mcpSetDefault')[1]).toEqual({ action: 'mcpSetDefault', id: 'b', enabled: true });
        pending[1].resolve({ server: serverView({ id: 'b', name: 'B', status: 'connected', default: true, tools: tool }) });
        await vi.waitFor(() => expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 2.0 kB · about 512 tokens'));
        expect(rows(env.document)[0].querySelector('.mcp-server-default-checkbox').checked).toBe(false);
        expect(rows(env.document)[1].querySelector('.mcp-server-default-checkbox').checked).toBe(true);

        env.setRespond(async message => {
            if (message.action === 'mcpList') {
                return { servers: [
                    serverView({ id: 'a', name: 'A', status: 'connected', default: true, tools: tool })
                ] };
            }
            return { error: { code: 'invalid-permission', message: 'Choose a valid permission.' } };
        });
        Object.defineProperty(env.document, 'visibilityState', { configurable: true, get: () => 'visible' });
        env.document.dispatchEvent(new env.window.Event('visibilitychange'));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const checkbox = rows(env.document)[0].querySelector('.mcp-server-default-checkbox');
        checkbox.checked = false;
        checkbox.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(field('mcpStatus').textContent).toContain('(invalid-permission)'));
        expect(rows(env.document)[0].querySelector('.mcp-server-default-checkbox').checked).toBe(true);
        expect(field('mcpTotalSummary').textContent).toBe('Total: 1 tools ticked · 2.0 kB · about 512 tokens');
    });

    it('asks for a ticked tool when a connected server has none', async () => {
        const tools = [toolView({ name: 'one', enabled: false })];
        const env = await loadPage(async () => ({
            servers: [serverView({ status: 'connected', tools })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const hint = rows(env.document)[0].querySelector('.mcp-server-hint');
        expect(hint.hidden).toBe(false);
        expect(hint.textContent).toBe('Connected. Tick at least one tool to use this server.');
        env.setRespond(async () => ({
            server: serverView({ status: 'connected', tools: [toolView({ name: 'one', enabled: true })] })
        }));
        const checkbox = rows(env.document)[0].querySelector('.mcp-tool-enabled');
        checkbox.checked = true;
        checkbox.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-hint').hidden).toBe(true));
    });

    it('renders hostile tool names, descriptions and unsupported reasons as text', async () => {
        const hostile = '<img src=x onerror="alert(1)">';
        const tools = [
            toolView({ name: hostile, title: hostile, description: hostile, alwaysAsks: true }),
            toolView({ name: 'bad', description: hostile, unsupported: `<b>${hostile}</b>` })
        ];
        const env = await loadPage(async () => ({ servers: [serverView({ status: 'connected', tools })] }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        expect(row.querySelectorAll('img, b, script')).toHaveLength(0);
        const items = Array.from(row.querySelectorAll('.mcp-tool'));
        expect(items[0].querySelector('.mcp-tool-name').textContent).toBe(hostile);
        expect(items[0].querySelector('.mcp-tool-description').textContent).toBe(hostile);
        expect(items[1].querySelector('.mcp-tool-reason').textContent).toBe(`Unsupported: <b>${hostile}</b>`);
    });

    it('round-trips the OAuth form, scopes field and payload', async () => {
        const env = await loadPage();
        await vi.waitFor(() => expect(env.calls).toHaveLength(1));
        expect(field('mcpScopesRow').hidden).toBe(true);
        expect(Array.from(field('mcpAuth').options, option => option.value)).toEqual(['none', 'bearer', 'oauth']);
        expect(Array.from(field('mcpAuth').options, option => option.textContent)).toEqual(['None', 'Bearer token', 'Sign in (OAuth)']);

        field('mcpAuth').value = 'oauth';
        field('mcpAuth').dispatchEvent(new env.window.Event('change'));
        expect(field('mcpScopesRow').hidden).toBe(false);
        expect(field('mcpTokenRow').hidden).toBe(true);
        expect(field('mcpScopes').value).toBe('');

        field('mcpName').value = 'Product Hunt';
        field('mcpUrl').value = 'https://mcp.producthunt.com/mcp';
        field('mcpScopes').value = 'mcp:account launches:read';
        field('mcpOmitOrigin').checked = true;
        env.setRespond(async () => ({
            server: serverView({
                id: 'new', name: 'Product Hunt', url: 'https://mcp.producthunt.com/mcp',
                auth: 'oauth', omitOrigin: true, requestedScopes: 'mcp:account launches:read', signedIn: false
            })
        }));
        field('mcpSave').click();
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        expect(env.calls[1]).toEqual({
            action: 'mcpSave',
            server: {
                name: 'Product Hunt', url: 'https://mcp.producthunt.com/mcp', auth: 'oauth',
                omitOrigin: true, scopes: 'mcp:account launches:read'
            }
        });
        expect(field('mcpAuth').value).toBe('none');
        expect(field('mcpScopes').value).toBe('');
        expect(field('mcpScopesRow').hidden).toBe(true);
    });

    it('edits an OAuth server keeping its type and scopes', async () => {
        const env = await loadPage(async () => ({
            servers: [serverView({
                auth: 'oauth', status: 'connected',
                requestedScopes: 'mcp:account', signedIn: true, grantedScopes: ['mcp:account']
            })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        expect(actionLabels(row)).toEqual(['Refresh tools', 'Disconnect', 'Edit', 'Remove']);
        expect(row.querySelector('.mcp-server-meta').textContent).toContain('Sign in (OAuth) · Signed in · Permissions: mcp:account');
        button(row, 'Edit').click();
        expect(field('mcpAuth').value).toBe('oauth');
        expect(field('mcpScopesRow').hidden).toBe(false);
        expect(field('mcpScopes').value).toBe('mcp:account');
        expect(field('mcpTokenRow').hidden).toBe(true);

        env.setRespond(async () => ({
            server: serverView({
                auth: 'oauth', requestedScopes: 'mcp:account launches:read', signedIn: true, grantedScopes: ['mcp:account']
            })
        }));
        field('mcpScopes').value = 'mcp:account launches:read';
        field('mcpSave').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(2));
        expect(env.calls[1]).toEqual({
            action: 'mcpSave',
            server: {
                id: 'a', name: 'CRM', url: 'https://crm.example.test/mcp', auth: 'oauth',
                omitOrigin: false, scopes: 'mcp:account launches:read'
            }
        });
    });

    it('shows each OAuth row state and safely renders scope text', async () => {
        const hostile = '<img src=x onerror="alert(1)">';
        const env = await loadPage(async () => ({
            servers: [
                serverView({ id: 'a', auth: 'oauth', signedIn: false, grantedScopes: null }),
                serverView({ id: 'b', auth: 'oauth', signedIn: true, grantedScopes: ['mcp:account', 'launches:read'] }),
                serverView({ id: 'c', auth: 'oauth', signedIn: true, grantedScopes: [] }),
                serverView({ id: 'd', auth: 'oauth', signedIn: true, grantedScopes: null, requestedScopes: hostile }),
                serverView({ id: 'e', auth: 'oauth', signedIn: true, grantedScopes: [hostile] })
            ]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(5));
        const [notSignedIn, granted, emptyGrant, unknownGrant, hostileGrant] = rows(env.document);
        expect(actionLabels(notSignedIn)).toEqual(['Sign in and connect', 'Edit', 'Remove']);
        expect(notSignedIn.querySelector('.mcp-server-meta').textContent).toContain('Not signed in');
        expect(notSignedIn.querySelector('.mcp-server-meta').textContent).not.toContain('Permissions:');
        expect(actionLabels(granted)[0]).toBe('Connect');
        expect(granted.querySelector('.mcp-server-meta').textContent).toContain('Permissions: mcp:account launches:read');
        expect(emptyGrant.querySelector('.mcp-server-meta').textContent).toContain('Permissions: none');
        expect(unknownGrant.querySelector('.mcp-server-meta').textContent).toContain('Signed in');
        expect(unknownGrant.querySelector('.mcp-server-meta').textContent).not.toContain('Permissions:');
        expect(hostileGrant.querySelectorAll('img, script')).toHaveLength(0);
        expect(hostileGrant.querySelector('.mcp-server-meta').textContent).toContain(`Permissions: ${hostile}`);

        button(hostileGrant, 'Edit').click();
        expect(field('mcpScopes').value).toBe('');
        expect(hostileGrant.querySelectorAll('img, script')).toHaveLength(0);
    });

    it('shows a pending sign-in, cancels it with Disconnect and shows it again after reopening', async () => {
        const connect = deferred();
        const disconnect = deferred();
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') { return { servers: [serverView({ auth: 'oauth', signedIn: false })] }; }
            if (message.action === 'mcpConnect') { return connect.promise; }
            return disconnect.promise;
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        let row = rows(env.document)[0];
        expect(row.querySelector('.mcp-server-hint').hidden).toBe(true);
        button(row, 'Sign in and connect').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(2));
        expect(env.calls[1]).toEqual({ action: 'mcpConnect', id: 'a' });
        expect(row.querySelector('.mcp-server-status').textContent).toBe('Connecting…');
        expect(row.querySelector('.mcp-server-hint').hidden).toBe(false);
        expect(row.querySelector('.mcp-server-hint').textContent).toContain('Finish signing in in the window that opened');
        expect(actionLabels(row)).toEqual(['Disconnect']);
        expect(button(row, 'Disconnect').disabled).toBe(false);

        button(row, 'Disconnect').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(3));
        expect(env.calls[2]).toEqual({ action: 'mcpDisconnect', id: 'a' });
        disconnect.resolve({ server: serverView({ auth: 'oauth', signedIn: false, status: 'disconnected' }) });
        await vi.waitFor(() => expect(row.querySelector('.mcp-server-status').textContent).toBe('Disconnected'));
        connect.resolve({
            error: { code: 'cancelled', message: 'The sign-in was cancelled.' },
            server: serverView({ auth: 'oauth', signedIn: false, status: 'disconnected' })
        });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(row.querySelector('.mcp-server-status').textContent).toBe('Disconnected');
        expect(row.querySelector('.mcp-server-hint').hidden).toBe(true);

        const reopened = await loadPage(async message => {
            if (message.action === 'mcpList') {
                return { servers: [serverView({ auth: 'oauth', signedIn: false, status: 'connecting' })] };
            }
            return { server: serverView({ auth: 'oauth', signedIn: false, status: 'disconnected' }) };
        });
        await vi.waitFor(() => expect(rows(reopened.document)).toHaveLength(1));
        row = rows(reopened.document)[0];
        expect(row.querySelector('.mcp-server-status').textContent).toBe('Connecting…');
        expect(row.querySelector('.mcp-server-hint').hidden).toBe(false);
        expect(actionLabels(row)).toEqual(['Disconnect']);
        button(row, 'Disconnect').click();
        await vi.waitFor(() => expect(reopened.calls).toHaveLength(2));
        expect(reopened.calls[1]).toEqual({ action: 'mcpDisconnect', id: 'a' });
    });

    it('hides the sign-in hint when a signed-in server connects', async () => {
        const connect = deferred();
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') {
                return { servers: [serverView({ auth: 'oauth', signedIn: true, status: 'disconnected' })] };
            }
            return connect.promise;
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        let row = rows(env.document)[0];
        expect(actionLabels(row)[0]).toBe('Connect');
        button(row, 'Connect').click();
        await vi.waitFor(() => expect(env.calls).toHaveLength(2));
        expect(row.querySelector('.mcp-server-status').textContent).toBe('Connecting…');
        expect(row.querySelector('.mcp-server-hint').hidden).toBe(true);
        expect(actionLabels(row)).toEqual(['Disconnect']);
        expect(button(row, 'Disconnect').disabled).toBe(false);
        connect.resolve({ server: serverView({ auth: 'oauth', signedIn: true, status: 'connected' }) });
        await vi.waitFor(() => expect(rows(env.document)[0].querySelector('.mcp-server-status').textContent).toBe('Connected'));

        const reopened = await loadPage(async () => ({
            servers: [serverView({ auth: 'oauth', signedIn: true, status: 'connecting' })]
        }));
        await vi.waitFor(() => expect(rows(reopened.document)).toHaveLength(1));
        row = rows(reopened.document)[0];
        expect(row.querySelector('.mcp-server-hint').hidden).toBe(true);
        expect(actionLabels(row)).toEqual(['Disconnect']);
        expect(button(row, 'Disconnect').disabled).toBe(false);
    });

    it('hides the previous error while a new connection runs', async () => {
        const connect = deferred();
        const error = { code: 'sign-in-cancelled', message: 'Sign-in was cancelled.' };
        const failed = serverView({ auth: 'oauth', status: 'error', error });
        const replies = [Promise.resolve({ error, server: failed }), connect.promise];
        const env = await loadPage(async message => message.action === 'mcpList' ? { servers: [failed] } : replies.shift());
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const row = rows(env.document)[0];
        button(row, 'Sign in and connect').click();
        await vi.waitFor(() => expect(field('mcpStatus').textContent).toContain('Sign-in was cancelled.'));
        expect(row.querySelector('.mcp-server-error').hidden).toBe(false);
        button(row, 'Sign in and connect').click();
        expect(row.querySelector('.mcp-server-error').hidden).toBe(true);
        expect(field('mcpStatus').textContent).toBe('');
        connect.resolve({ error, server: failed });
        await vi.waitFor(() => expect(row.querySelector('.mcp-server-error').hidden).toBe(false));
    });

    it('mentions the sign-in when removing an OAuth server', async () => {
        const env = await loadPage(async () => ({
            servers: [serverView({ auth: 'oauth', signedIn: true })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        env.window.confirm.mockReturnValueOnce(false);
        button(rows(env.document)[0], 'Remove').click();
        expect(env.window.confirm).toHaveBeenLastCalledWith('Remove CRM? This deletes its saved sign-in and cached tools.');
    });

    it('keeps unexpected MCP reply secrets out of the page, storage and export', async () => {
        const secrets = ['secret-access', 'secret-refresh', 'secret-token', 'secret-client'];
        const env = await loadPage(async () => ({
            servers: [serverView({
                auth: 'oauth', signedIn: true, grantedScopes: ['mcp:account'],
                accessToken: secrets[0], refreshToken: secrets[1], token: secrets[2],
                tokens: { access_token: secrets[0], refresh_token: secrets[1] },
                clientSecret: secrets[3]
            })]
        }));
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const rowText = rows(env.document)[0].textContent;
        for (const secret of secrets) {
            expect(rowText).not.toContain(secret);
        }

        const chrome = {
            storage: {
                sync: { get: async () => ({}), set: vi.fn() },
                local: { get: async () => ({}) }
            }
        };
        const fieldsCode = read('src/jslib/constants.js').match(/function readModelFields\([\s\S]*?\n}\n/)[0];
        const source = fieldsCode + read('src/options.js').match(/async function saveSettings\([\s\S]*?\n}\n/)[0];
        const save = new Function('chrome', 'storageOptionKey', 'getLineNumber', 'showMessage',
            `${source}\nreturn saveSettings;`)(chrome, 'laiOptions', () => 0, vi.fn());
        field('mcpName').value = 'CRM';
        field('mcpUrl').value = 'https://crm.example.test/mcp';
        field('mcpAuth').value = 'oauth';
        field('mcpScopes').value = 'mcp:account';
        const mainForm = env.document.getElementById('laiOptionsForm');
        await save({ target: mainForm, preventDefault() {} });
        expect(chrome.storage.sync.set).toHaveBeenCalledTimes(1);
        const { laiOptions } = chrome.storage.sync.set.mock.calls[0][0];
        expect(Object.keys(laiOptions).filter(key => /mcp/i.test(key))).toEqual([]);

        const collections = read('src/options.js').match(/const FULL_EXPORT_COLLECTIONS = \[[^\]]*\];/)[0];
        const labels = read('src/options.js').match(/const FULL_EXPORT_LABELS = \{[^}]*\};/)[0];
        const build = read('src/options.js').match(/function buildFullExport\([\s\S]*?\n}\n/)[0];
        const suffix = read('src/options.js').match(/function exportDateSuffix\([\s\S]*?\n}\n/)[0];
        const exported = read('src/options.js').match(/async function exportAllAsFile\([\s\S]*?\n}\n/)[0];
        let downloaded;
        const exportAll = new Function('chrome', 'manifest', 'storageSkillsKey', 'downloadJson', 'showMessage', 'getLineNumber',
            `${collections}\n${labels}\n${build}\n${suffix}\n${exported}\nreturn exportAllAsFile;`)(
            {
                storage: {
                    sync: { get: async () => ({ laiOptions: { debug: true } }) },
                    local: { get: vi.fn(async () => ({
                        aiUserCommands: [], aiSkills: [], scripts: [],
                        mcpServers: [{ accessToken: secrets[0], refreshToken: secrets[1], token: secrets[2], clientSecret: secrets[3] }]
                    })) }
                }
            },
            { version: '1.36.0' },
            'aiSkills',
            (json, name) => { downloaded = { json, name }; },
            vi.fn(),
            () => 0
        );
        await exportAll();
        const stored = JSON.stringify(chrome.storage.sync.set.mock.calls[0][0]);
        const output = JSON.stringify(downloaded.json);
        for (const secret of secrets) {
            expect(stored).not.toContain(secret);
            expect(output).not.toContain(secret);
        }
        expect(Object.keys(downloaded.json.data).filter(key => /mcp/i.test(key))).toEqual([]);
    });

    it('ignores a tick reply after the server was removed', async () => {
        const pendingTick = deferred();
        const env = await loadPage(async message => {
            if (message.action === 'mcpList') { return { servers: [serverView({ status: 'connected', tools: [toolView()] })] }; }
            if (message.action === 'mcpSetTool') { return pendingTick.promise; }
            if (message.action === 'mcpRemove') { return { removed: true }; }
            return { removed: true };
        });
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(1));
        const checkbox = rows(env.document)[0].querySelector('.mcp-tool-enabled');
        checkbox.checked = true;
        checkbox.dispatchEvent(new env.window.Event('change'));
        await vi.waitFor(() => expect(env.calls.some(call => call.action === 'mcpSetTool')).toBe(true));
        button(rows(env.document)[0], 'Remove').click();
        await vi.waitFor(() => expect(rows(env.document)).toHaveLength(0));
        pendingTick.resolve({ server: serverView({ status: 'connected', tools: [toolView({ enabled: true })] }) });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(rows(env.document)).toHaveLength(0);
    });
});
