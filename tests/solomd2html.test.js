import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const solomdCode = fs.readFileSync(
    path.join(__dirname, '../src/jslib/solomd2html.js'),
    'utf-8'
);

function loadParser(window) {
    return new Function(
        'document',
        'DocumentFragment',
        'CustomEvent',
        'Node',
        'navigator',
        solomdCode + '; return parseAndRender;'
    )(
        window.document,
        window.DocumentFragment,
        window.CustomEvent,
        window.Node,
        window.navigator
    );
}

describe('solomd2html table rendering', () => {
    it('renders one markdown table as one html table', async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
        const parseAndRender = loadParser(dom.window);
        const root = dom.window.document.getElementById('root');

        await parseAndRender([
            'Extracted LinkedIn Profile Information',
            '',
            '| Field | Value |',
            '| --- | --- |',
            '| **First name** | Terry |',
            '| **Current position / job title** | Chief Marketing Officer at Options Technology |',
            '| **Location** | Belfast Metropolitan Area |'
        ].join('\n'), root, { streamReply: false });

        const tables = root.querySelectorAll('table');
        expect(tables).toHaveLength(1);
        expect(tables[0].querySelectorAll('tbody tr')).toHaveLength(3);
        expect(tables[0].textContent).toContain('First name');
        expect(tables[0].textContent).toContain('Chief Marketing Officer at Options Technology');
        expect(tables[0].querySelector('tbody strong').textContent).toBe('First name');
    });

    it('separates prose from a following markdown table', async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
        const parseAndRender = loadParser(dom.window);
        const root = dom.window.document.getElementById('root');

        await parseAndRender([
            'Profile data',
            '| Field | Value |',
            '| --- | --- |',
            '| First name | Terry |'
        ].join('\n'), root, { streamReply: false });

        expect(root.querySelectorAll('p')).toHaveLength(1);
        expect(root.querySelectorAll('table')).toHaveLength(1);
        expect(root.querySelector('table tbody tr').textContent).toContain('Terry');
    });

    it('renders inline markdown inside table cells', async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
        const parseAndRender = loadParser(dom.window);
        const root = dom.window.document.getElementById('root');

        await parseAndRender([
            '| **Field** | Value |',
            '| --- | --- |',
            '| **Email** | *Not available* |'
        ].join('\n'), root, { streamReply: false });

        const table = root.querySelector('table');
        expect(table.querySelector('thead strong').textContent).toBe('Field');
        expect(table.querySelector('tbody strong').textContent).toBe('Email');
        expect(table.querySelector('tbody em').textContent).toBe('Not available');
    });
});

describe('solomd2html fence rendering (#75)', () => {
    it('renders a four-backtick text fence containing a mid-line triple-backtick run as one code block', async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
        const parseAndRender = loadParser(dom.window);
        const root = dom.window.document.getElementById('root');

        await parseAndRender('````text\nhas ``` inside\nmore\n````\n', root, { streamReply: false });

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block .code-ribbon').textContent).toContain('text');
        expect(root.querySelector('.code-block code').textContent).toBe('has ``` inside\nmore');
    });
});

describe('solomd2html fence closing rules (#75)', () => {
    const render = async (markdown) => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>');
        const parseAndRender = loadParser(dom.window);
        const root = dom.window.document.getElementById('root');
        await parseAndRender(markdown, root, { streamReply: false });
        return root;
    };

    it('keeps a line-initial triple-backtick line inside a four-backtick fence as one code block', async () => {
        const root = await render('````text\nbefore\n```js\nconst a = 1\n````\n');

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block code').textContent).toBe('before\n```js\nconst a = 1');
    });

    it('closes a four-backtick fence with a four-backtick line', async () => {
        const root = await render('````text\ncontent\n````\n');

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block code').textContent).toBe('content');
    });

    it('does not close a four-backtick fence with a shorter backtick run', async () => {
        const root = await render('````text\nbefore\n```\nafter\n````\n');

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block code').textContent).toBe('before\n```\nafter');
    });

    it('still closes a three-backtick fence on a three-backtick line', async () => {
        const root = await render('```text\nbefore\n```\n');

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block code').textContent).toBe('before');
    });

    it('does not close a fence on a closing line carrying trailing text', async () => {
        const root = await render('```text\nbefore\n``` tail\nafter\n```\n');

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block code').textContent).toBe('before\n``` tail\nafter');
    });

    it('renders a fence that directly follows text as a code block without a blank line', async () => {
        const root = await render('text before\n```js\nconst a = 1\n```\ntext after');

        expect(root.querySelectorAll('.code-block')).toHaveLength(1);
        expect(root.querySelector('.code-block code').textContent).toBe('const a = 1');
        expect(root.querySelectorAll('p')).toHaveLength(2);
        expect(root.querySelector('p').textContent).toBe('text before');
    });
});

describe.each([true, false])('fenced code copy with streamReply=%s', streamReply => {
    it.each([true, false])('reports the clipboard result and resets (success=%s)', async success => {
        const dom = new JSDOM('<div id="root"></div>');
        const writeText = vi.fn();
        const error = new Error('Clipboard denied');
        if (success) writeText.mockResolvedValue();
        else writeText.mockRejectedValue(error);
        Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText } });
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const showMessage = vi.fn();
        vi.stubGlobal('showMessage', showMessage);
        vi.stubGlobal('requestAnimationFrame', callback => callback());

        try {
            const root = dom.window.document.getElementById('root');
            await loadParser(dom.window)('```js\nconst x = 1;\n```', root, { streamReply });
            vi.useFakeTimers();

            const button = root.querySelector('.code-copy-btn');
            button.click();
            await Promise.resolve();

            expect(writeText).toHaveBeenCalledExactlyOnceWith('const x = 1;');
            expect(button.textContent).toBe(success ? '✅' : '❌');
            expect(button.title).toBe(success ? 'Copied' : 'Copy failed');
            if (success) {
                expect(log).not.toHaveBeenCalled();
                expect(showMessage).not.toHaveBeenCalled();
            } else {
                expect(log).toHaveBeenCalledWith(expect.stringContaining('Failed to copy code'), error);
                expect(showMessage).toHaveBeenCalledWith('Copy failed: Clipboard denied', 'error');
            }
            vi.advanceTimersByTime(1500);
            expect(button.textContent).toBe('📋');
            expect(button.title).toBe('Copy');
        } finally {
            vi.useRealTimers();
            vi.unstubAllGlobals();
            log.mockRestore();
            dom.window.close();
        }
    });
});
