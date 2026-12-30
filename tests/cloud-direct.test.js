import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backgroundCode = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf-8');
const prepareModelsCode = backgroundCode.match(/async function prepareModels\([\s\S]*?\n}\n/)[0];
const loadPrepareModels = deps => new Function('deps', `with (deps) { ${prepareModelsCode}; return prepareModels; }`)(deps);

function createDeps({ aiUrl, direct }) {
    const fetch = vi.fn(async () => ({ status: 200, statusText: 'OK', ok: true }));
    const cloudKey = {
        isDirect: vi.fn(() => direct),
        request: vi.fn((url, init) => fetch(url, init))
    };
    const deps = {
        getLaiOptions: vi.fn(async () => ({ aiUrl })),
        resolveModelNameForRequest: vi.fn(async model => model),
        dumpInFrontConsole: vi.fn(async () => undefined),
        console: { debug: vi.fn(), error: vi.fn() },
        manifest: { name: 'Local AI helper' },
        getLineNumber: () => 'test',
        cloudKey,
        fetch
    };
    return { deps, fetch, cloudKey, prepareModels: loadPrepareModels(deps) };
}

describe('prepareModels direct Ollama Cloud', () => {
    it('returns the success shape without loading or unloading a cloud model', async () => {
        const { deps, fetch, cloudKey, prepareModels } = createDeps({
            aiUrl: 'https://ollama.com/api/chat',
            direct: true
        });

        await expect(prepareModels('glm-5.4', false)).resolves.toEqual({ status: 200, statusText: 'OK', ok: true });
        expect(fetch).not.toHaveBeenCalled();
        expect(cloudKey.request).not.toHaveBeenCalled();
        expect(deps.resolveModelNameForRequest).not.toHaveBeenCalled();
    });

    it('keeps the local load request through cloudKey.request', async () => {
        const { fetch, cloudKey, prepareModels } = createDeps({
            aiUrl: 'http://localhost:11434/api/chat',
            direct: false
        });

        await expect(prepareModels('llama3.2:latest', true)).resolves.toEqual({ status: 200, statusText: 'OK', ok: true });
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(cloudKey.request).toHaveBeenCalledTimes(1);
        const [url, init] = cloudKey.request.mock.calls[0];
        expect(url).toBe('http://localhost:11434/api/chat');
        expect(JSON.parse(init.body)).toEqual({ model: 'llama3.2:latest', messages: [], keep_alive: 0 });
    });
});
