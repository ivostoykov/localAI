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
