import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const read = file => readFileSync('src/' + file, 'utf8');

async function panel() {
    const root = document.createElement('div').attachShadow({ mode: 'open' });
    root.innerHTML = read('sidebar.html');
    const stored = { tempInput: 0, aiModel: 'test' };
    const set = vi.fn();
    const showMessage = vi.fn();
    const chrome = { runtime: { getManifest: () => ({}) }, storage: { sync: { get: async () => ({ laiOptions: stored }), set } } };
    const api = new Function('chrome', 'getShadowRoot', 'showMessage', `
        ${read('jslib/constants.js')}
        ${read('jslib/sessions.js')}
        ${read('jslib/ribbon.js')}
        return { getOptions, initModelModifiers, getModelModifiers, onModelOptionsChanged };
    `)(chrome, () => root, showMessage);
    api.initModelModifiers(root, (await api.getOptions()).modelOptions);
    const input = (id, value) => {
        const field = root.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    };
    const update = modelOptions => api.onModelOptionsChanged({ laiOptions: { oldValue: stored, newValue: { ...stored, modelOptions } } }, 'sync');
    return { root, stored, set, showMessage, input, update, readValues: api.getModelModifiers, save: () => root.getElementById('saveModelDefaults').click() };
}

it('keeps panel edits and explicit clearing across changes to defaults', async () => {
    const { root, input, update, readValues } = await panel();
    expect(readValues()).toEqual({ temperature: 0 });
    expect(root.getElementById('num_ctx').placeholder).toBe('auto');
    input('tempInput', '');
    expect(readValues()).toBeUndefined();
    input('seed', '0');
    expect((await panel()).readValues()).toEqual({ temperature: 0 });
    expect(update({ temperature: 1, seed: 1, num_ctx: 8192, stop: ['END'] })).toBe(false);
    expect(root.getElementById('stop').value).toBe('END');
    expect(readValues()).toEqual({ seed: 0, num_ctx: 8192, stop: ['END'] });
});

it('saves current defaults and follows subsequent updates', async () => {
    const { stored, input, save, set, update, readValues, showMessage } = await panel();
    stored.modelOptions = { future: true, num_ctx: 32 };
    input('stop', 'done');
    save();
    await vi.waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.any(String), 'success'));
    expect(set.mock.calls[0][0].laiOptions.modelOptions).toEqual({ temperature: 0, stop: ['done'], future: true });
    update({ temperature: 0.8 });
    expect(readValues()).toEqual({ temperature: 0.8 });
});

it('names invalid fields and preserves edits when storage fails', async () => {
    const { input, save, set, update, readValues, showMessage } = await panel();
    input('top_p', '2');
    save();
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('top_p'), 'error');
    expect(set).not.toHaveBeenCalled();
    input('top_p', '0.5');
    set.mockRejectedValueOnce(new Error('quota'));
    save();
    await vi.waitFor(() => expect(showMessage).toHaveBeenCalledTimes(2));
    expect(showMessage).toHaveBeenLastCalledWith(expect.any(String), 'error');
    update({});
    expect(readValues()).toEqual({ top_p: 0.5 });
});
