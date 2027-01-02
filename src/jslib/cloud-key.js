const cloudKey = (() => {
    const providerOrigin = 'https://ollama.com';
    const databaseName = 'LocalAIKeys';
    const storeName = 'keys';
    const databaseVersion = 1;
    let databasePromise = null;

    function isDirect(url) {
        try {
            const parsed = url instanceof URL ? url : new URL(String(url));
            return parsed.protocol === 'https:' &&
                parsed.hostname === 'ollama.com' &&
                !parsed.port &&
                !parsed.username &&
                !parsed.password;
        } catch {
            return false;
        }
    }

    function openDatabase() {
        if (typeof indexedDB === 'undefined') {
            return Promise.reject(new Error('Key storage is unavailable.'));
        }
        if (!databasePromise) {
            databasePromise = new Promise((resolve, reject) => {
                let request;
                try {
                    request = indexedDB.open(databaseName, databaseVersion);
                } catch (error) {
                    reject(error);
                    return;
                }
                request.onupgradeneeded = () => {
                    const database = request.result;
                    if (!database.objectStoreNames.contains(storeName)) {
                        database.createObjectStore(storeName, { keyPath: 'origin' });
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error || new Error('Key storage is unavailable.'));
            });
            databasePromise.catch(() => { databasePromise = null; });
        }
        return databasePromise;
    }

    async function readStored() {
        try {
            const database = await openDatabase();
            return await new Promise(resolve => {
                const transaction = database.transaction(storeName, 'readonly');
                const request = transaction.objectStore(storeName).get(providerOrigin);
                request.onsuccess = () => resolve(request.result || null);
                request.onerror = () => resolve(null);
                transaction.onerror = () => resolve(null);
                transaction.onabort = () => resolve(null);
            });
        } catch {
            return null;
        }
    }

    function headersFor(init, key) {
        const headers = {};
        if (typeof Headers !== 'undefined' && init instanceof Headers) {
            init.forEach((value, name) => { headers[name] = value; });
        } else if (Array.isArray(init)) {
            for (const [name, value] of init) { headers[name] = value; }
        } else if (init && typeof init === 'object') {
            Object.assign(headers, init);
        }
        if (key) {
            for (const name of Object.keys(headers)) {
                if (name.toLowerCase() === 'authorization') { delete headers[name]; }
            }
            headers.Authorization = `Bearer ${key}`;
        }
        return headers;
    }

    async function has() {
        return Boolean(await readStored());
    }

    async function save(value) {
        const key = typeof value === 'string' ? value.trim() : '';
        if (!key) { throw new Error('Enter an API key.'); }
        if (/[^\x21-\x7E]/.test(key)) {
            throw new Error('The API key must not contain spaces, line breaks or non-ASCII characters.');
        }
        const database = await openDatabase();
        await new Promise((resolve, reject) => {
            const transaction = database.transaction(storeName, 'readwrite');
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(new Error('The API key could not be saved.'));
            transaction.onabort = () => reject(new Error('The API key could not be saved.'));
            transaction.objectStore(storeName).put({ origin: providerOrigin, key });
        });
        await chrome.storage?.session?.remove?.(['usageResult', 'usageTicket']);
    }

    async function remove() {
        const database = await openDatabase();
        await new Promise((resolve, reject) => {
            const transaction = database.transaction(storeName, 'readwrite');
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(new Error('The API key could not be removed.'));
            transaction.onabort = () => reject(new Error('The API key could not be removed.'));
            transaction.objectStore(storeName).delete(providerOrigin);
        });
        await chrome.storage?.session?.remove?.(['usageResult', 'usageTicket']);
    }

    async function request(url, init = {}) {
        if (!isDirect(url)) { return fetch(url, init); }
        const stored = await readStored();
        const base = init || {};
        const headers = stored?.key ? headersFor(base.headers, stored.key) : base.headers;
        return fetch(url, {
            ...base,
            ...(headers !== undefined && { headers }),
            redirect: 'error'
        });
    }

    async function check(signal) {
        if (!await has()) { return 'missing'; }
        try {
            const response = await request(`${providerOrigin}/api/me`, {
                method: 'POST',
                ...(signal && { signal })
            });
            if (response.ok) { return 'ok'; }
            if (response.status === 401 || response.status === 403) { return 'refused'; }
            return 'unknown';
        } catch {
            return 'unknown';
        }
    }

    return { isDirect, has, save, remove, request, check };
})();
