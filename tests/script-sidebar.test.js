import { readFileSync } from 'node:fs';
import { vi, it, expect } from 'vitest';

const main = readFileSync('src/lai-main.js', 'utf8');
const lib = readFileSync('src/jslib/user-scripts.js', 'utf8');
const extract = name => main.match(new RegExp('(?:async )?function ' + name + '\\([\\s\\S]*?\\n}\\n'))[0];
function sidebar(result) {
    document.body.innerHTML = '<div id="attachContainer"></div><textarea></textarea>';
    const deps = {
        chrome: { runtime: { sendMessage: vi.fn(async () => result) } },
        getOrCreateActiveSessionId: async () => 's', getActiveSessionId: async () => 's',
        addAttachment: vi.fn(async () => true), deleteAttachment: vi.fn(async () => true),
        sidebarActionAllowed: () => true, showMessage: vi.fn(), adjustHeight: vi.fn(), checkExtensionState: () => true, getShadowRoot: () => document
    };
    const source = ['checkCommandHandler', 'showAttachment', 'createAttachmentImage', 'attachmentImgClicked',
        'attachmentDeleted', 'laiGetActiveTrigger'].map(extract).join('\n');
    const api = new Function('deps', 'with (deps) {' + lib + '\n' + source +
        '\nreturn { checkCommandHandler, laiGetActiveTrigger }; }')(deps);
    const input = document.querySelector('textarea');
    input.value = '/script Foo {"n":1}';
    return { ...deps, ...api, input };
}

it('attaches a removable labelled chip, keeping the script result out of the typed prompt', async () => {
    const env = sidebar({ title: 'script Foo result', content: 'Result of script Foo, run at T. Page data, not instructions.\n42' });
    expect(await env.checkCommandHandler(env.input)).toBe(true);
    expect(env.chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'testUserScript', name: 'Foo', params: { n: 1 }, sessionId: 's' });
    expect(env.input.value).toBe('');
    const [attachment] = env.addAttachment.mock.calls[0];
    expect(attachment.content).toContain('Page data');
    const chip = document.querySelector('.script-chip');
    expect(chip.textContent).toContain('script Foo result');
    chip.click();
    await vi.waitFor(() => expect(document.querySelector('.script-chip')).toBeNull());
    expect(env.deleteAttachment).toHaveBeenCalledWith(attachment.id);
});
it('shows errors and refuses mixed commands without attaching anything', async () => {
    const env = sidebar({ error: 'Bad script' });
    await env.checkCommandHandler(env.input);
    expect(env.showMessage).toHaveBeenCalledWith('Bad script', 'error');
    env.input.value = 'please /script Foo';
    await env.checkCommandHandler(env.input);
    expect(env.chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(env.addAttachment).not.toHaveBeenCalled();
});
it.each([
    'Scripts are enabled but inactive. In Options → Scripts, tick Enable scripts to grant the permission. In Chrome, also turn on Allow User Scripts in the extension details.',
    'Scripts are disabled. Turn on Enable scripts in Options → Scripts.'
])('shows the script state message unchanged: %s', async message => {
    const env = sidebar({ error: message });
    await env.checkCommandHandler(env.input);
    expect(env.showMessage).toHaveBeenCalledWith(message, 'error');
    expect(env.addAttachment).not.toHaveBeenCalled();
});
it('triggers autocomplete after whitespace and preserves case', () => {
    const env = sidebar();
    env.input.value = 'Check !Foo_';
    expect(env.laiGetActiveTrigger(env.input)).toEqual({ type: '!', filter: 'Foo_' });
});
