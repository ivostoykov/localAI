import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const recipeSource = readFileSync('src/jslib/skill-recipe.js', 'utf8');
const librarySource = readFileSync('src/jslib/skill-library.js', 'utf8');
const fixtures = readFileSync('tests/fixtures/recipes/jobs.html', 'utf8');

const loadRecipe = new Function(`${recipeSource};
    return { extractSkillRecipe, validateSkillRecipe, skillRecipeMatchesUrl, extractRecipeResult, skillRecipeLimits, skillRecipeResultText };`);
const recipeApi = loadRecipe();

const loadLibrary = new Function(`${recipeSource}\n${librarySource};
    return { parseSkillMarkdown, formatSkillMarkdown, validateSkill, createSkillLibrary };`);
const libraryApi = loadLibrary();

const validRecipe = {
    match: ['https://example.com/jobs/*'],
    items: 'li.job-card',
    fields: {
        title: { selector: 'a.job-title' },
        link: { selector: 'a.job-title', attr: 'href' },
        town: { selector: '.meta', attr: 'data-town' }
    },
    limit: { items: 2, chars: 2000 }
};

const bodyWith = recipe => `Intro text.\n\n\`\`\`lai-recipe\n${JSON.stringify(recipe, null, 2)}\n\`\`\`\n\nAfter.`;
const fixtureDoc = () => new JSDOM(fixtures, { url: 'https://example.com/jobs/list' }).window.document;

describe('recipe parsing (#165)', () => {
    it('reads one fenced recipe block and applies defaults', () => {
        const parsed = recipeApi.extractSkillRecipe(bodyWith(validRecipe));
        expect(parsed.error).toBeUndefined();
        expect(parsed.recipe.match).toEqual(['https://example.com/jobs/*']);
        expect(parsed.recipe.items).toBe('li.job-card');
        expect(parsed.recipe.limit).toEqual({ items: 2, chars: 2000 });
        expect(parsed.recipe.fields.link).toEqual({ selector: 'a.job-title', attr: 'href' });
    });

    it('treats a body without a block as having no recipe', () => {
        expect(recipeApi.extractSkillRecipe('Just instructions.').recipe).toBeNull();
    });

    it('rejects invalid JSON', () => {
        const parsed = recipeApi.extractSkillRecipe('```lai-recipe\n{ nope }\n```');
        expect(parsed.error).toMatch(/not valid JSON/);
    });

    it('rejects two recipe blocks', () => {
        const body = `${bodyWith(validRecipe)}\n${bodyWith(validRecipe)}`;
        expect(recipeApi.extractSkillRecipe(body).error).toMatch(/one lai-recipe block/);
    });

    it('rejects an unclosed block', () => {
        expect(recipeApi.extractSkillRecipe('```lai-recipe\n{"match":[]}').error).toMatch(/close the lai-recipe/i);
    });
});

describe('recipe validation (#165)', () => {
    const errorFor = recipe => recipeApi.validateSkillRecipe(recipe).error;

    it('requires match patterns', () => {
        expect(errorFor({ fields: { a: { selector: 'p' } } })).toMatch(/match/);
    });

    it('rejects non-HTTP patterns', () => {
        expect(errorFor({ ...validRecipe, match: ['ftp://example.com/*'] })).toMatch(/http or https/);
        expect(errorFor({ ...validRecipe, match: ['<all_urls>'] })).toMatch(/http or https/);
    });

    it('requires at least one field', () => {
        expect(errorFor({ ...validRecipe, fields: {} })).toMatch(/at least one field/);
    });

    it('rejects a field without a selector', () => {
        expect(errorFor({ ...validRecipe, fields: { a: {} } })).toMatch(/needs a selector/);
    });

    it('rejects a disallowed attribute', () => {
        expect(errorFor({ ...validRecipe, fields: { a: { selector: 'a', attr: 'onclick' } } })).toMatch(/unsupported attribute/);
        expect(errorFor({ ...validRecipe, fields: { a: { selector: 'a', attr: 'class' } } })).toMatch(/unsupported attribute/);
    });

    it('accepts the allow-listed and data-* attributes', () => {
        for (const attr of ['href', 'src', 'alt', 'title', 'datetime', 'aria-label', 'data-town', 'data-job-id']) {
            expect(errorFor({ ...validRecipe, fields: { a: { selector: 'a', attr } } })).toBeUndefined();
        }
    });

    it('rejects more than 20 fields', () => {
        const fields = Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`f${index}`, { selector: 'p' }]));
        expect(errorFor({ ...validRecipe, fields })).toMatch(/no more than 20 fields/);
    });

    it('rejects a selector longer than 300 characters', () => {
        expect(errorFor({ ...validRecipe, items: 'a'.repeat(301) })).toMatch(/longer than 300/);
        expect(errorFor({ ...validRecipe, fields: { a: { selector: 'a'.repeat(301) } } })).toMatch(/longer than 300/);
    });

    it('rejects invalid selector syntax where a DOM is available', () => {
        globalThis.document = new JSDOM('<!doctype html><p></p>').window.document;
        try {
            expect(errorFor({ ...validRecipe, fields: { a: { selector: 'a[' } } })).toMatch(/not a valid CSS selector/);
        } finally {
            delete globalThis.document;
        }
    });

    it('enforces the item and character caps', () => {
        expect(errorFor({ ...validRecipe, limit: { items: 201 } })).toMatch(/limit\.items/);
        expect(errorFor({ ...validRecipe, limit: { chars: 50001 } })).toMatch(/limit\.chars/);
        expect(errorFor({ ...validRecipe, limit: { items: 0 } })).toMatch(/limit\.items/);
    });

    it('rejects unknown options', () => {
        expect(errorFor({ ...validRecipe, script: 'x' })).toMatch(/unknown option/);
        expect(errorFor({ ...validRecipe, fields: { a: { selector: 'a', click: true } } })).toMatch(/unknown option/);
        expect(errorFor({ ...validRecipe, limit: { pages: 2 } })).toMatch(/unknown entry/);
    });
});

