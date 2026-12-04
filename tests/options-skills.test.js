import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from '@webext-core/fake-browser';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = file => readFileSync(`src/${file}`, 'utf8');
const skill = { name: 'review-notes', description: 'Review: notes\nSecond "line" \\tail', body: '# Review\r\n\r\nKeep this ending.\r\n' };

describe('Options Skills', () => {
    let dom;
    let window;
    let select;
    let api;
    let downloads;
    let subscribers;

    beforeEach(async () => {
        await fakeBrowser.storage.local.clear();
        dom = new JSDOM(read('options.html'), { runScripts: 'outside-only' });
        ({ window } = dom);
        select = selector => window.document.querySelector(selector);
        subscribers = [];
        downloads = [];
        const storage = fakeBrowser.storage.local;
        window.chrome = {
            runtime: { getManifest: () => ({ name: 'Local AI helper', version: '1.31.17' }) },
            storage: {
                local: {
                    get: keys => storage.get(keys),
                    async set(data) {
                        await storage.set(data);
                        const changes = Object.fromEntries(Object.entries(data).map(([key, newValue]) => [key, { newValue }]));
                        subscribers.forEach(fn => fn(changes, 'local'));
                    }
                },
                onChanged: { addListener: fn => subscribers.push(fn) }
            }
        };
        Object.defineProperty(window.navigator, 'locks', { value: { request: async (_key, action) => action() } });
        window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
        window.HTMLDialogElement.prototype.close = function () { this.open = false; };
        window.confirm = vi.fn(() => true);
        let downloaded;
        window.Blob = class {
            constructor(parts) { downloaded = parts.join(''); }
        };
        window.URL.createObjectURL = () => 'blob:skills';
        window.URL.revokeObjectURL = () => {};
        window.HTMLAnchorElement.prototype.click = function () {
            downloads.push({ name: this.download, text: downloaded });
        };
        await new Promise(resolve => window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
        window.eval(['jslib/constants.js', 'jslib/skill-library.js', 'options-skills.js', 'options.js']
            .map(read).join('\n') + '\nwindow.api = { attachOptionsSkills, createSkillLibrary, formatSkillMarkdown, parseSkillMarkdown };');
        api = window.api;
        api.attachOptionsSkills();
    });

    afterEach(() => dom?.window.close());

    function submit(name, description, body) {
        select('#optionsSkillName').value = name;
        select('#optionsSkillDescription').value = description;
        select('#optionsSkillBody').value = body;
        select('#optionsSkillForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    }

    it('creates, edits, confirms deletion and cancels Delete All', async () => {
        select('#newSkillBtn').click();
        submit(skill.name, 'Description', 'Instructions');
        await vi.waitFor(() => expect(select('.options-skill-name').textContent).toBe(skill.name));
        select('.options-skill-edit').click();
        expect(select('#optionsSkillBody').value).toBe('Instructions');
        submit('updated', 'Updated description', 'Updated instructions');
        await vi.waitFor(() => expect(select('.options-skill-name').textContent).toBe('updated'));

        select('.options-skill-delete').click();
        select('.options-skill-cancel').click();
        expect(select('.options-skill-confirm').hidden).toBe(true);
        expect(window.document.activeElement).toBe(select('.options-skill-delete'));
        select('.options-skill-delete').click();
        select('.options-skill-approve').click();
        await vi.waitFor(() => expect(select('.options-skill-name')).toBeNull());

        await api.createSkillLibrary().create(skill);
        window.confirm.mockReturnValueOnce(false);
        select('#deleteSkillsBtn').click();
        expect(await api.createSkillLibrary().list()).toHaveLength(1);
        select('#deleteSkillsBtn').click();
        await vi.waitFor(() => expect(select('.options-skill-name')).toBeNull());
    });

    it('round-trips the Markdown download and exports a restorable JSON backup', async () => {
        await api.createSkillLibrary().create(skill);
        await vi.waitFor(() => expect(select('.options-skill-export')).toBeTruthy());
        select('.options-skill-export').click();
        expect(downloads[0].name).toBe('review-notes.SKILL.md');
        expect(api.parseSkillMarkdown(downloads[0].text)).toEqual(skill);
        select('#exportSkillsBtn').click();
        await vi.waitFor(() => expect(downloads).toHaveLength(2));
        expect(JSON.parse(downloads[1].text)).toMatchObject({ type: 'full-export', data: { aiSkills: [skill] } });
    });

    it('reports the result of every imported file without replacing an existing skill', async () => {
        await api.createSkillLibrary().create(skill);
        const file = (name, text) => new window.File([text], name);
        const broken = file('unreadable.md', 'text');
        const read = window.FileReader.prototype.readAsText;
        window.FileReader.prototype.readAsText = function (selected) {
            if (selected === broken) { this.dispatchEvent(new window.Event('error')); }
            else { read.call(this, selected); }
        };
        const imported = { ...skill, name: 'new-skill' };
        const files = [
            file('SKILL.md', api.formatSkillMarkdown(imported)),
            file('duplicate.md', api.formatSkillMarkdown({ ...skill, body: 'Replacement' })),
            file('invalid.md', 'No frontmatter'),
            file('empty.md', ''),
            file('large.md', 'x'.repeat(256 * 1024 + 1)),
            broken
        ];
        expect(select('#skillFiles').multiple).toBe(true);
        Object.defineProperty(select('#skillFiles'), 'files', { value: files });
        select('#skillFiles').dispatchEvent(new window.Event('change'));

        await vi.waitFor(() => expect(select('#skillImportReport').children).toHaveLength(6));
        expect(Array.from(select('#skillImportReport').children, item => item.textContent)).toEqual([
            'SKILL.md — Imported.',
            'duplicate.md — Duplicate name. A skill with this name already exists.',
            'invalid.md — Invalid. Enter a skill name.',
            'empty.md — Empty file.',
            'large.md — Too large. Choose a file no larger than 256 KiB.',
            'unreadable.md — Unreadable file.'
        ]);
        expect(await api.createSkillLibrary().list()).toMatchObject([skill, imported]);
    });

    it('updates the visible list on external local storage changes', async () => {
        await fakeBrowser.storage.local.set({ aiSkills: [skill] });
        subscribers.forEach(fn => fn({ aiSkills: { newValue: [skill] } }, 'local'));
        await vi.waitFor(() => expect(select('.options-skill-description').textContent).toBe(skill.description));
        await fakeBrowser.storage.local.set({ aiSkills: [] });
        subscribers.forEach(fn => fn({ aiSkills: { newValue: [] } }, 'local'));
        await vi.waitFor(() => expect(select('#skillsEmpty').hidden).toBe(false));
    });
});
