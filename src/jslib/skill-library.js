const skillImportByteLimit = 256 * 1024;

function readSkillFile(file, view) {
    return new Promise((resolve, reject) => {
        const reader = new view.FileReader();
        reader.addEventListener('load', () => resolve(String(reader.result)));
        reader.addEventListener('error', () => reject(reader.error ?? new Error('The file could not be read.')));
        reader.readAsText(file);
    });
}

function parseSkillMarkdown(text) {
    const source = (typeof text === 'string' ? text : '').replace(/^\uFEFF/, '');
    const frontmatter = locateSkillFrontmatter(source);
    if (!frontmatter) { return { body: source }; }
    const fields = parseSkillFrontmatter(frontmatter.block);
    return { name: fields.name, description: fields.description, body: source.slice(frontmatter.end) };
}

function formatSkillMarkdown(skill) {
    return `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.description)}\n---\n${skill.body}`;
}

function locateSkillFrontmatter(source) {
    const openingEnd = source.indexOf('\n');
    if (openingEnd < 0 || source.slice(0, openingEnd).replace(/\r$/, '') !== '---') { return null; }
    const blockStart = openingEnd + 1;
    let start = blockStart;
    while (start <= source.length) {
        const newline = source.indexOf('\n', start);
        const end = newline < 0 ? source.length : newline;
        if (source.slice(start, end).replace(/\r$/, '') === '---') {
            return { block: source.slice(blockStart, start), end: newline < 0 ? end : end + 1 };
        }
        if (newline < 0) { break; }
        start = newline + 1;
    }
    return null;
}

function parseSkillFrontmatter(block) {
    const lines = block.split('\n').map(line => line.replace(/\r$/, ''));
    if (lines.at(-1) === '') { lines.pop(); }
    const fields = {};
    for (let index = 0; index < lines.length; index++) {
        const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(lines[index]);
        if (!match) { continue; }
        const continuation = [];
        let next = index + 1;
        while (next < lines.length && (lines[next].trim() === '' || /^\s/.test(lines[next]))) {
            continuation.push(lines[next]);
            next++;
        }
        index = next - 1;
        if (match[1] !== 'name' && match[1] !== 'description') { continue; }
        fields[match[1]] = parseSkillFieldValue(match[2], continuation);
    }
    return fields;
}

function parseSkillFieldValue(raw, continuation) {
    const value = raw.trim();
    if (value.startsWith('|') || value.startsWith('>')) {
        return parseSkillBlockScalar(value[0], value.slice(1).trim(), continuation);
    }
    if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
        try { return JSON.parse(value); } catch { /* Allow existing non-JSON quoted values. */ }
        return value.slice(1, -1).replace(/\\(["\\])/g, '$1');
    }
    if (value.length > 1 && value.startsWith("'") && value.endsWith("'")) {
        return value.slice(1, -1).replace(/''/g, "'");
    }
    return value;
}

function parseSkillBlockScalar(style, indicator, lines) {
    const firstContent = lines.find(line => line.trim() !== '');
    if (firstContent === undefined) { return ''; }
    const indent = /^\s*/.exec(firstContent)[0].length;
    const stripped = lines.map(line => line.trim() === '' ? '' : line.slice(indent));
    const folded = stripped.reduce((result, line) => {
        if (line === '') { return `${result}\n`; }
        return result && !result.endsWith('\n') ? `${result} ${line}` : result + line;
    }, '');
    const text = `${style === '|' ? stripped.join('\n') : folded}\n`;
    if (indicator === '-') { return text.replace(/\n+$/, ''); }
    if (indicator === '+') { return text; }
    return `${text.replace(/\n+$/, '')}\n`;
}

function validateSkill(skill, skills = [], originalName) {
    const name = typeof skill?.name === 'string' ? skill.name.trim() : '';
    const description = typeof skill?.description === 'string' ? skill.description.trim() : '';
    if (!name) { return 'Enter a skill name.'; }
    if (name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        return 'Use up to 64 lowercase letters, digits and single hyphens between words.';
    }
    if (skills.some(entry => entry.name !== originalName && entry.name.toLowerCase() === name)) {
        return 'A skill with this name already exists.';
    }
    if (!description) { return 'Enter a skill description.'; }
    if (description.length > 1024) { return 'Use no more than 1024 characters for the description.'; }
    if (typeof skill.body !== 'string' || !skill.body.trim()) { return 'Enter the skill instructions.'; }
    if (typeof extractSkillRecipe === 'function') {
        const parsed = extractSkillRecipe(skill.body);
        if (parsed.error) { return parsed.error; }
    }
    return null;
}

function createSkillLibrary(storage = chrome.storage.local, locks = globalThis.navigator?.locks) {
    async function list() {
        const entries = await storage.get(storageSkillsKey);
        return entries[storageSkillsKey] ?? [];
    }

    async function change(edit) {
        return locks.request(storageSkillsKey, async () => {
            const skills = await list();
            const result = edit(skills);
            await storage.set({ [storageSkillsKey]: skills });
            return result;
        });
    }

    function save(skill, originalName) {
        return change(skills => {
            const index = skills.findIndex(entry => entry.name === originalName);
            if (originalName !== undefined && index < 0) { throw new Error('This skill no longer exists.'); }
            const error = validateSkill(skill, skills, originalName);
            if (error) { throw new Error(error); }

            const now = new Date().toISOString();
            const record = {
                name: skill.name.trim(),
                description: skill.description.trim(),
                body: skill.body,
                createdAt: skills[index]?.createdAt ?? now,
                updatedAt: now
            };
            if (index < 0) { skills.push(record); }
            else { skills[index] = record; }
            return record;
        });
    }

    return {
        list,
        deleteAll: () => change(skills => { skills.length = 0; }),
        async get(name) {
            if (typeof name !== 'string') { return undefined; }
            const lookupName = name.trim().toLowerCase();
            return (await list()).find(skill => skill.name.toLowerCase() === lookupName);
        },
        create: skill => save(skill),
        update: (name, skill) => save(skill, name),
        delete(name) {
            return change(skills => {
                const index = skills.findIndex(skill => skill.name === name);
                if (index < 0) { throw new Error('This skill no longer exists.'); }
                skills.splice(index, 1);
            });
        }
    };
}
