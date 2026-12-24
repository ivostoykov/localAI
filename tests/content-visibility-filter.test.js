import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contentCode = fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf-8');
const ceCode = fs.readFileSync(path.join(__dirname, '../src/jslib/content-extractor.js'), 'utf-8');

function sliceConst(source, name) {
    const match = source.match(new RegExp(`^const ${name} = .*;$`, 'm'));
    if (!match) { throw new Error(`${name} not found in content.js`); }
    return match[0];
}

function sliceFunction(source, name) {
    const start = source.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
    if (start < 0) { throw new Error(`${name} not found in content.js`); }
    const end = source.indexOf('\n}\n', start);
    return source.slice(start, end + 2);
}

const helperNames = [
    'getDocumentContentFiltered',
    'removeAllExtensionInjectedElements',
    'removeElementsBySelectors',
    'removeHiddenContentFromClone',
    'isScreenReaderOnly',
    'normaliseAriaText',
    'accessibleCandidates',
    'hasAriaCopy',
    'resolveAriaHiddenText',
    'getClonedElementDisplay',
    'hasVisibleText',
    'getARIAContext'
];

let filterConfig;
const helperConstants = [
    'CLONED_ARIA_VISIBILITY', 'CLONED_ICON_FONT', 'CLONED_SCREEN_READER_ONLY',
    'CLONED_TRANSPARENT', 'CLONED_ELEMENT_DISPLAY', 'HIDDEN_ELEMENT_TEXT_ATTRIBUTES'
];
const helpers = new Function(
    'loadFilteringConfig', 'isAriaTextVisible',
    `${helperConstants.map(n => sliceConst(contentCode, n)).join('\n')}
     ${helperNames.map(n => sliceFunction(contentCode, n)).join('\n')}
     return { ${helperNames.join(', ')} };`
)(async () => filterConfig, el => !el.matches('.invisible'));

const extractor = new Function(
    'getDocumentContentFiltered', 'hasVisibleText', 'getARIAContext', 'getClonedElementDisplay',
    `${ceCode}\nreturn { getEnhancedPageContent };`
)(helpers.getDocumentContentFiltered, helpers.hasVisibleText, helpers.getARIAContext, helpers.getClonedElementDisplay);

// jsdom has no layout engine and does not resolve content-visibility, so these
// unit tests drive the pairing logic through declared styles. Real computed-style
// behaviour is checked separately in a browser.
function declaredStyle(el) {
    const declared = Object.fromEntries((el.getAttribute('data-style') || '')
        .split(';').map(p => p.split(':').map(s => s.trim())).filter(([k]) => k));
    let visibility = 'visible';
    for (let node = el; node; node = node.parentElement) {
        const own = node.getAttribute?.('data-style')?.match(/(?:^|;)\s*visibility:\s*(\w+)/)?.[1];
        if (own) { visibility = own; break; }
    }
    return {
        display: declared.display || 'block',
        visibility,
        contentVisibility: declared['content-visibility'] || 'visible'
    };
}

function filterClone(html) {
    document.body.innerHTML = html;
    const clone = document.body.cloneNode(true);
    helpers.removeHiddenContentFromClone(document.body, clone, declaredStyle);
    return clone;
}

function words(node) {
    return node.textContent.split(/\s+/).filter(Boolean);
}

