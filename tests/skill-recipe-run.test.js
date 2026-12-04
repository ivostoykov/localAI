import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const recipeSource = readFileSync('src/jslib/skill-recipe.js', 'utf8');
const runSource = readFileSync('src/jslib/skill-recipe-run.js', 'utf8');
const loadRunner = new Function(`${recipeSource}\n${runSource};
    return { createSkillRecipeRunner };`);

const recipe = {
    match: ['https://example.com/jobs/*'],
    items: 'li.job-card',
    fields: { title: { selector: 'a.job-title' } }
};
const skill = {
    name: 'jobs',
    description: 'Read jobs',
    body: `Read them.\n\n\`\`\`lai-recipe\n${JSON.stringify(recipe)}\n\`\`\`\n`
};
const sender = { tab: { id: 7 }, frameId: 2, url: 'chrome-extension://abc/sidebar.html', id: 'abc' };
const extraction = {
    result: {
        url: 'https://example.com/jobs/1',
        rows: [{ title: 'Frontend developer' }],
        matched: 1,
        truncatedItems: false,
        truncatedChars: false
    }
};

function createEnv({ confirmed = true, tabUrl = 'https://example.com/jobs/1', send = vi.fn(async () => extraction), skillRecord = skill, storage } = {}) {
    const registry = { isConfirmedSender: vi.fn(async () => confirmed) };
    const library = { get: vi.fn(async name => (skillRecord?.name === name ? skillRecord : undefined)) };
    const tabs = {
        get: vi.fn(async id => ({ id, url: tabUrl })),
        sendMessage: send
    };
    let clock = 1000;
    const runner = loadRunner().createSkillRecipeRunner({
        registry,
        library,
        tabs,
        storage,
        now: () => clock,
        ttl: 5000
    });
    return { runner, registry, library, tabs, send, advance: ms => { clock += ms; } };
}

