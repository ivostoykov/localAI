import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf-8');
const consentHtml = read('src/mcp-consent.html');
const consentScript = read('src/mcp-consent.js');

const request = overrides => ({
    kind: 'mcp',
    server: 'Local CRM',
    url: 'https://crm.example.test/mcp',
    tool: 'lookup_company',
    title: 'Lookup company',
    args: JSON.stringify({ query: 'extensions' }),
    readOnly: true,
    outside: false,
    model: 'llama3.2',
    expires: Date.now() + 300000,
    ...overrides
});

async function loadConsent(reply) {
    const dom = new JSDOM(consentHtml, { runScripts: 'outside-only', url: 'https://consent.example.test/' });
    const { window } = dom;
    const close = vi.fn();
    window.close = close;
    const sendMessage = vi.fn(async () => (typeof reply === 'function' ? reply() : reply));
    window.chrome = { runtime: { sendMessage } };
    window.eval(consentScript);
    await vi.advanceTimersByTimeAsync(0);
    return { dom, window, document: window.document, sendMessage, close };
}

describe('MCP approval window', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows every field and long arguments as text with Refuse focused first', async () => {
        vi.useFakeTimers();
        const args = JSON.stringify({ query: '<b>extensions</b>', note: 'x'.repeat(20000) });
        const hostile = '<img src=x onerror=alert(1)>';
        const env = await loadConsent(request({
            server: hostile,
            url: 'https://example.test/<script>',
            tool: hostile,
            title: `<i>${hostile}</i>`,
            args,
            readOnly: false,
            outside: true,
            model: `cloud ${hostile}`
        }));
        const { document } = env;
        expect(env.sendMessage).toHaveBeenCalledWith({ action: 'scriptConsent', choice: undefined });
        expect(document.body.querySelectorAll('img, b, i, script')).toHaveLength(0);
        expect(document.getElementById('summary').textContent).toContain(hostile);
        expect(document.getElementById('mcpServer').textContent).toBe(hostile);
        expect(document.getElementById('mcpUrl').textContent).toBe('https://example.test/<script>');
        expect(document.getElementById('mcpTool').textContent).toContain(hostile);
        expect(document.getElementById('mcpChanges').textContent).toBe('Yes. This tool may change data.');
        expect(document.getElementById('mcpOutside').textContent).toContain('Yes. The request includes outside text');
        expect(document.getElementById('mcpModel').textContent).toBe(`cloud ${hostile}`);
        expect(document.getElementById('mcpArgs').textContent).toBe(args);
        const buttons = Array.from(document.querySelectorAll('button'));
        expect(buttons.map(item => item.textContent.trim())).toEqual(['Refuse', 'Allow once']);
        expect(document.activeElement).toBe(buttons[0]);
        env.dom.window.close();
    });

    it('shows read-only and no outside text states', async () => {
        vi.useFakeTimers();
        const env = await loadConsent(request({ readOnly: true, outside: false }));
        expect(env.document.getElementById('mcpChanges').textContent).toBe('No. This tool is marked read-only.');
        expect(env.document.getElementById('mcpOutside').textContent).toBe('No.');
        env.dom.window.close();
    });

    it('sends Allow once and Refuse choices and closes', async () => {
        vi.useFakeTimers();
        const env = await loadConsent(request());
        env.document.querySelector('button[value="once"]').click();
        expect(env.sendMessage).toHaveBeenLastCalledWith({ action: 'scriptConsent', choice: 'once' });
        await vi.advanceTimersByTimeAsync(0);
        expect(env.close).toHaveBeenCalled();
        env.dom.window.close();

        const refused = await loadConsent(request());
        refused.document.querySelector('button[value="cancel"]').click();
        expect(refused.sendMessage).toHaveBeenLastCalledWith({ action: 'scriptConsent', choice: 'cancel' });
        await vi.advanceTimersByTimeAsync(0);
        expect(refused.close).toHaveBeenCalled();
        refused.dom.window.close();
    });

    it('refuses on Escape and ignores other keys', async () => {
        vi.useFakeTimers();
        const env = await loadConsent(request());
        const before = env.sendMessage.mock.calls.length;
        env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'a' }));
        expect(env.sendMessage).toHaveBeenCalledTimes(before);
        const escape = new env.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
        env.document.dispatchEvent(escape);
        expect(escape.defaultPrevented).toBe(true);
        expect(env.sendMessage).toHaveBeenLastCalledWith({ action: 'scriptConsent', choice: 'cancel' });
        await vi.advanceTimersByTimeAsync(0);
        expect(env.close).toHaveBeenCalled();
        env.dom.window.close();
    });

    it('polls every 20 seconds, closes on expiry and on a missing request', async () => {
        vi.useFakeTimers();
        const env = await loadConsent(request({ expires: Date.now() + 1000 }));
        const initial = env.sendMessage.mock.calls.length;
        await vi.advanceTimersByTimeAsync(20000);
        expect(env.sendMessage.mock.calls.length).toBe(initial + 1);
        expect(env.sendMessage).toHaveBeenLastCalledWith({ action: 'scriptConsent', choice: undefined });
        await vi.advanceTimersByTimeAsync(1000);
        expect(env.close).toHaveBeenCalled();
        env.dom.window.close();

        const missing = await loadConsent(null);
        expect(missing.sendMessage).toHaveBeenCalledWith({ action: 'scriptConsent', choice: undefined });
        expect(missing.close).toHaveBeenCalled();
        missing.dom.window.close();
    });
});