describe('removeHiddenContentFromClone', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        document.body.removeAttribute('data-style');
        document.body.removeAttribute('title');
    });

    it('removes display:none subtrees including descendants that declare visibility', () => {
        const clone = filterClone(`
            <p>Shown</p>
            <div data-style="display:none">Gone <span data-style="visibility:visible">AlsoGone</span></div>`);
        expect(words(clone)).toEqual(['Shown']);
    });

    it('drops inherited visibility:hidden text but keeps visible descendants', () => {
        const clone = filterClone(`
            <div data-style="visibility:hidden">Hidden
                <p>InheritedHidden</p>
                <p data-style="visibility:visible">Override</p>
            </div>
            <div data-style="visibility:collapse">Collapsed</div>`);
        expect(words(clone)).toEqual(['Override']);
        expect(clone.querySelector('[data-style="visibility:visible"]')).not.toBeNull();
    });

    it('empties content-visibility:hidden elements but keeps the element itself', () => {
        const clone = filterClone(`
            <section id="cv" data-style="content-visibility:hidden"><p>Skipped</p></section>
            <p>Kept</p>`);
        expect(words(clone)).toEqual(['Kept']);
        expect(clone.querySelector('#cv')).not.toBeNull();
    });

    it('keeps children of content-visibility:hidden hosts that are display:contents or inline', () => {
        const clone = filterClone(`
            <div data-style="display:contents;content-visibility:hidden"><p>ContentsChild</p></div>
            <span data-style="display:inline;content-visibility:hidden">InlineText <b>InlineChild</b></span>
            <span id="block" data-style="display:block;content-visibility:hidden">Skipped</span>
            <span id="atomic" data-style="display:inline-block;content-visibility:hidden">AlsoSkipped</span>`);
        expect(words(clone)).toEqual(['ContentsChild', 'InlineText', 'InlineChild']);
        expect(clone.querySelector('#block')).not.toBeNull();
        expect(clone.querySelector('#atomic')).not.toBeNull();
    });

    it('strips text-bearing attributes from visibility:hidden elements but not from visible overrides', () => {
        const clone = filterClone(`
            <div id="hidden" data-style="visibility:hidden" title="HiddenTitle" aria-label="HiddenLabel">
                <img id="hidden-img" alt="HiddenAlt" title="HiddenImgTitle" aria-describedby="x" aria-labelledby="y" aria-description="d" src="a.png">
                <img id="shown-img" data-style="visibility:visible" alt="ShownAlt" title="ShownTitle" src="b.png">
            </div>`);
        for (const id of ['hidden', 'hidden-img']) {
            const el = clone.querySelector(`#${id}`);
            for (const attr of ['alt', 'title', 'aria-label', 'aria-labelledby', 'aria-describedby', 'aria-description']) {
                expect(el.hasAttribute(attr), `${id} ${attr}`).toBe(false);
            }
        }
        expect(clone.querySelector('#hidden-img').getAttribute('src')).toBe('a.png');
        expect(clone.querySelector('#shown-img').getAttribute('alt')).toBe('ShownAlt');
        expect(clone.querySelector('#shown-img').getAttribute('title')).toBe('ShownTitle');
    });

    it.each([
        ['display:none'],
        ['content-visibility:hidden'],
        ['visibility:hidden']
    ])('applies %s set on the root itself without mutating the live root', (rootStyle) => {
        document.body.innerHTML = '<p>Text</p><img alt="RootAlt" src="a.png">';
        document.body.setAttribute('data-style', rootStyle);
        document.body.setAttribute('title', 'RootTitle');
        const before = document.body.outerHTML;
        const clone = document.body.cloneNode(true);
        helpers.removeHiddenContentFromClone(document.body, clone, declaredStyle);
        expect(words(clone)).toEqual([]);
        expect(clone.hasAttribute('title')).toBe(rootStyle !== 'visibility:hidden');
        expect(clone.querySelector('img')?.getAttribute('alt') ?? null).toBeNull();
        expect(document.body.outerHTML).toBe(before);
    });

    it('keeps children of display:contents wrappers and zero-size elements', () => {
        const clone = filterClone(`
            <div data-style="display:contents"><p>ContentsChild</p></div>
            <div style="width:0;height:0">ZeroSize</div>`);
        expect(words(clone)).toEqual(['ContentsChild', 'ZeroSize']);
    });

    it('keeps sibling pairing aligned across comments and removed nodes', () => {
        const clone = filterClone(`
            <!-- note --><span data-style="display:none">A</span>B<span>C</span><!-- x --><span data-style="display:none">D</span><span>E</span>`);
        expect(clone.textContent.replace(/\s+/g, '')).toBe('BCE');
    });

    it('does not mutate the live DOM', () => {
        document.body.innerHTML = '<div data-style="display:none">Live</div><p data-style="visibility:hidden">Live2</p>';
        const before = document.body.innerHTML;
        helpers.removeHiddenContentFromClone(document.body, document.body.cloneNode(true), declaredStyle);
        expect(document.body.innerHTML).toBe(before);
    });

    it('uses real computed styles from the live DOM by default', () => {
        document.body.innerHTML = `
            <div style="display:none">InlineNone</div>
            <div style="visibility:hidden">Hidden<span style="visibility:visible">Visible</span></div>
            <p>Plain</p>`;
        const clone = document.body.cloneNode(true);
        helpers.removeHiddenContentFromClone(document.body, clone);
        expect(words(clone)).toEqual(['Visible', 'Plain']);
    });

    it('records display for the root, descendants and emptied hosts', () => {
        const clone = filterClone('<span id="inline" data-style="display:inline">Text</span><section id="empty" data-style="display:flex;content-visibility:hidden">Hidden</section>');
        expect(helpers.getClonedElementDisplay(clone)).toBe('block');
        expect(helpers.getClonedElementDisplay(clone.querySelector('#inline'))).toBe('inline');
        expect(helpers.getClonedElementDisplay(clone.querySelector('#empty'))).toBe('flex');
        expect(clone.querySelector('#empty').textContent).toBe('');
        expect(helpers.getClonedElementDisplay(document.body)).toBeUndefined();
    });

    it('does not record display for removed elements', () => {
        document.body.innerHTML = '<span data-style="display:none">Hidden</span>';
        const clone = document.body.cloneNode(true);
        const removed = clone.firstElementChild;
        helpers.removeHiddenContentFromClone(document.body, clone, declaredStyle);
        expect(removed.parentElement).toBeNull();
        expect(helpers.getClonedElementDisplay(removed)).toBeUndefined();
    });

    it('leaves absent or empty display values unknown', () => {
        for (const style of [undefined, {}, { display: '' }]) {
            const clone = document.body.cloneNode(true);
            helpers.removeHiddenContentFromClone(document.body, clone, () => style);
            expect(helpers.getClonedElementDisplay(clone)).toBeUndefined();
        }
    });

    it('tolerates missing roots', () => {
        expect(() => helpers.removeHiddenContentFromClone(null, null)).not.toThrow();
    });
});