describe('recipe dispatch (#165)', () => {
    it('runs only for a confirmed sidebar sender against a matching tab', async () => {
        const env = createEnv();
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });

        expect(response.ok).toBe(true);
        expect(response.rows).toEqual([{ title: 'Frontend developer' }]);
        expect(response.limit).toEqual({ items: 50, chars: 20000 });
        expect(env.tabs.sendMessage).toHaveBeenCalledTimes(1);
        const [tabId, message, options] = env.tabs.sendMessage.mock.calls[0];
        expect(tabId).toBe(7);
        expect(message.action).toBe('extractSkillRecipe');
        expect(message.requestId).toBe('req-1');
        expect(message.recipe.items).toBe('li.job-card');
        expect(options).toEqual({ frameId: 0 });
    });

    it('rejects a sender that is not the confirmed sidebar frame', async () => {
        const env = createEnv({ confirmed: false });
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        expect(response.ok).toBe(false);
        expect(env.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('rejects a mismatching tab URL before messaging the page', async () => {
        const env = createEnv({ tabUrl: 'https://example.com/other' });
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        expect(response).toMatchObject({ ok: false, error: 'This page does not match the recipe.' });
        expect(env.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('ignores a duplicate request while the first run is in flight', async () => {
        let release;
        const send = vi.fn(() => new Promise(resolve => { release = () => resolve(extraction); }));
        const env = createEnv({ send });

        const first = env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        const duplicate = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        expect(duplicate).toEqual({ ok: false, ignored: true });
        const concurrent = await env.runner.run(sender, { requestId: 'req-2', skillName: 'jobs' });
        expect(concurrent.ok).toBe(false);

        release();
        expect((await first).ok).toBe(true);
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('reports a page error and an empty result without keeping a pending result', async () => {
        const failed = createEnv({ send: vi.fn(async () => ({ error: 'The page does not match the recipe.' })) });
        expect(await failed.runner.run(sender, { requestId: 'a', skillName: 'jobs' }))
            .toMatchObject({ ok: false, error: 'The page does not match the recipe.' });

        const empty = createEnv({ send: vi.fn(async () => ({ result: { rows: [], matched: 0 } })) });
        expect(await empty.runner.run(sender, { requestId: 'b', skillName: 'jobs' }))
            .toMatchObject({ ok: false, error: 'The recipe found no items on this page.' });
        expect(await empty.runner.takeAttached(7)).toBeNull();
    });

    it('rejects a skill without a recipe or with an invalid one', async () => {
        const none = createEnv({ skillRecord: { name: 'jobs', body: 'No recipe here.' } });
        expect(await none.runner.run(sender, { requestId: 'a', skillName: 'jobs' }))
            .toMatchObject({ ok: false, error: 'This skill has no recipe.' });

        const invalid = createEnv({
            skillRecord: {
                name: 'jobs',
                body: '```lai-recipe\n{"match":["ftp://x/*"],"fields":{"a":{"selector":"p"}}}\n```'
            }
        });
        expect((await invalid.runner.run(sender, { requestId: 'b', skillName: 'jobs' })).error).toMatch(/http or https/);
        expect(invalid.tabs.sendMessage).not.toHaveBeenCalled();
    });
});

describe('recipe attachment (#165)', () => {
    it('consumes an attached result once', async () => {
        const env = createEnv();
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });

        expect(await env.runner.attach(sender, { id: 'other' })).toMatchObject({ ok: false });
        expect(await env.runner.takeAttached(7)).toBeNull();

        expect(await env.runner.attach(sender, { id: response.id })).toEqual({ ok: true });
        const taken = await env.runner.takeAttached(7);
        expect(taken).toMatchObject({ skillName: 'jobs', url: 'https://example.com/jobs/1' });
        expect(taken.rows).toEqual([{ title: 'Frontend developer' }]);
        expect(await env.runner.takeAttached(7)).toBeNull();
    });

    it('discards a result and clears it on navigation', async () => {
        const env = createEnv();
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        expect(await env.runner.discard(sender, { id: response.id })).toEqual({ ok: true });
        expect(await env.runner.attach(sender, { id: response.id })).toMatchObject({ ok: false });

        await env.runner.run(sender, { requestId: 'req-2', skillName: 'jobs' });
        await env.runner.clear(7);
        expect(await env.runner.attach(sender, { id: 'req-2' })).toMatchObject({ ok: false });
    });

    it('rejects attach and discard from an unconfirmed sender', async () => {
        const env = createEnv({ confirmed: false });
        expect(await env.runner.attach(sender, { id: 'req-1' })).toMatchObject({ ok: false });
        expect(await env.runner.discard(sender, { id: 'req-1' })).toMatchObject({ ok: false });
    });

    it('expires an unattached result', async () => {
        const env = createEnv();
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        env.advance(6000);
        expect(await env.runner.attach(sender, { id: response.id })).toMatchObject({ ok: false });
    });
});

function fakeSession() {
    const data = {};
    return {
        data,
        async get(key) { return key in data ? { [key]: data[key] } : {}; },
        async set(values) { Object.assign(data, values); },
        async remove(key) { delete data[key]; }
    };
}

describe('recipe persistence across service-worker restarts (#165)', () => {
    it('keeps an attached result in session storage for a new worker', async () => {
        const storage = fakeSession();
        const first = createEnv({ storage });
        const response = await first.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        expect(await first.runner.attach(sender, { id: response.id })).toEqual({ ok: true });
        expect(Object.keys(storage.data)).toHaveLength(1);

        // A restarted worker builds a new runner over the same session storage.
        const second = createEnv({ storage });
        const taken = await second.runner.takeAttached(7, response.id);
        expect(taken).toMatchObject({ skillName: 'jobs', rows: [{ title: 'Frontend developer' }] });
        expect(await second.runner.takeAttached(7)).toBeNull();
        expect(Object.keys(storage.data)).toHaveLength(0);
    });

    it('does not consume a different attached result for an expected id', async () => {
        const storage = fakeSession();
        const env = createEnv({ storage });
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        await env.runner.attach(sender, { id: response.id });

        expect(await env.runner.takeAttached(7, 'some-other-id')).toBeNull();
        expect(await env.runner.takeAttached(7, response.id)).toMatchObject({ id: 'req-1' });
    });

    it('clears a stored pending result on navigation', async () => {
        const storage = fakeSession();
        const env = createEnv({ storage });
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        await env.runner.attach(sender, { id: response.id });
        await env.runner.clear(7);

        const restarted = createEnv({ storage });
        expect(await restarted.runner.takeAttached(7)).toBeNull();
        expect(Object.keys(storage.data)).toHaveLength(0);
    });

    it('falls back to memory when session storage is unavailable', async () => {
        const failing = {
            async get() { throw new Error('unavailable'); },
            async set() { throw new Error('unavailable'); },
            async remove() { throw new Error('unavailable'); }
        };
        const env = createEnv({ storage: failing });
        const response = await env.runner.run(sender, { requestId: 'req-1', skillName: 'jobs' });
        expect(await env.runner.attach(sender, { id: response.id })).toEqual({ ok: true });
        expect(await env.runner.takeAttached(7)).toMatchObject({ skillName: 'jobs' });
    });
});
