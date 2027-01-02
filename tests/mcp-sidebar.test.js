import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const ribbonSource = read('src/jslib/ribbon.js');
const frameSource = read('src/sidebar-frame.js');
const sidebarHtml = read('src/sidebar.html');
const sidebarMcpCode = ribbonSource.slice(ribbonSource.indexOf('var mcpSidebarServers = [];'));
const installListenersCode = frameSource.slice(frameSource.indexOf('function installSidebarListeners'), frameSource.indexOf('async function startSidebarFrame'));

function deferred() {
    let resolve;
    const promise = new Promise(settle => { resolve = settle; });
    return { promise, resolve };
}

describe('Sidebar MCP servers control', () => {
    let dom;
    let document;
    let sendMessage;
    let getActiveSessionId;
    let getOrCreateActiveSessionId;
    let showMessage;
    let debug;
    let api;

    beforeEach(() => {
        dom = new JSDOM(sidebarHtml, { url: 'https://sidebar.example.test/' });
        document = dom.window.document;
        sendMessage = vi.fn(async () => ({ servers: [] }));
        getActiveSessionId = vi.fn(async () => 'session-1');
        getOrCreateActiveSessionId = vi.fn(async () => await getActiveSessionId() || 'created-session');
        showMessage = vi.fn();
        debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
        api = new Function(
            'console', 'manifest', 'getLineNumber', 'showMessage', 'getShadowRoot',
            'getActiveSessionId', 'getOrCreateActiveSessionId', 'chrome', 'document', 'closeAllDropDownRibbonMenus', 'closeQuickPromptListMenu',
            `${sidebarMcpCode}
return { refreshMcpServersControl, setMcpSidebarServerActive, mcpServersBtnClicked, closeMcpServersMenu, renderMcpServersMenu };`
        )(
            console,
            { name: 'Local AI helper' },
            () => 'test:1',
            showMessage,
            () => document,
            getActiveSessionId,
            getOrCreateActiveSessionId,
            { runtime: { sendMessage } },
            document,
            vi.fn(async () => undefined),
            vi.fn()
        );
    });

    afterEach(() => {
        debug?.mockRestore();
        dom?.window.close();
    });

    const control = () => document.getElementById('mcpServersControl');
    const button = () => document.getElementById('mcpServersBtn');
    const menu = () => document.getElementById('mcpServersMenu');
    const rows = () => Array.from(menu().querySelectorAll('.mcp-server-switch-row'));

    it('places the MCP control next to the tools button hidden by default', () => {
        expect(document.getElementById('toolFunctions').nextElementSibling).toBe(control());
        expect(control().hidden).toBe(true);
        expect(menu().classList.contains('invisible')).toBe(true);
    });

    it('hides when the list is empty and renders switches and counts when it has servers', async () => {
        await api.refreshMcpServersControl();
        expect(sendMessage).toHaveBeenCalledWith({ action: 'mcpSessionList', sessionId: 'session-1' });
        expect(control().hidden).toBe(true);

        sendMessage.mockResolvedValue({
            servers: [
                { id: 'a', name: 'Local CRM', active: true, tools: 2, bytes: 100 },
                { id: 'b', name: '<img src=x onerror=alert(1)>', active: false, tools: 1, bytes: 50 }
            ]
        });
        const event = { composedPath: () => [button(), document], stopPropagation: vi.fn() };
        await api.mcpServersBtnClicked(event);
        expect(event.stopPropagation).toHaveBeenCalled();
        expect(control().hidden).toBe(false);
        expect(menu().classList.contains('invisible')).toBe(false);
        expect(button().getAttribute('aria-expanded')).toBe('true');
        expect(rows()).toHaveLength(2);
        expect(document.querySelectorAll('#mcpServersMenu img')).toHaveLength(0);
        const [first, second] = rows();
        expect(first.querySelector('.mcp-server-switch-name').textContent).toBe('Local CRM');
        expect(first.querySelector('.mcp-server-switch-count').textContent).toBe('2 tools');
        expect(first.querySelector('input').checked).toBe(true);
        expect(second.querySelector('.mcp-server-switch-name').textContent).toBe('<img src=x onerror=alert(1)>');
        expect(second.querySelector('.mcp-server-switch-count').textContent).toBe('1 tool');
        expect(second.querySelector('input').checked).toBe(false);
        expect(menu().querySelector('.mcp-servers-total').textContent).toBe('Offered to the model: 2 tools');
        expect(button().getAttribute('aria-label')).toBe('MCP servers for this conversation, 2 tools offered');
    });

    it('sends a server switch, keeps order for rapid switches and updates the counts', async () => {
        sendMessage.mockResolvedValueOnce({
            servers: [
                { id: 'a', name: 'A', active: true, tools: 2, bytes: 10 },
                { id: 'b', name: 'B', active: true, tools: 3, bytes: 10 }
            ]
        });
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(false);
        const boxes = rows().map(row => row.querySelector('input'));
        boxes[1].focus();
        const first = deferred();
        const second = deferred();
        const calls = [];
        sendMessage.mockImplementation(message => {
            calls.push(message);
            return calls.length === 1 ? first.promise : second.promise;
        });
        boxes[0].checked = false;
        boxes[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        boxes[1].checked = false;
        boxes[1].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        await vi.waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]).toEqual({ action: 'mcpSessionSet', sessionId: 'session-1', id: 'a', active: false });
        expect(menu().querySelector('.mcp-servers-total').textContent).toBe('Offered to the model: 0 tools');
        expect(document.activeElement).toBe(boxes[1]);

        first.resolve({ servers: [
            { id: 'a', name: 'A', active: false, tools: 2, bytes: 10 },
            { id: 'b', name: 'B', active: true, tools: 3, bytes: 10 }
        ] });
        await vi.waitFor(() => expect(calls).toHaveLength(2));
        expect(calls[1]).toEqual({ action: 'mcpSessionSet', sessionId: 'session-1', id: 'b', active: false });
        second.resolve({ servers: [
            { id: 'a', name: 'A', active: false, tools: 2, bytes: 10 },
            { id: 'b', name: 'B', active: false, tools: 3, bytes: 10 }
        ] });
        await vi.waitFor(() => expect(menu().querySelector('.mcp-servers-total').textContent).toBe('Offered to the model: 0 tools'));
        expect(rows()[0].querySelector('input').checked).toBe(false);
        expect(rows()[1].querySelector('input').checked).toBe(false);
        expect(document.activeElement).toBe(rows()[1].querySelector('input'));
    });

    it('hides while the tools button is off and follows a return to the tab', async () => {
        sendMessage.mockResolvedValue({
            servers: [{ id: 'a', name: 'A', active: true, tools: 1, bytes: 10 }]
        });
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(false);
        document.getElementById('toolFunctions').classList.add('disabled');
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(true);
        expect(menu().classList.contains('invisible')).toBe(true);

        document.getElementById('toolFunctions').classList.remove('disabled');
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(false);
        expect(sendMessage.mock.calls.length).toBeGreaterThan(1);
    });

    it('logs on background errors without a message, and shows messages for an opened menu', async () => {
        document.getElementById('mcpServersControl').remove();
        await api.refreshMcpServersControl();
        expect(debug).toHaveBeenCalled();
        expect(showMessage).not.toHaveBeenCalled();
        await api.refreshMcpServersControl({ reportErrors: true });
        expect(showMessage).toHaveBeenCalledWith('The MCP server list is not available.', 'error');

        showMessage.mockClear();
        debug.mockClear();
        dom.window.close();
        dom = new JSDOM(sidebarHtml, { url: 'https://sidebar.example.test/' });
        document = dom.window.document;
        debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
        api = new Function(
            'console', 'manifest', 'getLineNumber', 'showMessage', 'getShadowRoot',
            'getActiveSessionId', 'getOrCreateActiveSessionId', 'chrome', 'document', 'closeAllDropDownRibbonMenus', 'closeQuickPromptListMenu',
            `${sidebarMcpCode}
return { refreshMcpServersControl, setMcpSidebarServerActive, mcpServersBtnClicked, closeMcpServersMenu, renderMcpServersMenu };`
        )(
            console, { name: 'Local AI helper' }, () => 'test:1', showMessage, () => document, getActiveSessionId,
            getOrCreateActiveSessionId,
            { runtime: { sendMessage: vi.fn(async () => ({ error: { code: 'storage', message: 'Could not read MCP servers.' } })) } },
            document, vi.fn(async () => undefined), vi.fn()
        );
        await api.setMcpSidebarServerActive('missing', true);
        expect(showMessage).toHaveBeenCalledWith('The MCP server is not available for this conversation.', 'error');
        showMessage.mockClear();
        await api.refreshMcpServersControl();
        expect(debug).toHaveBeenCalled();
        expect(showMessage).not.toHaveBeenCalled();
        expect(control().hidden).toBe(true);
        await api.refreshMcpServersControl({ reportErrors: true });
        expect(showMessage).toHaveBeenCalledWith('Could not read MCP servers. (storage)', 'error');
    });

    it('creates a session ID before switching a server in a new conversation', async () => {
        let activeId = null;
        getActiveSessionId.mockImplementation(async () => activeId);
        getOrCreateActiveSessionId.mockImplementation(async () => {
            activeId = activeId || 'created-session';
            return activeId;
        });
        sendMessage.mockImplementation(async message => {
            if (message.action === 'mcpSessionList') {
                return { servers: [{ id: 'a', name: 'A', active: true, tools: 1, bytes: 10 }] };
            }
            if (message.action === 'mcpSessionSet') {
                return { servers: [{ id: 'a', name: 'A', active: message.active, tools: 1, bytes: 10 }] };
            }
            return { servers: [] };
        });
        await api.refreshMcpServersControl();
        expect(sendMessage).toHaveBeenCalledWith({ action: 'mcpSessionList', sessionId: null });
        await api.setMcpSidebarServerActive('a', false);
        expect(getOrCreateActiveSessionId).toHaveBeenCalled();
        expect(sendMessage).toHaveBeenCalledWith({ action: 'mcpSessionSet', sessionId: 'created-session', id: 'a', active: false });
        await api.refreshMcpServersControl();
        expect(sendMessage).toHaveBeenLastCalledWith({ action: 'mcpSessionList', sessionId: 'created-session' });
    });

    it('ignores a pending list reply after the tools button is switched off', async () => {
        sendMessage.mockResolvedValueOnce({
            servers: [{ id: 'a', name: 'A', active: true, tools: 1, bytes: 10 }]
        });
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(false);
        const pending = deferred();
        sendMessage.mockImplementationOnce(() => pending.promise);
        const request = api.refreshMcpServersControl();
        await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
        document.getElementById('toolFunctions').classList.add('disabled');
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(true);
        pending.resolve({ servers: [{ id: 'a', name: 'A', active: true, tools: 1, bytes: 10 }] });
        await request;
        expect(control().hidden).toBe(true);
        expect(menu().classList.contains('invisible')).toBe(true);
    });

    it('shows reasons with disabled switches, counts only usable active servers and opens Options', async () => {
        sendMessage.mockImplementation(async message => {
            if (message.action === 'mcpSessionList') {
                return { servers: [
                    { id: 'a', name: 'Usable', active: true, tools: 2, bytes: 10 },
                    { id: 'b', name: 'Empty', active: true, tools: 0, bytes: 0, reason: 'No tools ticked' },
                    { id: 'c', name: 'Expired', active: false, tools: 3, bytes: 10, reason: 'Sign-in expired' }
                ] };
            }
            return {};
        });
        await api.refreshMcpServersControl();
        expect(control().hidden).toBe(false);
        expect(rows()).toHaveLength(3);
        const [usable, empty, expired] = rows();
        expect(usable.querySelector('input').disabled).toBe(false);
        expect(usable.querySelector('input').checked).toBe(true);
        expect(empty.querySelector('input').disabled).toBe(true);
        expect(empty.querySelector('input').checked).toBe(true);
        expect(empty.querySelector('.mcp-server-switch-count').textContent).toBe('No tools ticked');
        expect(expired.querySelector('input').disabled).toBe(true);
        expect(expired.querySelector('.mcp-server-switch-count').textContent).toBe('Sign-in expired');
        expect(menu().querySelector('.mcp-servers-total').textContent).toBe('Offered to the model: 2 tools');
        expect(button().getAttribute('aria-label')).toBe('MCP servers for this conversation, 2 tools offered');
        const options = menu().querySelector('.mcp-servers-options');
        expect(options?.textContent).toBe('Open Options');
        options.click();
        await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({ action: 'openOptionsPage' }));
        expect(menu().classList.contains('invisible')).toBe(true);
    });

    it('keeps a pending switch click while a refresh arrives from storage', async () => {
        sendMessage.mockResolvedValueOnce({
            servers: [{ id: 'a', name: 'A', active: true, tools: 1, bytes: 10 }]
        });
        await api.refreshMcpServersControl();
        const pending = deferred();
        sendMessage.mockImplementationOnce(() => pending.promise);
        const box = rows()[0].querySelector('input');
        box.checked = false;
        box.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        expect(box.checked).toBe(false);
        sendMessage.mockResolvedValueOnce({
            servers: [{ id: 'a', name: 'A', active: true, tools: 1, bytes: 10 }]
        });
        await api.refreshMcpServersControl();
        expect(rows()[0].querySelector('input').checked).toBe(false);
        pending.resolve({ servers: [{ id: 'a', name: 'A', active: false, tools: 1, bytes: 10 }] });
        await vi.waitFor(() => expect(rows()[0].querySelector('input').checked).toBe(false));
    });

    it('keeps the switch state of another conversation when a pending click resolves', async () => {
        let activeId = 'A';
        getActiveSessionId.mockImplementation(async () => activeId);
        const pending = deferred();
        const states = { A: true, B: true };
        sendMessage.mockImplementation(message => {
            if (message.action === 'mcpSessionList') {
                return { servers: [{ id: 'a', name: 'A', active: states[message.sessionId] === true, tools: 1, bytes: 10 }] };
            }
            if (message.action === 'mcpSessionSet') {
                return pending.promise;
            }
            return {};
        });
        await api.refreshMcpServersControl();
        expect(rows()[0].querySelector('input').checked).toBe(true);
        const box = rows()[0].querySelector('input');
        box.checked = false;
        box.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        expect(rows()[0].querySelector('input').checked).toBe(false);
        activeId = 'B';
        await api.refreshMcpServersControl();
        expect(sendMessage).toHaveBeenCalledWith({ action: 'mcpSessionList', sessionId: 'B' });
        expect(rows()[0].querySelector('input').checked).toBe(true);
        pending.resolve({ servers: [{ id: 'a', name: 'A', active: false, tools: 1, bytes: 10 }] });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(rows()[0].querySelector('input').checked).toBe(true);
    });

    it('refreshes on active session changes, visibility return and window focus', () => {
        const listeners = {};
        const storageListeners = [];
        const refreshMcpServersControl = vi.fn();
        const install = new Function(
            'chrome', 'document', 'window', 'sidebarChannel', 'sidebarDraft', 'stopSidebarSpeech',
            'reconcileActiveSessionWithStorage', 'onModelOptionsChanged', 'onSessionsStorageChanged',
            'renderSessionNameLabel', 'hideSessionDeleteConfirm', 'clearSelectedSkills',
            'onComposerSkillsChanged', 'loadComposerSkills', 'refreshMcpServersControl',
            `${installListenersCode}
return installSidebarListeners;`
        )(
            { storage: { onChanged: { addListener: fn => storageListeners.push(fn) } } },
            {
                visibilityState: 'visible',
                addEventListener: (name, fn) => { listeners[`document:${name}`] = fn; }
            },
            { addEventListener: (name, fn) => { listeners[`window:${name}`] = fn; } },
            undefined, undefined, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(),
            refreshMcpServersControl
        );
        install();
        listeners['document:laiActiveSessionChanged']();
        listeners['document:visibilitychange']();
        listeners['window:focus']();
        expect(refreshMcpServersControl).toHaveBeenCalledTimes(3);
        for (const listener of storageListeners) {
            listener({ mcpServersChanged: { newValue: 'token' } }, 'session');
        }
        expect(refreshMcpServersControl).toHaveBeenCalledTimes(4);
        for (const listener of storageListeners) {
            listener({ other: { newValue: 'token' } }, 'local');
        }
        expect(refreshMcpServersControl).toHaveBeenCalledTimes(4);
    });
});