describe('match patterns (#165)', () => {
    it('matches the host, path and wildcards', () => {
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/jobs/*'], 'https://example.com/jobs/42')).toBe(true);
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/jobs/*'], 'https://example.com/jobs')).toBe(false);
        expect(recipeApi.skillRecipeMatchesUrl(['https://*.example.com/jobs/*'], 'https://www.example.com/jobs/1')).toBe(true);
        expect(recipeApi.skillRecipeMatchesUrl(['https://*.example.com/jobs/*'], 'https://example.com/jobs/1')).toBe(true);
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/*'], 'https://other.example/jobs/1')).toBe(false);
    });

    it('ignores the fragment and rejects non-HTTP URLs', () => {
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/jobs/*'], 'https://example.com/jobs/1#top')).toBe(true);
        expect(recipeApi.skillRecipeMatchesUrl(['*://example.com/*'], 'https://example.com/jobs/1')).toBe(false);
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/*'], 'chrome-extension://example.com/jobs/1')).toBe(false);
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/*'], 'not a url')).toBe(false);
    });
});

describe('recipe extraction (#165)', () => {
    it('reads items, collapses text, resolves links and reads attributes', () => {
        const recipe = recipeApi.validateSkillRecipe(validRecipe).recipe;
        const result = recipeApi.extractRecipeResult(recipe, fixtureDoc(), 'https://example.com/jobs/list');
        expect(result.matched).toBe(4);
        expect(result.rows).toHaveLength(2);
        expect(result.rows[0]).toEqual({
            title: 'Frontend developer',
            link: 'https://example.com/jobs/one',
            town: 'Leeds'
        });
        expect(result.truncatedItems).toBe(true);
        expect(result.truncatedChars).toBe(false);
    });

    it('keeps absolute links and returns null for missing values', () => {
        const recipe = recipeApi.validateSkillRecipe({ ...validRecipe, limit: { items: 200, chars: 20000 } }).recipe;
        const result = recipeApi.extractRecipeResult(recipe, fixtureDoc(), 'https://example.com/jobs/list');
        expect(result.rows[1].link).toBe('https://example.org/jobs/two');
        expect(result.rows[1].title).toBe('Backend developer');
        expect(result.rows[2]).toEqual({ title: 'Designer', link: 'https://example.com/jobs/three', town: null });
    });

    it('reads the first document match when items is omitted', () => {
        const recipe = recipeApi.validateSkillRecipe({
            match: ['https://example.com/*'],
            fields: { heading: { selector: 'a.job-title' } }
        }).recipe;
        const result = recipeApi.extractRecipeResult(recipe, fixtureDoc(), 'https://example.com/jobs/list');
        expect(result.rows).toEqual([{ heading: 'Frontend developer' }]);
    });

    it('reports the character cap', () => {
        const recipe = recipeApi.validateSkillRecipe({ ...validRecipe, limit: { items: 200, chars: 40 } }).recipe;
        const result = recipeApi.extractRecipeResult(recipe, fixtureDoc(), 'https://example.com/jobs/list');
        expect(result.truncatedChars).toBe(true);
        expect(result.rows.length).toBe(0);
    });

    it('returns no rows when nothing matches', () => {
        const recipe = recipeApi.validateSkillRecipe({ ...validRecipe, items: 'li.missing' }).recipe;
        const result = recipeApi.extractRecipeResult(recipe, fixtureDoc(), 'https://example.com/jobs/list');
        expect(result.rows).toEqual([]);
        expect(result.matched).toBe(0);
    });
});

describe('skill library integration (#165)', () => {
    it('keeps the recipe block through a SKILL.md round trip', () => {
        const markdown = libraryApi.formatSkillMarkdown({
            name: 'jobs',
            description: 'Read jobs',
            body: bodyWith(validRecipe)
        });
        const parsed = libraryApi.parseSkillMarkdown(markdown);
        expect(parsed.body).toBe(bodyWith(validRecipe));
        expect(recipeApi.extractSkillRecipe(parsed.body).recipe).toEqual({
            match: ['https://example.com/jobs/*'],
            items: 'li.job-card',
            fields: {
                title: { selector: 'a.job-title' },
                link: { selector: 'a.job-title', attr: 'href' },
                town: { selector: '.meta', attr: 'data-town' }
            },
            limit: { items: 2, chars: 2000 }
        });
    });

    it('rejects an invalid recipe on save and accepts a body without one', () => {
        const invalid = { name: 'jobs', description: 'Read jobs', body: bodyWith({ ...validRecipe, match: ['ftp://x/*'] }) };
        expect(libraryApi.validateSkill(invalid)).toMatch(/http or https/);
        expect(libraryApi.validateSkill({ name: 'plain', description: 'Plain', body: 'Do the thing.' })).toBeNull();
    });
});

describe('content-script recheck (#165)', () => {
    const contentSource = readFileSync('src/content.js', 'utf8');
    const contentFunction = contentSource.match(/function extractRecipeForPage\([\s\S]*?\n}\n/)[0];

    it('extracts only while the page still matches', () => {
        const document = fixtureDoc();
        const load = href => new Function('deps', `with (deps) { ${contentFunction}\n return extractRecipeForPage; }`)({
            validateSkillRecipe: recipeApi.validateSkillRecipe,
            skillRecipeMatchesUrl: recipeApi.skillRecipeMatchesUrl,
            extractRecipeResult: recipeApi.extractRecipeResult,
            document,
            location: { href }
        });

        const ok = load('https://example.com/jobs/list')(validRecipe);
        expect(ok.error).toBeUndefined();
        expect(ok.result.rows).toHaveLength(2);

        const mismatch = load('https://example.com/other')(validRecipe);
        expect(mismatch).toEqual({ error: 'This page does not match the recipe.' });
    });
});

describe('attached reference (#165)', () => {
    const memorySource = readFileSync('src/background-memory.js', 'utf8');
    const loadMemory = new Function(`${memorySource}; return { createReferenceMessage };`);

    it('labels the reference with the skill and page URL', () => {
        const reference = new Function(`${recipeSource}; return buildSkillRecipeReference;`)()({
            skillName: 'jobs',
            url: 'https://example.com/jobs/list',
            rows: [{ title: 'Frontend developer' }]
        });
        expect(reference.label).toBe('Recipe result from jobs on https://example.com/jobs/list');
        expect(reference.body).toContain('"title": "Frontend developer"');

        const message = loadMemory().createReferenceMessage(reference.label, reference.body);
        expect(message.role).toBe('user');
        expect(message.content).toContain('[Recipe result from jobs on https://example.com/jobs/list]');
        expect(message.content).toContain('[REFERENCE MATERIAL]');
        expect(message.content).toContain('Frontend developer');
    });
});

describe('match patterns ignore the port (#165)', () => {
    it('matches a page on any port', () => {
        expect(recipeApi.skillRecipeMatchesUrl(['http://localhost/*'], 'http://localhost:8080/jobs')).toBe(true);
        expect(recipeApi.skillRecipeMatchesUrl(['https://example.com/*'], 'https://example.com:8443/jobs/1')).toBe(true);
    });

    it('rejects a pattern that carries a port', () => {
        const error = recipeApi.validateSkillRecipe({ ...validRecipe, match: ['http://localhost:8080/*'] }).error;
        expect(error).toMatch(/http or https/);
    });
});