describe('removeAllExtensionInjectedElements', () => {
    it('keeps ordinary hyphenated custom elements and their light DOM', () => {
        const root = document.createElement('div');
        root.innerHTML = `
            <shreddit-post><p>Post body</p></shreddit-post>
            <my-card title="x">Card text</my-card>`;
        helpers.removeAllExtensionInjectedElements(root);
        expect(words(root)).toEqual(['Post', 'body', 'Card', 'text']);
    });

    it('removes the extension host and elements carrying extension resource URLs', () => {
        const root = document.createElement('div');
        root.innerHTML = `
            <local-ai>Sidebar</local-ai>
            <img src="chrome-extension://abc/icon.png">
            <div data-x="moz-extension://abc/x">Injected</div>
            <p>Page</p>`;
        helpers.removeAllExtensionInjectedElements(root);
        expect(root.querySelector('local-ai, img')).toBeNull();
        expect(words(root)).toEqual(['Page']);
    });
});

describe('getDocumentContentFiltered', () => {
    beforeEach(() => {
        filterConfig = { enabled: true, selectors: ['.ad'] };
    });

    it('removes hidden content, user-selected elements and extension elements without touching the page', async () => {
        document.body.innerHTML = `
            <main>
                <p>Article</p>
                <div style="display:none">HiddenNotice</div>
                <div class="ad">Advert</div>
                <x-widget>WidgetText</x-widget>
            </main>`;
        const before = document.body.innerHTML;
        const filtered = await helpers.getDocumentContentFiltered();
        expect(words(filtered)).toEqual(['Article', 'WidgetText']);
        expect(document.body.innerHTML).toBe(before);
    });

    it('uses live display when extracting a detached filtered clone', async () => {
        document.body.innerHTML = '<main>one<span data-style="display:block">two</span>three<div data-style="display:inline"> four</div> five</main>';
        const getStyle = vi.spyOn(window, 'getComputedStyle').mockImplementation(declaredStyle);
        try {
            const out = await extractor.getEnhancedPageContent();
            expect(out.split('=== PAGE CONTENT ===\n\n')[1].split('=== END OF PAGE CONTENT ===')[0])
                .toBe('one\ntwo\nthree four five\n\n');
        } finally {
            getStyle.mockRestore();
        }
    });

    it('keeps hidden image alt text out of enhanced extraction', async () => {
        document.body.innerHTML = `
            <main>
                <h1>Title</h1>
                <p>Body text</p>
                <div style="visibility:hidden"><img alt="HiddenAltText" src="hidden.png"></div>
                <img alt="VisibleAltText" src="shown.png">
            </main>`;
        const out = await extractor.getEnhancedPageContent();
        expect(out).toContain('VisibleAltText');
        expect(out).not.toContain('HiddenAltText');
        expect(document.querySelector('img[alt="HiddenAltText"]')).not.toBeNull();
    });

    it('still removes hidden content when selector filtering is disabled', async () => {
        filterConfig = { enabled: false, selectors: [] };
        document.body.innerHTML = '<p>Visible</p><p style="display:none">Hidden</p>';
        const filtered = await helpers.getDocumentContentFiltered();
        expect(words(filtered)).toEqual(['Visible']);
    });
});

