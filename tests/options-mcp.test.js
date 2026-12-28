import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const MCP_SOURCE = read('src/options-mcp.js').split("document.addEventListener('DOMContentLoaded'")[0];
let activeDocument;

function deferred() {
    let resolve;
    const promise = new Promise(settle => { resolve = settle; });
    return { promise, resolve };
}

const serverView = overrides => ({
    id: 'a', name: 'CRM', url: 'https://crm.example.test/mcp', auth: 'none', hasToken: false,
    omitOrigin: false, status: 'disconnected', protocolVersion: null, serverInfo: null,
    tools: [], toolsUpdatedAt: null, error: null, ...overrides
});

async function loadPage(reply = async () => ({ servers: [] })) {
    const dom = new JSDOM(read('src/options.html'), { runScripts: 'outside-only' });
    const { window } = dom;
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
        expect(connected.querySelector('.mcp-server-status').getAttribute('role')).toBe('status');
        expect(failed.querySelector('.mcp-server-error').textContent).toBe('The server could not be reached.');
        expect(failed.querySelector('.mcp-server-error').getAttribute('role')).toBe('status');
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
        expect(field('mcpStatus').textContent).toContain('The server rejected the extension Origin header.');
        expect(field('mcpStatus').textContent).toContain('Connect without the Origin header');
        expect(rows(env.document)[0].querySelector('.mcp-server-error').textContent).toContain('Connect without the Origin header');
        expect(field('mcpOmitOrigin').checked).toBe(false);

        env.setRespond(async () => ({ error: { code: 'invalid-url', message: 'Enter an HTTPS URL, or an HTTP URL on localhost, 127.0.0.0/8 or [::1].' } }));
        field('mcpUrl').value = 'ftp://bad';
        field('mcpToken').value = 'secret';
        field('mcpSave').click();
        await vi.waitFor(() => expect(field('mcpStatus').textContent).toContain('Enter an HTTPS URL'));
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
        const env = await loadPage(async () => ({ servers: [serverView({ status: 'connected' })] }));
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
        const source = read('src/options.js').match(/async function saveSettings\([\s\S]*?\n}\n/)[0];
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
});
