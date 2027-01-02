import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cloudKeyCode = fs.readFileSync(path.join(__dirname, '../src/jslib/cloud-key.js'), 'utf-8');
const FAKE_KEY = 'test-key-not-a-real-secret';

function loadCloudKey(fetchMock, extras = {}) {
    return new Function('fetch', 'console', 'chrome', `${cloudKeyCode}; return cloudKey;`)(
        fetchMock,
        extras.console || console,
        extras.chrome || {}
    );
}

describe('cloud-key.js', () => {
    let cloudKey;
    let fetchMock;
    let consoleSpy;
    let storageSet;
    let runtimeSendMessage;

    beforeEach(async () => {
        fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
        consoleSpy = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
        storageSet = vi.fn();
        runtimeSendMessage = vi.fn();
        cloudKey = loadCloudKey(fetchMock, {
            console: consoleSpy,
            chrome: { storage: { local: { set: storageSet }, sync: { set: storageSet }, session: { set: storageSet } }, runtime: { sendMessage: runtimeSendMessage } }
        });
        if (await cloudKey.has()) { await cloudKey.remove(); }
        vi.clearAllMocks();
    });

    describe('isDirect', () => {
        it.each([
            'https://ollama.com',
            'https://ollama.com/api/chat',
            'https://ollama.com:443/api/tags',
            new URL('https://ollama.com/api/show')
        ])('accepts %s', url => {
            expect(cloudKey.isDirect(url)).toBe(true);
        });

        it.each([
            'http://ollama.com/api/chat',
            'https://ollama.com.example.org/api/chat',
            'https://api.ollama.com/api/chat',
            'https://ollama.com:8443/api/chat',
            'https://user@ollama.com/api/chat',
            'https://user:pass@ollama.com/api/chat',
            'http://localhost:11434/api/chat',
            'not a url',
            ''
        ])('rejects %s', url => {
            expect(cloudKey.isDirect(url)).toBe(false);
        });
    });

    describe('key storage', () => {
        it('invalidates cached and pending balances on save and removal without lifting the rate limit', async () => {
            const remove = vi.fn();
            const keys = loadCloudKey(fetchMock, { chrome: { storage: { session: { remove } } } });
            await keys.save(FAKE_KEY);
            await keys.request('https://ollama.com/api/balance');
            expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + FAKE_KEY);
            await keys.remove();
            expect(remove.mock.calls).toEqual([[['usageResult', 'usageTicket']], [['usageResult', 'usageTicket']]]);
        });

        it('saves a trimmed key, reports it and removes it', async () => {
            await cloudKey.save(`  ${FAKE_KEY}  `);

            expect(await cloudKey.has()).toBe(true);
            expect(cloudKey).not.toHaveProperty('get');

            await cloudKey.remove();
            expect(await cloudKey.has()).toBe(false);
        });

        it.each([
            ['empty', '   '],
            ['spaces', 'two words'],
            ['line break', `one\ntwo`],
            ['non-ASCII', 'clé'],
            ['non-string', 42]
        ])('rejects an %s value without storing it', async (_label, value) => {
            await expect(cloudKey.save(value)).rejects.toThrow(Error);
            expect(await cloudKey.has()).toBe(false);
        });

        it('does not put the key in an error message or storage outside IndexedDB', async () => {
            for (const value of [`${FAKE_KEY} space`, ` ${FAKE_KEY} `]) {
                const error = await cloudKey.save(value).catch(caught => caught);
                expect(String(error?.message || '')).not.toContain(FAKE_KEY);
            }
            await cloudKey.save(`  ${FAKE_KEY} `);
            expect(JSON.stringify(consoleSpy)).not.toContain(FAKE_KEY);
            expect(storageSet).not.toHaveBeenCalled();
        });
    });

    describe('request', () => {
        it('adds the key and forces redirect error on a direct request', async () => {
            await cloudKey.save(FAKE_KEY);

            await cloudKey.request('https://ollama.com/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                redirect: 'follow',
                body: '{}'
            });

            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe('https://ollama.com/api/chat');
            expect(init.headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
            expect(init.headers['Content-Type']).toBe('application/json');
            expect(init.redirect).toBe('error');
            expect(init.method).toBe('POST');
            expect(init.body).toBe('{}');
        });

        it('forces redirect error on a direct request without a stored key', async () => {
            await cloudKey.request('https://ollama.com/api/tags', { redirect: 'follow' });

            const [, init] = fetchMock.mock.calls[0];
            expect(init.headers?.Authorization).toBeUndefined();
            expect(init.redirect).toBe('error');
        });

        it('leaves another origin as a plain request without the key', async () => {
            await cloudKey.save(FAKE_KEY);
            const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'follow' };

            await cloudKey.request('https://api.ollama.com/api/chat', init);

            expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://api.ollama.com/api/chat', init);
        });

        it('does not leak the key in the request URL or init beyond the authorization header', async () => {
            await cloudKey.save(FAKE_KEY);

            await cloudKey.request('https://ollama.com/api/chat', { method: 'POST', body: '{}' });

            const [url, init] = fetchMock.mock.calls[0];
            expect(String(url)).not.toContain(FAKE_KEY);
            expect(JSON.stringify({ ...init, headers: { ...init.headers, Authorization: '' } })).not.toContain(FAKE_KEY);
        });

        it.each([
            'http://ollama.com/api/chat',
            'https://ollama.com.example.org/api/chat',
            'https://api.ollama.com/api/chat',
            'https://ollama.com:8443/api/chat',
            'https://user@ollama.com/api/chat',
            'http://localhost:11434/api/chat'
        ])('never sends the key to %s', async url => {
            await cloudKey.save(FAKE_KEY);

            await cloudKey.request(url, { headers: { 'Content-Type': 'application/json' } });

            const [calledUrl, init] = fetchMock.mock.calls[0];
            expect(calledUrl).toBe(url);
            expect(new Headers(init.headers).get('Authorization')).toBeNull();
        });

        it('keeps the key out of console calls, errors, runtime messages and chrome.storage', async () => {
            await cloudKey.save(FAKE_KEY);
            fetchMock.mockRejectedValue(new Error('network failed'));

            await expect(cloudKey.request('https://ollama.com/api/chat', { body: '{}' })).rejects.toThrow('network failed');
            await expect(cloudKey.check()).resolves.toBe('unknown');

            expect(JSON.stringify(consoleSpy)).not.toContain(FAKE_KEY);
            expect(JSON.stringify(storageSet.mock.calls)).not.toContain(FAKE_KEY);
            expect(JSON.stringify(Object.values(consoleSpy).flatMap(fn => fn.mock?.calls || []))).not.toContain(FAKE_KEY);
            expect(runtimeSendMessage).not.toHaveBeenCalled();
            expect(JSON.stringify(runtimeSendMessage.mock.calls)).not.toContain(FAKE_KEY);
        });
    });

    describe('check', () => {
        it('returns missing without sending a request when no key is stored', async () => {
            await expect(cloudKey.check()).resolves.toBe('missing');
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it('posts to /api/me with the key and reports ok', async () => {
            await cloudKey.save(FAKE_KEY);
            fetchMock.mockResolvedValueOnce({ ok: true, status: 200 });

            await expect(cloudKey.check()).resolves.toBe('ok');

            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe('https://ollama.com/api/me');
            expect(init.method).toBe('POST');
            expect(init.headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
            expect(init.redirect).toBe('error');
        });

        it.each([401, 403])('reports refused for HTTP %s', async status => {
            await cloudKey.save(FAKE_KEY);
            fetchMock.mockResolvedValueOnce({ ok: false, status });

            await expect(cloudKey.check()).resolves.toBe('refused');
        });

        it.each([
            ['HTTP 500', () => ({ ok: false, status: 500 })],
            ['HTTP 302', () => ({ ok: false, status: 302 })],
            ['network error', () => Promise.reject(new TypeError('Failed to fetch'))]
        ])('reports unknown for %s', async (_label, response) => {
            await cloudKey.save(FAKE_KEY);
            fetchMock.mockImplementationOnce(response);

            await expect(cloudKey.check()).resolves.toBe('unknown');
        });
    });
});
