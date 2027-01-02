import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';

const source = fs.readFileSync('src/jslib/cloud-usage.js', 'utf8');
const background = fs.readFileSync('src/background.js', 'utf8');
const classify = background.match(/async function isCloudModelRequest\([\s\S]*?\n}/)[0];
const endpoint = 'http://localhost:11434/api/chat';
const plan = { included: { balance_usd: 4.75, allowance_usd: 10, period: { until: '2027-01-02T00:00:00Z' } },
    purchased: { balance_usd: 25 } };

function setup() {
    const data = {};
    const session = {
        get: async () => structuredClone(data),
        set: async fields => Object.assign(data, structuredClone(fields)),
        remove: async names => names.forEach(name => delete data[name])
    };
    const options = { aiUrl: endpoint, aiModel: 'test-cloud' };
    const request = vi.fn(async () => ({ ok: true, json: async () => plan }));
    const worker = () => new Function('chrome', 'cloudKey', 'getLaiOptions', 'getCachedModelInfo',
        classify + '\n' + source + '\nreturn cloudUsage;')({ storage: { session } },
        { request, isDirect: url => new URL(url).origin === 'https://ollama.com' }, async () => options, async () => null);
    return { data, options, session, worker, request };
}

describe('cloud usage', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it.each([endpoint, 'https://ollama.com/api/chat'])('reads both plans at %s', async aiUrl => {
        const { options, request, worker } = setup();
        options.aiUrl = aiUrl;
        if (aiUrl !== endpoint) options.aiModel = 'unsuffixed';
        const api = worker();
        expect((await api.current()).balance).toMatchObject({
            left: 4.75, allowance: 10, credit: 25, endsAt: Date.parse(plan.included.period.until)
        });
        expect(request).toHaveBeenCalledWith(new URL('/api/balance', aiUrl).href, expect.objectContaining({ redirect: 'error' }));
        vi.advanceTimersByTime(60000);
        request.mockResolvedValueOnce({ ok: true, json: async () => ({ included: {
            session: { remaining_percent: 100 }, weekly: { remaining_percent: 6, resets_at: plan.included.period.until }
        } }) });
        expect((await api.current()).balance.limits).toEqual([
            { label: 'Session', used: 0, resetsAt: null },
            { label: 'Weekly', used: 94, resetsAt: Date.parse(plan.included.period.until) }
        ]);
    });

    it('never requests a local model balance', async () => {
        const { options, request, worker } = setup();
        options.aiModel = 'local';
        expect(await worker().current()).toEqual({ cloud: false });
        expect(request).not.toHaveBeenCalled();
    });

    it('ignores malformed fields without storing the raw response', async () => {
        const { request, data, worker } = setup();
        request.mockResolvedValueOnce({ ok: true, json: async () => ({
            included: { session: { remaining_percent: 101 }, weekly: { remaining_percent: '95' },
                balance_usd: -5, allowance_usd: Infinity, period: { until: '<invalid>' } },
            purchased: { balance_usd: false }, extra: 'sensitive'
        }) });
        expect((await worker().current()).balance).toBeNull();
        expect(JSON.stringify(data)).not.toContain('sensitive');
    });

    it('shares an attempt across tabs and worker restarts and isolates endpoints', async () => {
        const { request, worker, options } = setup();
        const api = worker();
        const both = await Promise.all([api.current(), api.current()]);
        expect(both[0]).toEqual(both[1]);
        expect(await worker().current()).toEqual(both[0]);
        options.aiUrl = 'https://ollama.com/api/chat';
        expect((await worker().current()).balance).toBeNull();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('discards a response invalidated during a request', async () => {
        const { session, request, worker } = setup();
        request.mockImplementationOnce(async () => {
            await session.remove(['usageTicket', 'usageResult']);
            return { ok: true, json: async () => plan };
        });
        expect((await worker().current()).balance).toBeNull();
        expect((await worker().current()).balance).toBeNull();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it.each([401, 404, 429, 503])('clears stale limits on HTTP %i and throttles failures', async status => {
        const { request, worker, data } = setup();
        await worker().current();
        vi.advanceTimersByTime(60000);
        request.mockResolvedValueOnce({ ok: false, status });
        expect((await worker().current()).balance).toBeNull();
        expect(data.usageResult.balance).toBeNull();
        await worker().current();
        expect(request).toHaveBeenCalledTimes(2);
    });

    it.each(['seconds', 'date'])('respects Retry-After in %s form across restarts', async form => {
        const { request, worker } = setup();
        const retry = form === 'seconds' ? '120' : new Date(Date.now() + 120000).toUTCString();
        request.mockResolvedValueOnce({ ok: false, status: 429, headers: { get: () => retry } });
        await worker().current();
        vi.advanceTimersByTime(90000);
        await worker().current();
        expect(request).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(30000);
        await worker().current();
        expect(request).toHaveBeenCalledTimes(2);
    });

    it('aborts a stalled request', async () => {
        const { request, worker } = setup();
        request.mockImplementationOnce((url, { signal }) => new Promise((resolve, reject) =>
            signal.addEventListener('abort', () => reject(new Error('timeout')))));
        const result = worker().current();
        await vi.advanceTimersByTimeAsync(10000);
        expect((await result).balance).toBeNull();
    });
});
