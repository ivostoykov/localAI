import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const recipeSource = readFileSync('src/jslib/skill-recipe.js', 'utf8');
const librarySource = readFileSync('src/jslib/skill-library.js', 'utf8');
const internalSource = readFileSync('src/jslib/internal-tools.js', 'utf8');
const rankingSource = readFileSync('src/jslib/skill-ranking.js', 'utf8');
const mainSource = readFileSync('src/lai-main.js', 'utf8');
const sidebarSource = readFileSync('src/sidebar.html', 'utf8');

const recipe = {
    match: ['https://example.com/jobs/*'],
    fields: { title: { selector: 'h1' } }
};
const body = `Read jobs.\n\n\`\`\`lai-recipe\n${JSON.stringify(recipe)}\n\`\`\``;
const skill = { name: 'jobs', description: 'Read jobs', body };

const extractionActions = ['runSkillRecipe', 'extractSkillRecipe', 'attachRecipeResult', 'discardRecipeResult'];
const usedExtraction = sendMessage => sendMessage.mock.calls
    .some(([message]) => extractionActions.includes(message?.action));

function fakeStorage(records) {
    return {
        async get(key) {
            if (typeof key === 'string') { return { [key]: records[key] }; }
            return { ...records };
        },
        async set(values) { Object.assign(records, values); }
    };
}

const loadInternal = chrome => new Function('deps', `
    with (deps) { ${internalSource}\n${librarySource}\n
      return { execInternalTool, createSkillLibrary }; }
`)({ chrome, manifest: { name: 'test' }, storageSkillsKey: 'aiSkills' });

describe('recipe execution stays unreachable from model and data paths (#165)', () => {
    it('read_skill returns the body, recipe included, without dispatching extraction', async () => {
        const sendMessage = vi.fn(async () => ({ result: {} }));
        const storage = fakeStorage({ aiSkills: [skill] });
        const { execInternalTool } = loadInternal({ storage: { local: storage }, tabs: { sendMessage } });
        const result = await execInternalTool(
            { function: { name: 'read_skill', arguments: { name: 'jobs' } } },
            null,
            {}
        );

        expect(result).toContain(body);
        expect(sendMessage).not.toHaveBeenCalled();
        expect(usedExtraction(sendMessage)).toBe(false);
    });

    it('ranking a catalogue with recipes never dispatches extraction', async () => {
        const sendMessage = vi.fn();
        const chrome = { runtime: { sendMessage }, tabs: { sendMessage } };
        const askDecision = vi.fn(async () => Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`skill_${index}`, { type: 'score', score: 2 }])
        ));
        const rankSkills = new Function('deps', `
            with (deps) { ${rankingSource}\n return rankSkills; }
        `)({ chrome, askDecision });
        const skills = Array.from({ length: 12 }, (_, index) => ({
            name: `skill-${index}`,
            description: 'Jobs',
            body
        }));
        const result = await rankSkills(skills, 'Find jobs', [], undefined, {
            enabled: true,
            selectedNames: new Set()
        });

        expect(result.status).toBe('ranked');
        expect(usedExtraction(sendMessage)).toBe(false);
        expect(vi.mocked(chrome.tabs.sendMessage).mock.calls).toEqual([]);
    });

    it('importing a skill keeps the recipe as text only', async () => {
        const sendMessage = vi.fn();
        const chrome = { runtime: { sendMessage }, tabs: { sendMessage } };
        const { parseSkillMarkdown, validateSkill } = new Function('chrome', `
            ${recipeSource}\n${librarySource}\n
            return { parseSkillMarkdown, validateSkill };`
        )(chrome);
        const markdown = `---\nname: "jobs"\ndescription: "Read jobs"\n---\n${body}`;
        const parsed = parseSkillMarkdown(markdown);

        expect(parsed.body).toBe(body);
        expect(validateSkill({ ...parsed, name: 'jobs' })).toBeNull();
        expect(sendMessage).not.toHaveBeenCalled();
    });

    it('selecting a skill with $ never dispatches extraction', async () => {
        const { document } = new JSDOM(sidebarSource).window;
        document.defaultView.HTMLElement.prototype.scrollIntoView = vi.fn();
        const input = document.getElementById('laiUserInput');
        const bindings = mainSource.match(/^(?:const selectedSkillNames|let composerSkills|let attachedRecipeResultId).*$/gm).join('\n');
        const names = [
            'adjustHeight', 'laiGetActiveTrigger', 'laiInsertSuggestionSuffix', 'laiShowSuggestions', 'laiHideSuggestions',
            'laiMoveSuggestionSelection', 'laiConfirmSuggestion', 'laiUpdateSuggestions',
            'retainSelectedSkills', 'clearSelectedSkills'
        ];
        const extract = name => mainSource.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^\\}`, 'm'))[0];
        // No runtime or tabs mock: the selection path must not need a messaging channel at all.
        const api = new Function('deps', `
            with (deps) { ${bindings}
              composerSkills = ${JSON.stringify([skill])};
              ${names.map(extract).join('\n')}
              return { laiUpdateSuggestions, laiConfirmSuggestion, selectedSkillNames }; }
        `)({ document, getShadowRoot: () => document });

        input.value = '$jobs';
        input.setSelectionRange(5, 5);
        api.laiUpdateSuggestions(input);
        expect(api.laiConfirmSuggestion()).toBe(true);
        expect(input.value).toBe('$jobs ');
        expect(api.selectedSkillNames.has('jobs')).toBe(true);
    });
});
