// Explicit, sidebar-only dispatch of a skill recipe (#165). The background owns
// the pending result because the host page output must not round-trip through a
// caller that could replay it into a different prompt.

const skillRecipePendingPrefix = 'skillRecipePending:';
const skillRecipePendingTtlMs = 10 * 60 * 1000;

function createSkillRecipeRunner({
    registry,
    library,
    tabs,
    storage = globalThis.chrome?.storage?.session,
    now = () => Date.now(),
    ttl = skillRecipePendingTtlMs
}) {
    const memory = new Map(); // fallback when the browser has no session storage
    const inFlight = new Map(); // tabId -> requestId of the run in progress
    let sessionUsable = null;

    function pendingKey(tabId) {
        return `${skillRecipePendingPrefix}${tabId}`;
    }

    async function hasSessionStorage() {
        if (sessionUsable !== null) { return sessionUsable; }
        if (typeof storage?.get !== 'function' || typeof storage?.set !== 'function') {
            sessionUsable = false;
            return false;
        }
        try {
            await storage.get(pendingKey(-1));
            sessionUsable = true;
        } catch {
            sessionUsable = false;
        }
        return sessionUsable;
    }

    async function readPending(tabId) {
        if (await hasSessionStorage()) {
            try {
                return (await storage.get(pendingKey(tabId)))?.[pendingKey(tabId)] ?? null;
            } catch {
                sessionUsable = false;
            }
        }
        return memory.get(tabId) ?? null;
    }

    async function writePending(tabId, record) {
        if (await hasSessionStorage()) {
            try {
                await storage.set({ [pendingKey(tabId)]: record });
                return;
            } catch {
                sessionUsable = false;
            }
        }
        memory.set(tabId, record);
    }

    async function removePending(tabId) {
        memory.delete(tabId);
        if (await hasSessionStorage()) {
            try {
                await storage.remove?.(pendingKey(tabId));
            } catch {
                sessionUsable = false;
            }
        }
    }

    async function current(tabId) {
        const record = await readPending(tabId);
        if (!record) { return null; }
        // An expired result must not come back after a worker restart.
        if (!Number.isFinite(record.createdAt) || now() - record.createdAt > ttl) {
            await removePending(tabId);
            return null;
        }
        return record;
    }

    async function isConfirmed(sender) {
        return !!registry?.isConfirmedSender && await registry.isConfirmedSender(sender);
    }

    function tabIdOf(sender) {
        return typeof sender?.tab?.id === 'number' ? sender.tab.id : null;
    }

    function fail(error) {
        return { ok: false, error };
    }

    async function run(sender, request = {}) {
        if (!await isConfirmed(sender)) { return fail('Run a recipe from the Skills panel.'); }
        const tabId = tabIdOf(sender);
        if (tabId === null) { return fail('The host tab is unavailable.'); }

        const requestId = typeof request.requestId === 'string' ? request.requestId.trim() : '';
        if (!requestId || requestId.length > 100) { return fail('Missing request id.'); }
        if (inFlight.get(tabId) === requestId) { return { ok: false, ignored: true }; }
        if (inFlight.has(tabId)) { return fail('A recipe is already running.'); }

        const skillName = typeof request.skillName === 'string' ? request.skillName.trim() : '';
        if (!skillName) { return fail('Missing skill name.'); }

        inFlight.set(tabId, requestId);
        try {
            const skill = await library.get(skillName);
            if (!skill) { return fail('This skill no longer exists.'); }

            const parsed = extractSkillRecipe(skill.body);
            if (parsed.error) { return fail(parsed.error); }
            if (!parsed.recipe) { return fail('This skill has no recipe.'); }

            let tab;
            try {
                tab = await tabs.get(tabId);
            } catch {
                return fail('The page is not available.');
            }
            const url = typeof tab?.url === 'string' ? tab.url : '';
            if (!skillRecipeMatchesUrl(parsed.recipe.match, url)) {
                return fail('This page does not match the recipe.');
            }

            let response;
            try {
                response = await tabs.sendMessage(tabId, {
                    action: 'extractSkillRecipe',
                    requestId,
                    recipe: parsed.recipe
                }, { frameId: 0 });
            } catch {
                return fail('The page did not answer. Reload it and try again.');
            }

            if (!response || response.error) {
                return fail(response?.error ?? 'The page did not return a result.');
            }
            const result = response.result;
            if (!result || !Array.isArray(result.rows) || result.rows.length === 0) {
                return fail('The recipe found no items on this page.');
            }

            const stored = {
                id: requestId,
                skillName: skill.name,
                url: typeof result.url === 'string' && result.url ? result.url : url,
                rows: result.rows,
                matched: Number.isInteger(result.matched) ? result.matched : result.rows.length,
                truncatedItems: result.truncatedItems === true,
                truncatedChars: result.truncatedChars === true,
                limit: parsed.recipe.limit,
                attached: false,
                createdAt: now()
            };
            await writePending(tabId, stored);

            return {
                ok: true,
                id: stored.id,
                skillName: stored.skillName,
                url: stored.url,
                rows: stored.rows,
                matched: stored.matched,
                truncatedItems: stored.truncatedItems,
                truncatedChars: stored.truncatedChars,
                limit: stored.limit
            };
        } finally {
            inFlight.delete(tabId);
        }
    }

    async function attach(sender, request = {}) {
        if (!await isConfirmed(sender)) { return fail('Attach a recipe result from the Skills panel.'); }
        const tabId = tabIdOf(sender);
        const stored = tabId === null ? null : await current(tabId);
        if (!stored || stored.id !== request.id) { return fail('That result is no longer available. Run the recipe again.'); }
        stored.attached = true;
        await writePending(tabId, stored);
        return { ok: true };
    }

    async function discard(sender, request = {}) {
        if (!await isConfirmed(sender)) { return fail('Discard a recipe result from the Skills panel.'); }
        const tabId = tabIdOf(sender);
        const stored = tabId === null ? null : await readPending(tabId);
        if (stored && stored.id === request.id) { await removePending(tabId); }
        return { ok: true };
    }

    // Called once per request assembly. A result is consumed only after Attach, so
    // the same page data cannot leak into a later prompt or another tab.
    async function takeAttached(tabId, expectedId) {
        if (tabId == null) { return null; }
        const stored = await current(tabId);
        if (!stored?.attached) { return null; }
        if (expectedId && stored.id !== expectedId) { return null; }
        await removePending(tabId);
        return stored;
    }

    async function clear(tabId) {
        if (tabId == null) { return; }
        inFlight.delete(tabId);
        await removePending(tabId);
    }

    return { run, attach, discard, takeAttached, clear };
}
