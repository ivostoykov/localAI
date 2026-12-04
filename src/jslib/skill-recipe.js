// Declarative extraction recipes (#165). A recipe is a fenced ```lai-recipe JSON
// block in a skill body. It is validated as data and executed by built-in code:
// no user source, no eval, no dynamic attributes.

const skillRecipeLimits = Object.freeze({
    fields: 20,
    selectorLength: 300,
    items: 200,
    defaultItems: 50,
    chars: 50000,
    defaultChars: 20000
});

const skillRecipeAttributes = new Set(['href', 'src', 'alt', 'title', 'datetime', 'aria-label']);

function extractSkillRecipe(body) {
    const source = typeof body === 'string' ? body : '';
    const lines = source.split(/\r?\n/);
    const blocks = [];
    let openAt = -1;
    let fence = '';

    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (openAt < 0) {
            const opening = /^\s*(`{3,})\s*([^\s`]*)\s*$/.exec(line);
            if (opening && opening[2] === 'lai-recipe') {
                openAt = index;
                fence = opening[1];
            }
            continue;
        }
        const closing = new RegExp(`^\\s*${fence}\\s*$`).exec(line);
        if (closing) {
            blocks.push(lines.slice(openAt + 1, index).join('\n'));
            openAt = -1;
        }
    }

    if (openAt >= 0) { return { error: 'Close the lai-recipe block with a closing fence.' }; }
    if (blocks.length === 0) { return { recipe: null }; }
    if (blocks.length > 1) { return { error: 'Use one lai-recipe block per skill.' }; }

    let parsed;
    try {
        parsed = JSON.parse(blocks[0]);
    } catch (error) {
        return { error: `The lai-recipe block is not valid JSON: ${error.message}` };
    }
    return validateSkillRecipe(parsed);
}

function validateSkillRecipe(value) {
    if (!isSkillRecipeObject(value)) { return { error: 'The recipe must be a JSON object.' }; }

    const unknown = Object.keys(value).filter(key => !['match', 'items', 'fields', 'limit'].includes(key));
    if (unknown.length > 0) { return { error: `The recipe has an unknown option "${unknown[0]}".` }; }

    if (!Array.isArray(value.match) || value.match.length === 0) {
        return { error: 'Add a "match" list of http or https page patterns.' };
    }
    const match = [];
    for (const pattern of value.match) {
        const compiled = compileSkillRecipePattern(pattern);
        if (!compiled) { return { error: `The match entry ${JSON.stringify(pattern)} is not an http or https page pattern.` }; }
        match.push(pattern.trim());
    }

    let items;
    if (value.items !== undefined) {
        if (typeof value.items !== 'string' || !value.items.trim()) { return { error: 'The "items" option must be a CSS selector.' }; }
        const selectorError = validateRecipeSelector(value.items.trim(), 'The "items" selector');
        if (selectorError) { return { error: selectorError }; }
        items = value.items.trim();
    }

    if (!isSkillRecipeObject(value.fields) || Object.keys(value.fields).length === 0) {
        return { error: 'Add at least one field to read.' };
    }
    const entries = Object.entries(value.fields);
    if (entries.length > skillRecipeLimits.fields) {
        return { error: `Use no more than ${skillRecipeLimits.fields} fields.` };
    }

    const fields = {};
    for (const [name, field] of entries) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
            return { error: `The field name ${JSON.stringify(name)} is not valid. Use letters, digits, underscores and hyphens.` };
        }
        if (!isSkillRecipeObject(field)) { return { error: `The field "${name}" must be an object.` }; }
        const extra = Object.keys(field).filter(key => !['selector', 'attr'].includes(key));
        if (extra.length > 0) { return { error: `The field "${name}" has an unknown option "${extra[0]}".` }; }
        if (typeof field.selector !== 'string' || !field.selector.trim()) {
            return { error: `The field "${name}" needs a selector.` };
        }
        const selector = field.selector.trim();
        const selectorError = validateRecipeSelector(selector, `The selector for "${name}"`);
        if (selectorError) { return { error: selectorError }; }
        if (field.attr !== undefined) {
            if (typeof field.attr !== 'string' || !isSkillRecipeAttribute(field.attr)) {
                return { error: `The field "${name}" uses an unsupported attribute ${JSON.stringify(field.attr)}.` };
            }
            fields[name] = { selector, attr: field.attr.trim().toLowerCase() };
        } else {
            fields[name] = { selector };
        }
    }

    const limit = {};
    if (value.limit !== undefined) {
        if (!isSkillRecipeObject(value.limit)) { return { error: 'The "limit" option must be an object.' }; }
        const unknownLimit = Object.keys(value.limit).filter(key => !['items', 'chars'].includes(key));
        if (unknownLimit.length > 0) { return { error: `The "limit" option has an unknown entry "${unknownLimit[0]}".` }; }
        if (value.limit.items !== undefined) {
            if (!Number.isInteger(value.limit.items) || value.limit.items < 1 || value.limit.items > skillRecipeLimits.items) {
                return { error: `"limit.items" must be a whole number from 1 to ${skillRecipeLimits.items}.` };
            }
            limit.items = value.limit.items;
        }
        if (value.limit.chars !== undefined) {
            if (!Number.isInteger(value.limit.chars) || value.limit.chars < 1 || value.limit.chars > skillRecipeLimits.chars) {
                return { error: `"limit.chars" must be a whole number from 1 to ${skillRecipeLimits.chars}.` };
            }
            limit.chars = value.limit.chars;
        }
    }

    return {
        recipe: {
            match,
            ...(items === undefined ? {} : { items }),
            fields,
            limit: {
                items: limit.items ?? skillRecipeLimits.defaultItems,
                chars: limit.chars ?? skillRecipeLimits.defaultChars
            }
        }
    };
}

function isSkillRecipeObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateRecipeSelector(selector, label) {
    if (selector.length > skillRecipeLimits.selectorLength) {
        return `${label} is longer than ${skillRecipeLimits.selectorLength} characters.`;
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
        try {
            document.querySelector(selector);
        } catch {
            return `${label} is not a valid CSS selector.`;
        }
    }
    return null;
}

function isSkillRecipeAttribute(attr) {
    const name = attr.trim().toLowerCase();
    return skillRecipeAttributes.has(name) || /^data-[a-z0-9][a-z0-9-]*$/.test(name);
}

function escapeSkillRecipeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileSkillRecipePattern(pattern) {
    if (typeof pattern !== 'string') { return null; }
    const match = /^(https?):\/\/([^/\s]+)(\/\S*)$/.exec(pattern.trim());
    if (!match) { return null; }
    const [, scheme, host, path] = match;
    // WebExtension match patterns ignore the port, so a pattern must not carry one.
    if (host.includes(':')) { return null; }

    let hostSource;
    if (host === '*') {
        hostSource = '[^/]+';
    } else if (host.startsWith('*.')) {
        hostSource = `(?:[^/]+\\.)?${escapeSkillRecipeRegExp(host.slice(2))}`;
    } else if (host.includes('*')) {
        return null;
    } else {
        hostSource = escapeSkillRecipeRegExp(host);
    }
    const pathSource = path.split('*').map(escapeSkillRecipeRegExp).join('.*');
    return new RegExp(`^${scheme}://${hostSource}${pathSource}$`, 'i');
}

function skillRecipeMatchesUrl(patterns, rawUrl) {
    if (!Array.isArray(patterns) || patterns.length === 0) { return false; }
    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') { return false; }
    const target = `${url.protocol}//${url.hostname}${url.pathname}${url.search}`;
    return patterns.some(pattern => compileSkillRecipePattern(pattern)?.test(target) === true);
}

function readRecipeField(root, field, baseURI) {
    let element;
    try {
        element = root.querySelector(field.selector);
    } catch {
        throw new Error(`The selector "${field.selector}" is not valid.`);
    }
    if (!element) { return null; }

    if (!field.attr) {
        const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim();
        return text || null;
    }

    const raw = element.getAttribute(field.attr);
    if (raw === null) { return null; }
    const value = String(raw).trim();
    if (field.attr === 'href' || field.attr === 'src') {
        try {
            const resolved = new URL(value, baseURI);
            return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.href : value;
        } catch {
            return value;
        }
    }
    return value || null;
}

function extractRecipeResult(recipe, doc = document, href = doc?.location?.href ?? '') {
    const maxItems = recipe.limit?.items ?? skillRecipeLimits.defaultItems;
    const maxChars = recipe.limit?.chars ?? skillRecipeLimits.defaultChars;
    const baseURI = doc?.baseURI || href;
    const roots = recipe.items ? Array.from(doc.querySelectorAll(recipe.items)) : [doc];
    const fieldEntries = Object.entries(recipe.fields);
    const rows = [];
    let truncatedItems = false;

    for (const root of roots) {
        const row = {};
        let hasValue = false;
        for (const [name, field] of fieldEntries) {
            const value = readRecipeField(root, field, baseURI);
            row[name] = value;
            if (value !== null) { hasValue = true; }
        }
        if (!hasValue) { continue; }
        if (rows.length >= maxItems) {
            truncatedItems = true;
            break;
        }
        rows.push(row);
    }

    const kept = [];
    let truncatedChars = false;
    let chars = 2;
    for (const row of rows) {
        const size = JSON.stringify(row).length + (kept.length > 0 ? 1 : 0);
        if (chars + size > maxChars) {
            truncatedChars = true;
            break;
        }
        kept.push(row);
        chars += size;
    }

    return {
        url: href,
        rows: kept,
        matched: roots.length,
        truncatedItems,
        truncatedChars
    };
}

function skillRecipeResultText(rows) {
    return JSON.stringify(rows, null, 2);
}

function buildSkillRecipeReference({ skillName, url, rows }) {
    return {
        label: `Recipe result from ${skillName} on ${url}`,
        body: `Items: ${rows.length}\n\n${skillRecipeResultText(rows)}`
    };
}
