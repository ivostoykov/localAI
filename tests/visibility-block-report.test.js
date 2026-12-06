import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const code = fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8');

const functionCode = name => code.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0];
const constants = code.match(/const VISIBILITY_REPORT_MAX_ELEMENTS[\s\S]*?VISIBILITY_TOP_LAYER_SELECTORS = \[[^\]]*\];/)[0];

const reportFunctions = [
    'isOurHostNode',
    'getComposedShadowRoot',
    'describeVisibilityElement',
    'collectTopLayerVisibilityCandidates',
    'collectCoveringVisibilityElements',
    'reportSidebarVisibilityBlock'
].map(functionCode).join('\n');

const load = deps => new Function('deps', `with (deps) { ${constants}\n${reportFunctions}
return { describeVisibilityElement, collectTopLayerVisibilityCandidates, collectCoveringVisibilityElements, reportSidebarVisibilityBlock }; }`)(deps);

function element(tagName, { id = '', classes = [], style = '', root } = {}) {
    return {
        tagName: tagName.toUpperCase(),
        id,
        classList: classes,
        getAttribute: name => name === 'style' ? style : null,
        getRootNode: () => root
    };
}

function root({ matches = [], elements = [] } = {}) {
    return {
        querySelectorAll(selector) {
            if (selector === '*') { return elements; }
            return matches;
        }
    };
}

describe('covering-element report from the content script', () => {
    it('describes an element compactly and keeps three classes and an 80-character style', () => {
        const longStyle = `color: red; ${'x'.repeat(100)}`;
        const host = element('my-widget', { id: 'outer' });
        const shadowRoot = { host };
        const target = element('section', {
            id: 'cover',
            classes: ['a', 'b', 'c', 'd'],
            style: longStyle,
            root: shadowRoot
        });
        const { describeVisibilityElement } = load({});

        const description = describeVisibilityElement(target);

        expect(description).toContain('section#cover.a.b.c');
        expect(description).not.toContain('.d');
        expect(description).toContain(`style="${longStyle.replace(/\s+/g, ' ').trim().slice(0, 80)}"`);
        expect(description).toContain('in my-widget#outer');
    });

    it('collects top-layer elements from closed shadow roots and excludes our host', () => {
        const host = element('local-ai', { id: 'localAI' });
        const cover = element('div', { id: 'cover', style: 'all: unset' });
        const innerCover = element('div', { id: 'inner-cover' });
        const shadowHost = element('div', { id: 'keepass' });
        innerCover.getRootNode = () => ({ host: shadowHost });
        const closedRoot = root({ matches: [innerCover] });
        const documentRoot = root({ matches: [cover, host], elements: [shadowHost] });
        const chrome = { dom: { openOrClosedShadowRoot: vi.fn(el => el === shadowHost ? closedRoot : null) } };

        const { collectTopLayerVisibilityCandidates } = load({
            document: documentRoot,
            chrome,
            getRootElement: () => host
        });

        expect(collectTopLayerVisibilityCandidates()).toEqual([
            'div#cover style="all: unset"',
            'div#inner-cover in div#keepass'
        ]);
        expect(chrome.dom.openOrClosedShadowRoot).toHaveBeenCalledWith(shadowHost);
    });

    it('works without the closed shadow root API', () => {
        const host = element('local-ai');
        const withOpenRoot = element('div', { id: 'open' });
        const openRoot = root({ matches: [element('div', { id: 'inside' })] });
        withOpenRoot.shadowRoot = openRoot;
        const documentRoot = root({ matches: [], elements: [withOpenRoot] });

        const { collectTopLayerVisibilityCandidates } = load({
            document: documentRoot,
            chrome: {},
            getRootElement: () => host
        });

        expect(() => collectTopLayerVisibilityCandidates()).not.toThrow();
        expect(collectTopLayerVisibilityCandidates()).toEqual([
            expect.stringContaining('div#inside')
        ]);
    });

    it('tests five points across the panel and skips our host', () => {
        const host = element('local-ai');
        const overlay = element('div', { id: 'overlay' });
        const document = { elementsFromPoint: vi.fn(() => [host, overlay]) };
        const panel = {
            getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 200, width: 100, height: 200 })
        };

        const { collectCoveringVisibilityElements } = load({ document, getRootElement: () => host });
        const points = collectCoveringVisibilityElements(panel);

        expect(points).toHaveLength(5);
        expect(points.every(point => point.element === 'div#overlay')).toBe(true);
        expect(document.elementsFromPoint).toHaveBeenCalledTimes(5);
    });

    it('reports no point element when only our host is under the cursor', () => {
        const host = element('local-ai');
        const document = { elementsFromPoint: () => [host] };
        const panel = {
            getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 })
        };

        const { collectCoveringVisibilityElements } = load({ document, getRootElement: () => host });

        expect(collectCoveringVisibilityElements(panel).every(point => point.element === null)).toBe(true);
    });

    it('returns no points without elementsFromPoint or a panel area', () => {
        const host = element('local-ai');
        const { collectCoveringVisibilityElements } = load({ document: {}, getRootElement: () => host });

        expect(collectCoveringVisibilityElements({ getBoundingClientRect: () => ({ width: 0, height: 0 }) })).toEqual([]);
    });

    it('logs the report to the page console, then raises the panel', () => {
        const calls = [];
        const host = element('local-ai');
        const cover = element('div', { id: 'cover' });
        const panel = {
            classList: { contains: () => true },
            getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 })
        };
        const document = {
            querySelectorAll: selector => selector === '*' ? [] : [cover],
            elementsFromPoint: () => [cover]
        };
        const deps = {
            document,
            chrome: {},
            manifest: { name: 'Local AI helper' },
            getLineNumber: () => 'test:1',
            getRootElement: () => host,
            getSideBar: () => panel,
            supportsPopover: () => true,
            showPanelInTopLayer: vi.fn(() => calls.push('raise')),
            console: { warn: vi.fn(() => calls.push('warn')) }
        };
        const { reportSidebarVisibilityBlock } = load(deps);

        const result = reportSidebarVisibilityBlock('send');

        expect(result).toMatchObject({ raised: true, found: true });
        expect(result.report.action).toBe('send');
        expect(calls).toEqual(['warn', 'raise']);
        expect(deps.console.warn).toHaveBeenCalledWith(
            expect.stringContaining('Sidebar action blocked'),
            expect.objectContaining({ action: 'send', topLayer: ['div#cover'] })
        );
    });

    it('does not raise an unsupported or closed panel', () => {
        const calls = [];
        const host = element('local-ai');
        const panel = { classList: { contains: () => false } };
        const deps = {
            document: root(),
            chrome: {},
            manifest: { name: 'Local AI helper' },
            getLineNumber: () => 'test:1',
            getRootElement: () => host,
            getSideBar: () => panel,
            supportsPopover: () => true,
            showPanelInTopLayer: vi.fn(() => calls.push('raise')),
            console: { warn: vi.fn() }
        };
        const { reportSidebarVisibilityBlock } = load(deps);

        const result = reportSidebarVisibilityBlock('send');

        expect(result.raised).toBe(false);
        expect(calls).toEqual([]);
    });
});