describe('visible aria-hidden text', () => {
    beforeEach(() => {
        filterConfig = { enabled: true, selectors: ['.ad'] };
    });

    async function read(html) {
        document.body.innerHTML = html;
        const before = document.body.innerHTML;
        const result = await helpers.getDocumentContentFiltered();
        expect(document.body.innerHTML).toBe(before);
        return result;
    }

    it.each([
        ['system-ui, "Segoe UI Emoji", "Segoe UI Symbol"', false],
        ['"Material Symbols Outlined", sans-serif', true]
    ])('classifies only the first family in %s', async (stack, icon) => {
        const root = await read(`<span aria-hidden="true" style='font-family: ${stack}'>Title</span>`);
        expect(window.getComputedStyle(document.querySelector('span')).fontFamily).toBe(stack);
        expect(root.firstElementChild.hasAttribute('aria-hidden')).toBe(icon);
    });

    it('keeps only the accessible badge count beside a screen-reader label', async () => {
        const root = await read('<span title="56 gold badges" aria-hidden="true"><span></span><span>56</span></span><span class="v-visible-sr" style="position:absolute;overflow:hidden;width:1px">56 gold badges</span>');
        expect(root.textContent).toBe('56 gold badges');
    });

    it.each(['position:fixed;clip-path:inset(50%)', 'position:absolute;clip:rect(0px, 0px, 0px, 0px)', 'position:absolute;overflow:clip;height:0px'])('matches short words in a preceding label with %s', async style => {
        const root = await read(`<span style="${style}">Go now</span><span aria-hidden="true">Go</span>`);
        expect(root.textContent).toBe('Go now');
    });

    it.each([
        ['position:absolute;overflow:hidden;width:1px', '13 days ago'],
        ['position:absolute;overflow:hidden;width:2px', '3 days ago'],
        ['overflow:hidden;width:1px', '3 days ago'],
        ['position:absolute', '3 days ago']
    ])('keeps 3 beside %s containing %s', async (style, label) => {
        const root = await read(`<span aria-hidden="true">3</span><span style="${style}">${label}</span>`);
        expect(root.firstElementChild.textContent).toBe('3');
        expect(root.firstElementChild.hasAttribute('aria-hidden')).toBe(false);
    });

    it('reads the visible rating once without transparent fallback text', async () => {
        document.body.innerHTML = '<main><span aria-hidden="true">4.4</span><i aria-hidden="true"><span style="opacity:0;position:absolute;clip-path:circle(0px)">4.4 out of 5 stars</span></i></main>';
        const output = await extractor.getEnhancedPageContent();
        expect(output.match(/4\.4/g)).toHaveLength(1);
        expect(output).not.toContain('out of 5 stars');
    });

    it.each(['opacity:0', 'position:absolute;overflow:hidden;height:1px'])('removes nested fallback text under %s when keeping the title', async style => {
        const root = await read(`<span aria-hidden="true">Title<i style="${style}"><b>Fallback</b></i></span>`);
        expect(root.textContent).toBe('Title');
        expect(root.firstElementChild.hasAttribute('aria-hidden')).toBe(false);
    });

    it('keeps a unique title after filters and extension elements are removed', async () => {
        const root = await read('<p><span class="ad">Founding Software Engineer</span><local-ai>Founding Software Engineer</local-ai><span aria-hidden="true">Founding Software Engineer</span></p>');
        expect(root.querySelector('[aria-hidden]')).toBeNull();
        expect(root.textContent).toBe('Founding Software Engineer');
    });

    it.each(['p', 'li', 'td'])('removes only duplicate text inside %s', async tag => {
        const pair = '<span>Posted 6 days ago</span><span aria-hidden="true"><b>6 DAYS ago!</b></span>';
        const root = await read(tag === 'td' ? `<table><tr><td>${pair}</td></tr></table>` : `<${tag}>${pair}</${tag}>`);
        expect(root.textContent).toBe('Posted 6 days ago');
        expect(root.querySelector('[aria-hidden] b')).not.toBeNull();
    });

    it('matches descendant counts and prices split across spans', async () => {
        const root = await read('<span>Fork<span aria-hidden="true"><span>4</span></span><span>&nbsp;(<span>4</span>)</span></span><p>£12.50<span aria-hidden="true">£12 <sup>50</sup></span></p>');
        expect(words(root.firstChild)).toEqual(['Fork', '(4)']);
        expect(root.querySelector('p').textContent).toBe('£12.50');
    });

    it.each([['3', '3 days ago'], ['cat', 'category'], ['Go', 'Go now'], ['one', 'someone']])('keeps %s without a qualifying copy', async (text, accessible) => {
        const root = await read(`<p>${accessible}<span aria-hidden="true">${text}</span></p>`);
        expect(root.querySelector('[aria-hidden]')).toBeNull();
        expect(root.querySelector('span').textContent).toBe(text);
    });

    it('stops at the nearest text, semantic boundary or third ancestor', async () => {
        const root = await read('Title<p>Other<span aria-hidden="true">Title</span></p><article><span aria-hidden="true">Title</span></article><div><div><div><span aria-hidden="true">Title</span></div></div></div>');
        expect(root.querySelectorAll('[aria-hidden]')).toHaveLength(0);
        expect(root.textContent.match(/Title/g)).toHaveLength(4);
    });

    it('keeps link text once even with an aria-label', async () => {
        document.body.innerHTML = '<main><a aria-label="Foo" href="/x"><span aria-hidden="true">Foo</span></a></main>';
        const output = await extractor.getEnhancedPageContent();
        expect(output.match(/Foo/g)).toHaveLength(1);
        expect(output).toContain('[Foo](');
    });

    it('evaluates nested copies and icon fonts inside a visible application root', async () => {
        const root = await read('<main aria-hidden="true">App<p>Résumé<span aria-hidden="true">résumé</span></p><span aria-hidden="true"><i style="font-family:Material Icons">arrow</i>東京</span></main>');
        expect(root.textContent).toBe('AppRésumé東京');
        expect(root.querySelectorAll('[aria-hidden]')).toHaveLength(1);
    });

    it('leaves punctuation, invisible subtrees and decorative icons alone', async () => {
        const html = '<kbd aria-hidden="true">/</kbd><b aria-hidden="true">·</b><div class="invisible" aria-hidden="true"><span aria-hidden="true">Tip</span></div><gf-icon aria-hidden="true"><mat-icon aria-hidden="true" style="font-family:Material Symbols">arrow_forward_ios</mat-icon></gf-icon>';
        const root = await read(html);
        expect(root.innerHTML).toBe(html);
    });
});

