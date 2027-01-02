const cloudUsage = (() => {
    let pending;

    function amount(value) {
        return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER / 100 ? value : null;
    }

    function timestamp(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
        const time = Date.parse(value);
        return Number.isFinite(time) ? time : null;
    }

    function normalise(data) {
        const included = data?.included;
        const limits = [];
        for (const [field, label] of [['session', 'Session'], ['weekly', 'Weekly']]) {
            const remaining = included?.[field]?.remaining_percent;
            if (Number.isFinite(remaining) && remaining >= 0 && remaining <= 100) {
                limits.push({ label, used: 100 - remaining, resetsAt: timestamp(included[field].resets_at) });
            }
        }
        const allowance = amount(included?.allowance_usd);
        const balance = amount(included?.balance_usd);
        const left = allowance !== null && balance > allowance ? null : balance;
        const credit = amount(data?.purchased?.balance_usd);
        if (!limits.length && left === null && credit === null) return null;
        return { limits, left, allowance, credit, endsAt: timestamp(included?.period?.until), readAt: Date.now() };
    }

    async function read(address) {
        const store = chrome.storage.session;
        const { usageAttempt, usageResult } = await store.get(['usageAttempt', 'usageResult']);
        const now = Date.now();
        if (usageAttempt?.next > now) return usageResult?.address === address ? usageResult.balance : null;

        // A key or endpoint change removes the ticket without lifting the rate limit.
        const attempt = { at: now, next: now + 60000 };
        await store.set({ usageAttempt: attempt, usageTicket: now });
        let balance = null;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const response = await cloudKey.request(new URL('/api/balance', address).href, {
                signal: controller.signal, redirect: 'error', cache: 'no-store', credentials: 'omit'
            });
            const retry = response.headers?.get('Retry-After')?.trim();
            if (retry) {
                const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
                if (Number.isFinite(until) && until > attempt.next) {
                    await store.set({ usageAttempt: { ...attempt, next: until } });
                }
            }
            if (response.ok) balance = normalise(await response.json());
            if (!balance) console.debug('Cloud usage unavailable', response.status);
        } catch {
            console.debug('Cloud usage request failed.');
        } finally {
            clearTimeout(timer);
        }
        if ((await store.get('usageTicket')).usageTicket !== now) return null;
        await store.set({ usageResult: { address, balance } });
        return balance;
    }

    async function current() {
        const { aiUrl, aiModel } = await getLaiOptions() || {};
        if (!aiModel || !aiUrl || !await isCloudModelRequest([aiModel], aiUrl)) return { cloud: false };
        let address;
        try {
            const url = new URL(aiUrl);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
                throw new Error('Invalid endpoint');
            }
            address = url.origin;
        } catch {
            console.debug('Cloud usage endpoint unavailable.');
            return { cloud: true, balance: null };
        }
        if (!pending) {
            const result = read(address).catch(() => {
                console.debug('Cloud usage storage unavailable.');
                return null;
            }).finally(() => { pending = null; });
            pending = { address, result };
        }
        const balance = pending.address === address ? await pending.result : null;
        return { cloud: true, address, balance };
    }

    return { current };
})();