describe('aria-hidden geometry', () => {
    const visible = new Function(`${sliceFunction(contentCode, 'isAriaTextVisible')}\nreturn isAriaTextVisible;`)();

    it.each([
        ['below the fold', 0, 100, 10, 300, 0, true],
        ['collapsed parent', 0, 0, 10, 300, 0, false],
        ['off-screen drawer', -500, 100, 10, 300, 0, false],
        ['before the horizontal origin', 0, 100, -9999, 20, 0, false],
        ['above the scrolled viewport', 0, 100, 10, -200, 300, true],
        ['before the vertical origin', 0, 100, 10, -200, 100, false]
    ])('checks scroll reachability for a title %s', (_, x, height, left, top, scrollTop, expected) => {
        document.body.innerHTML = '<div><section><span>Title</span></section></div>';
        const title = document.querySelector('span');
        const list = title.parentElement;
        const panel = list.parentElement;
        title.checkVisibility = () => true;
        list.scrollTop = scrollTop;
        list.getBoundingClientRect = () => ({ left: x, right: x + 200, top: 0, bottom: 100 });
        panel.getBoundingClientRect = () => ({ ...list.getBoundingClientRect(), bottom: height });
        const range = document.createRange();
        range.getBoundingClientRect = () => ({ left: x + left, right: x + left + 50, top, bottom: top + 20 });
        const createRange = vi.spyOn(document, 'createRange').mockReturnValue(range);
        try {
            expect(visible(title, node => {
                const overflow = node === panel ? 'hidden' : node === list ? 'auto' : 'visible';
                return { overflowX: overflow, overflowY: overflow };
            })).toBe(expected);
        } finally {
            createRange.mockRestore();
        }
    });

    it('distinguishes auto-skipped content from genuinely empty ranges', () => {
        const element = document.createElement('span');
        const range = document.createRange();
        range.getBoundingClientRect = () => ({ left: 0, right: 0, top: 5000, bottom: 5000 });
        const createRange = vi.spyOn(document, 'createRange').mockReturnValue(range);
        try {
            element.checkVisibility = options => !options.contentVisibilityAuto;
            expect(visible(element, declaredStyle)).toBe(true);
            element.checkVisibility = () => true;
            expect(visible(element, declaredStyle)).toBe(false);
        } finally {
            createRange.mockRestore();
        }
    });

    it('only measures elements marked aria-hidden', () => {
        document.body.innerHTML = '<div><span aria-hidden="true">Title</span><p>Body</p></div>';
        const measure = vi.fn(() => true);
        helpers.removeHiddenContentFromClone(document.body, document.body.cloneNode(true), declaredStyle, measure);
        expect(measure).toHaveBeenCalledTimes(1);
        expect(measure).toHaveBeenCalledWith(document.querySelector('span'), declaredStyle);
    });
});
