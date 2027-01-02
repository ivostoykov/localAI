import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const laiMainCode = fs.readFileSync(path.join(__dirname, '../src/lai-main.js'), 'utf-8');

const sidebarUiCode = fs.readFileSync(path.join(__dirname, '../src/jslib/sidebar-ui.js'), 'utf-8');
const isSystemCommandName = new Function(sidebarUiCode + '\nreturn isSystemCommandName;')();

const extractFunction = (source, name) => {
    const match = source.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}\\n`));
    if (!match) { throw new Error(`Function ${name} not found`); }
    return match[0];
};

const sessionCommandCode = [
    extractFunction(laiMainCode, 'adjustHeight'),
    extractFunction(laiMainCode, 'parseSessionSystemCommand'),
    extractFunction(laiMainCode, 'abortStreamingForSessionCommand'),
    extractFunction(laiMainCode, 'runSessionSystemCommand'),
    extractFunction(laiMainCode, 'runSessionTranscriptCommand')
].join('\n');

function loadSessionCommands({
    streamRequestId = null,
    recycleActiveSession = vi.fn(async () => true),
    createNewSessionClicked = vi.fn(async () => undefined),
    laiAbortRequest = vi.fn(async () => undefined),
    showMessage = vi.fn(),
    shadowRoot = {},
    sessionId = 'session-7',
    getActiveSessionId = vi.fn(async () => sessionId),
    getSession = vi.fn(async () => ({ messages: [] })),
    copyWithFeedback = vi.fn(),
    sendMessage = vi.fn(async () => ({}))
} = {}) {
    const transcriptCode = fs.readFileSync(path.join(__dirname, '../src/jslib/session-transcript.js'), 'utf-8');
    const api = new Function(
        'getActiveSessionId', 'getSession', 'copyWithFeedback', 'renderModelTranscriptText',
        'laiActiveSessionId', 'laiAbortRequest', 'recycleActiveSession', 'createNewSessionClicked',
        'getShadowRoot', 'showMessage', 'laiHideSuggestions', 'manifest', 'getLineNumber', 'chrome',
        `let activeStreamRequestId = ${JSON.stringify(streamRequestId)};
${sessionCommandCode}
${transcriptCode}
return {
    parseSessionSystemCommand,
    runSessionSystemCommand,
    getActiveStreamRequestId: () => activeStreamRequestId,
    setActiveStreamRequestId: value => activeStreamRequestId = value
};`
    )(
        getActiveSessionId, getSession, copyWithFeedback, vi.fn(),
        sessionId, laiAbortRequest, recycleActiveSession, createNewSessionClicked,
        () => shadowRoot, showMessage, vi.fn(), { name: 'Local AI helper' }, () => 'test:1',
        { runtime: { sendMessage } }
    );
    return { api, recycleActiveSession, createNewSessionClicked, laiAbortRequest, showMessage, shadowRoot, getSession, copyWithFeedback, sendMessage };
}

describe('/new and /delete parsing (#142)', () => {
    const { api } = loadSessionCommands();

    it.each([
        ['/delete', 'delete', false],
        ['/del', 'delete', false],
        ['/del x', 'delete', true],
        ['/skills', 'skills', false],
        ['/skill', 'skills', false],
        ['/SKILLS', 'skills', false],
        ['  /skill  ', 'skills', false],
        ['/skills foo', 'skills', true],
        ['/new', 'new', false],
        ['/copy', 'copy', false],
        ['/copy_md', 'copy_md', false],
        ['/export', 'export', false],
        ['/export_md', 'export_md', false],
        ['/exp', 'export', false],
        [' /EXP_MD ', 'export_md', false],
        ['/options', 'options', false],
        ['/option', 'options', false],
        ['/opt', 'options', false],
        ['  /OPTIONS ', 'options', false],
        ['/options foo', 'options', true],
        ['/opt x', 'options', true],
        ['  /DELETE \n', 'delete', false],
        ['/New', 'new', false],
        ['/delete now', 'delete', true],
        ['/new idea', 'new', true],
        ['/delete\tall', 'delete', true]
    ])('parses %j', (value, command, hasArguments) => {
        const typedName = value.trim().slice(1).split(/\s/)[0];
        expect(api.parseSessionSystemCommand(value)).toEqual({ command, typedName, hasArguments });
    });

    it.each(['/news', '/delete-x', '/deleted', '/new_x', '/optionsx', '/optionx', '/optx', '/ delete', 'delete', '/'])(
        'does not treat %j as a session command',
        value => {
            expect(api.parseSessionSystemCommand(value)).toBeNull();
        }
    );

    it.each(['options', 'option', 'opt', 'OPTIONS', 'unpin', 'UNPIN'])('treats %s as a system command name', name => {
        expect(isSystemCommandName(name)).toBe(true);
    });
});

describe('session command handling (#142)', () => {
    const loadHandler = (runSessionSystemCommand = vi.fn(async () => undefined), {
        userCommands = [],
        shadowRoot = {},
        toggleDebug = vi.fn(async () => undefined),
        dumpLastRawResponse = vi.fn(() => ''),
        chrome = { storage: { sync: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) } } }
    } = {}) => {
        const code = [
            extractFunction(laiMainCode, 'parseSessionSystemCommand'),
            extractFunction(laiMainCode, 'adjustHeight'),
            extractFunction(laiMainCode, 'checkCommandHandler')
        ].join('\n');
        const showMessage = vi.fn();
        const showMessages = vi.fn();
        const showUsage = vi.fn();
        const laiHideSuggestions = vi.fn();
        const onCloseSidebarClick = vi.fn(async () => undefined);
        const getRegExpMatches = (regex, input) => [...String(input?.value ?? '').matchAll(regex)];
        return {
            showUsage,
            showMessages,
            showMessage,
            onCloseSidebarClick,
            toggleDebug,
            dumpLastRawResponse,
            chrome,
            handler: new Function(
                'runSessionSystemCommand', 'showMessage', 'laiHideSuggestions',
                'manifest', 'getLineNumber', 'getShadowRoot', 'aiUserCommands', 'getRegExpMatches',
                'isSystemCommandName', 'onCloseSidebarClick', 'toggleDebug', 'dumpLastRawResponse',
                'chrome', 'storageOptionKey', 'showMessages', 'showUsage',
                `${code}
return checkCommandHandler;`
            )(
                runSessionSystemCommand,
                showMessage,
                laiHideSuggestions,
                { name: 'Local AI helper' },
                () => 'test:1',
                () => shadowRoot,
                userCommands,
                getRegExpMatches,
                isSystemCommandName,
                onCloseSidebarClick,
                toggleDebug,
                dumpLastRawResponse,
                chrome,
                'laiOptions', showMessages, showUsage
            )
        };
    };

    it.each([
        ['/showMessages', 50, false], [' /SHOWmessages 5 ', 5, false],
        ['/lastMessage', 1, false], ['/error', 50, true], ['/LastError', 50, true]
    ])('recalls messages for %s', async (value, limit, errorsOnly) => {
        const { handler, showMessages } = loadHandler();
        const input = { value };
        expect(await handler(input)).toBe(true);
        expect(input.value).toBe('');
        expect(showMessages).toHaveBeenCalledExactlyOnceWith(limit, errorsOnly);
    });

    it.each(['/error please', 'explain /lastError', '/lastMessage again', '/showMessages abc',
        '/showMessages 0', '/showMessages -1', '/showMessages 1.5', 'text /showMessages 5'
    ])('leaves %s unchanged for the model', async value => {
        const { handler, showMessages } = loadHandler();
        const input = { value };
        expect(await handler(input)).toBe(false);
        expect(input.value).toBe(value);
        expect(showMessages).not.toHaveBeenCalled();
    });

    it.each([' /USAGE ', '/usage please', 'explain /usage'])('handles %s only on its own', async value => {
        const { handler, showUsage } = loadHandler();
        const input = { value };
        const exact = value.trim().toLowerCase() === '/usage';
        expect(await handler(input)).toBe(exact);
        expect(input.value).toBe(exact ? '' : value);
        expect(showUsage).toHaveBeenCalledTimes(exact ? 1 : 0);
    });

    it.each(['/close', ' /CLOSE '])('handles %s through the ribbon close path', async value => {
        const shadowRoot = {};
        const { handler, onCloseSidebarClick } = loadHandler(vi.fn(), { shadowRoot });
        const userInput = { value };

        expect(await handler(userInput)).toBe(true);
        expect(userInput.value).toBe('');
        expect(onCloseSidebarClick).toHaveBeenCalledExactlyOnceWith(null, shadowRoot);
    });

    it.each(['/close foo', 'text /close', '/closeit'])('leaves %s for the model', async value => {
        const { handler, onCloseSidebarClick } = loadHandler();
        const userInput = { value };

        expect(await handler(userInput)).toBe(false);
        expect(userInput.value).toBe(value);
        expect(onCloseSidebarClick).not.toHaveBeenCalled();
    });

    it('shadows a custom command named close', async () => {
        const { handler, onCloseSidebarClick } = loadHandler(vi.fn(), {
            userCommands: [{ commandName: 'close', commandBody: 'EXPANDED' }]
        });
        const userInput = { value: 'text /close' };

        expect(isSystemCommandName('close')).toBe(true);
        expect(await handler(userInput)).toBe(false);
        expect(userInput.value).toBe('text /close');
        expect(await handler({ value: '/close' })).toBe(true);
        expect(onCloseSidebarClick).toHaveBeenCalledOnce();
    });

    it('reports a missing panel without sending the close command', async () => {
        const { handler, onCloseSidebarClick, showMessage } = loadHandler(vi.fn(), { shadowRoot: null });
        const userInput = { value: '/close' };
        const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
        try {
            expect(await handler(userInput)).toBe(true);
            expect(userInput.value).toBe('/close');
            expect(onCloseSidebarClick).not.toHaveBeenCalled();
            expect(showMessage).toHaveBeenCalledWith('The panel controls are not available.', 'error');
            expect(debug).toHaveBeenCalledWith(expect.stringContaining('/close: extension DOM not found'));
        } finally {
            debug.mockRestore();
        }
    });

    it.each(['/DELETE', '/del'])('dispatches %s as delete', async command => {
        const runSessionSystemCommand = vi.fn(async () => undefined);
        const { handler } = loadHandler(runSessionSystemCommand);
        const userInput = { value: command };

        expect(await handler(userInput)).toBe(true);

        expect(runSessionSystemCommand).toHaveBeenCalledWith('delete', userInput);
    });

    it.each(['/new', '/clear'])('runs an exact %s with surrounding whitespace', async command => {
        const runSessionSystemCommand = vi.fn(async () => undefined);
        const { handler } = loadHandler(runSessionSystemCommand);
        const userInput = { value: `  ${command}  ` };

        expect(await handler(userInput)).toBe(true);

        expect(runSessionSystemCommand).toHaveBeenCalledWith('new', userInput);
    });

    it.each(['/options', '/option', '/opt', '  /OPT  '])('dispatches %s as options', async value => {
        const runSessionSystemCommand = vi.fn(async () => undefined);
        const { handler } = loadHandler(runSessionSystemCommand);
        const userInput = { value };

        expect(await handler(userInput)).toBe(true);

        expect(runSessionSystemCommand).toHaveBeenCalledWith('options', userInput);
    });

    it.each([
        ['/delete now', 'delete'],
        ['/del x', 'del'],
        ['/clear foo', 'clear'],
        ['/skill x', 'skill'],
        ['/SKILL x', 'SKILL'],
        ['/skills foo', 'skills'],
        ['/copy text', 'copy'],
        ['/copy_md text', 'copy_md'],
        ['/export text', 'export'],
        ['/export_md text', 'export_md'],
        ['/exp text', 'exp'],
        ['/EXP_MD\ntext', 'EXP_MD'],
        ['/options foo', 'options'],
        ['/opt x', 'opt']
    ])('leaves %s unsent and quotes the typed command in the message', async (value, typedName) => {
        const runSessionSystemCommand = vi.fn(async () => undefined);
        const { handler, showMessage } = loadHandler(runSessionSystemCommand);
        const userInput = { value };

        expect(await handler(userInput)).toBe(true);

        expect(runSessionSystemCommand).not.toHaveBeenCalled();
        expect(userInput.value).toBe(value);
        expect(showMessage).toHaveBeenCalledWith(
            `/${typedName} takes no arguments. Send /${typedName} on its own.`,
            'info'
        );
    });

    it.each(['new', 'skills', 'skill', 'del', 'copy', 'copy_md', 'export', 'export_md', 'exp', 'exp_md'])('leaves mid-text /%s untouched even when a custom command has that name', async name => {
        const value = `please /${name} later`;
        const userInput = { value };
        const runSessionSystemCommand = vi.fn();
        const { handler } = loadHandler(runSessionSystemCommand, {
            userCommands: [{ commandName: name, commandBody: 'EXPANDED' }]
        });

        expect(await handler(userInput)).toBe(false);
        expect(userInput.value).toBe(value);
        expect(runSessionSystemCommand).not.toHaveBeenCalled();
    });

    it('still expands an ordinary custom command', async () => {
        const userInput = { value: 'please /summary' };
        const { handler } = loadHandler(vi.fn(), {
            userCommands: [{ commandName: 'summary', commandBody: 'Summarise the page' }]
        });

        expect(await handler(userInput)).toBe(true);
        expect(userInput.value).toContain('Summarise the page');
        expect(userInput.value).not.toContain('/summary');
    });

    it('leaves /news to the ordinary command path', async () => {
        const runSessionSystemCommand = vi.fn(async () => undefined);
        const { handler, showMessage } = loadHandler(runSessionSystemCommand);

        expect(await handler({ value: '/news' })).toBe(false);

        expect(runSessionSystemCommand).not.toHaveBeenCalled();
        expect(showMessage).not.toHaveBeenCalled();
    });

    it.each([
        ['/debug', true],
        ['/DEBUG', true],
        ['/nodebug', false],
        ['/NodeBug', false]
    ])('switches the Debug option with %s', async (value, expected) => {
        const { handler, toggleDebug, showMessage } = loadHandler();

        expect(await handler({ value })).toBe(true);

        expect(toggleDebug).toHaveBeenCalledWith(expected);
        expect(showMessage).toHaveBeenCalledWith(expected ? 'Debug is on.' : 'Debug is off.', 'info');
    });

    it.each([
        ['/pin', true, false, 'Sidebar pinned.'],
        ['/pin', false, false, 'Sidebar pinned.'],
        ['/unpin', true, true, 'Sidebar unpinned.'],
        ['/unpin', false, true, 'Sidebar unpinned.']
    ])('%s stores closeOnClickOut=%s from starting value %s', async (command, starting, expected, message) => {
        const stored = { closeOnClickOut: starting, aiModel: 'keep-me', debug: true };
        const sync = {
            get: vi.fn(async () => ({ laiOptions: { ...stored } })),
            set: vi.fn(async value => { Object.assign(stored, value.laiOptions); })
        };
        const { handler, showMessage } = loadHandler(vi.fn(), {
            chrome: { storage: { sync }, runtime: { sendMessage: vi.fn() } }
        });
        const userInput = { value: command };

        expect(await handler(userInput)).toBe(true);

        expect(sync.set).toHaveBeenCalledExactlyOnceWith({
            laiOptions: { closeOnClickOut: expected, aiModel: 'keep-me', debug: true }
        });
        expect(stored).toEqual({ closeOnClickOut: expected, aiModel: 'keep-me', debug: true });
        expect(showMessage).toHaveBeenCalledExactlyOnceWith(message, 'success');
        expect(userInput.value).toBe('');
    });

    it('removes /pin from anywhere in the prompt and stops processing', async () => {
        const sync = { get: vi.fn(async () => ({ laiOptions: { closeOnClickOut: true } })), set: vi.fn(async () => {}) };
        const { handler, showMessage } = loadHandler(vi.fn(), {
            chrome: { storage: { sync }, runtime: { sendMessage: vi.fn() } }
        });
        const userInput = { value: 'please /pin now' };

        expect(await handler(userInput)).toBe(true);

        expect(userInput.value).toBe('please now');
        expect(showMessage).toHaveBeenCalledWith('Sidebar pinned.', 'success');
    });

    it('reports a storage failure for /pin without a success message', async () => {
        const sync = {
            get: vi.fn(async () => ({ laiOptions: { closeOnClickOut: true } })),
            set: vi.fn(async () => { throw new Error('quota exceeded'); })
        };
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { handler, showMessage } = loadHandler(vi.fn(), {
                chrome: { storage: { sync }, runtime: { sendMessage: vi.fn() } }
            });

            expect(await handler({ value: '/pin' })).toBe(true);

            expect(sync.set).toHaveBeenCalledOnce();
            expect(showMessage).toHaveBeenCalledExactlyOnceWith('Failed to save the pin setting.', 'error');
            expect(showMessage).not.toHaveBeenCalledWith('Sidebar pinned.', 'success');
        } finally {
            error.mockRestore();
        }
    });

    it('closes the panel from the close button without changing the pin option', async () => {
        const laiSwapSidebarWithButton = vi.fn(async () => undefined);
        const chrome = { storage: { sync: { get: vi.fn(), set: vi.fn() } } };
        const onCloseSidebarClick = new Function('laiSwapSidebarWithButton', 'chrome',
            `${extractFunction(laiMainCode, 'onCloseSidebarClick')}; return onCloseSidebarClick;`
        )(laiSwapSidebarWithButton, chrome);

        await onCloseSidebarClick({}, {});

        expect(laiSwapSidebarWithButton).toHaveBeenCalledExactlyOnceWith(true);
        expect(chrome.storage.sync.get).not.toHaveBeenCalled();
        expect(chrome.storage.sync.set).not.toHaveBeenCalled();
    });

    it('writes the last raw response to the console with /dump', async () => {
        const dumpLastRawResponse = vi.fn(() => '{"message":{"content":"Answer"}}');
        const { handler, showMessage } = loadHandler(undefined, { dumpLastRawResponse });

        expect(await handler({ value: '/dump' })).toBe(true);

        expect(dumpLastRawResponse).toHaveBeenCalledOnce();
        expect(showMessage).toHaveBeenCalledWith('Raw response written to the console.', 'info');
    });

    it('reports a missing raw response with /dump', async () => {
        const dumpLastRawResponse = vi.fn(() => '');
        const { handler, showMessage } = loadHandler(undefined, { dumpLastRawResponse });
        const userInput = { value: '/dump' };

        expect(await handler(userInput)).toBe(true);

        expect(showMessage).toHaveBeenCalledWith('No raw response available. Turn on /debug and send the prompt again.', 'info');
        expect(userInput.value).toBe('');
    });
});

describe('session command execution (#142)', () => {
    it('aborts a streaming reply and waits for it to settle before deleting', async () => {
        let setStreamRequestId;
        const observed = [];
        const laiAbortRequest = vi.fn(async () => {
            setTimeout(() => setStreamRequestId(null), 5);
        });
        const built = loadSessionCommands({
            streamRequestId: 'request-1',
            laiAbortRequest,
            recycleActiveSession: vi.fn(async () => {
                observed.push(built.api.getActiveStreamRequestId());
                return true;
            })
        });
        setStreamRequestId = built.api.setActiveStreamRequestId;

        await built.api.runSessionSystemCommand('delete', { value: '/delete' });

        expect(laiAbortRequest).toHaveBeenCalledOnce();
        expect(observed).toEqual([null]);
        expect(built.recycleActiveSession).toHaveBeenCalledOnce();
    });

    it('aborts a streaming reply before starting a new session', async () => {
        let setStreamRequestId;
        const observed = [];
        const built = loadSessionCommands({
            streamRequestId: 'request-2',
            laiAbortRequest: vi.fn(async () => {
                setTimeout(() => setStreamRequestId(null), 5);
            }),
            createNewSessionClicked: vi.fn(async () => {
                observed.push(built.api.getActiveStreamRequestId());
            })
        });
        setStreamRequestId = built.api.setActiveStreamRequestId;

        await built.api.runSessionSystemCommand('new', { value: '/new' });

        expect(observed).toEqual([null]);
    });

    it('does not abort when no reply is streaming', async () => {
        const built = loadSessionCommands();

        await built.api.runSessionSystemCommand('new', { value: '/new' });

        expect(built.laiAbortRequest).not.toHaveBeenCalled();
        expect(built.createNewSessionClicked).toHaveBeenCalledWith(null, built.shadowRoot);
    });

    it('opens the Options page without touching the session or an active reply', async () => {
        const built = loadSessionCommands({ streamRequestId: 'live-request' });
        const input = { value: '/opt' };

        await built.api.runSessionSystemCommand('options', input);

        expect(input.value).toBe('');
        expect(built.sendMessage).toHaveBeenCalledExactlyOnceWith({ action: 'openOptionsPage' });
        expect(built.laiAbortRequest).not.toHaveBeenCalled();
        expect(built.createNewSessionClicked).not.toHaveBeenCalled();
        expect(built.recycleActiveSession).not.toHaveBeenCalled();
    });

    it('warns and shows a message when the Options page cannot be opened', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => { });
        try {
            const built = loadSessionCommands({
                sendMessage: vi.fn(async () => { throw new Error('no receiver'); })
            });
            const input = { value: '/options' };

            await built.api.runSessionSystemCommand('options', input);

            expect(input.value).toBe('');
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('Could not open the Options page: no receiver'),
                expect.any(Error)
            );
            expect(built.showMessage).toHaveBeenCalledWith('Could not open the Options page.', 'warning');
        } finally {
            warn.mockRestore();
        }
    });

    it('logs the deleted session id only when /delete succeeded', async () => {
        const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
        try {
            const built = loadSessionCommands();
            await built.api.runSessionSystemCommand('delete', { value: '/delete' });
            expect(debug.mock.calls.some(call => String(call[0]).includes('session-7'))).toBe(true);

            debug.mockClear();
            const failing = loadSessionCommands({ recycleActiveSession: vi.fn(async () => false) });
            await failing.api.runSessionSystemCommand('delete', { value: '/delete' });
            expect(debug.mock.calls.some(call => String(call[0]).includes('session-7'))).toBe(false);
        } finally {
            debug.mockRestore();
        }
    });

    it('leaves the prompt area alone when the extension DOM is missing', async () => {
        const built = loadSessionCommands({ shadowRoot: null });
        const userInput = { value: '/delete' };

        await built.api.runSessionSystemCommand('delete', userInput);

        expect(userInput.value).toBe('/delete');
        expect(built.recycleActiveSession).not.toHaveBeenCalled();
        expect(built.showMessage).toHaveBeenCalledWith('The session controls are not available.', 'error');
    });
});

describe('recycleActiveSession deletion guard (#142)', () => {
    const loadRecycle = ({ storedSession = { id: 'session-1' }, deleteActiveSession = vi.fn(async () => true) } = {}) => {
        const deps = {
            reportTabBinding: vi.fn(async () => undefined),
            showMessage: vi.fn(),
            clearChatHistoryUI: vi.fn(),
            createNewSessionClicked: vi.fn(async () => undefined),
            getStoredSession: vi.fn(async () => storedSession)
        };
        const recycle = new Function(
            'deleteActiveSession', 'reportTabBinding', 'showMessage', 'clearChatHistoryUI', 'createNewSessionClicked',
            'getStoredSession', 'getShadowRoot', 'manifest', 'getLineNumber',
            `${extractFunction(laiMainCode, 'recycleActiveSession')}
return recycleActiveSession;`
        )(deleteActiveSession, deps.reportTabBinding, deps.showMessage, deps.clearChatHistoryUI,
            deps.createNewSessionClicked, deps.getStoredSession, () => ({}),
            { name: 'Local AI helper' }, () => 'test:1');
        return { recycle, ...deps, deleteActiveSession };
    };

    it('shows the guard and changes nothing when there is no stored session', async () => {
        const built = loadRecycle({ storedSession: null });

        expect(await built.recycle({}, {})).toBe(false);

        expect(built.deleteActiveSession).not.toHaveBeenCalled();
        expect(built.showMessage).toHaveBeenCalledWith('No session to delete.');
        expect(built.reportTabBinding).not.toHaveBeenCalled();
        expect(built.clearChatHistoryUI).not.toHaveBeenCalled();
        expect(built.createNewSessionClicked).not.toHaveBeenCalled();
    });

    it('surfaces a failed deletion and leaves the panel alone', async () => {
        const built = loadRecycle({ deleteActiveSession: vi.fn(async () => false) });

        expect(await built.recycle({}, {})).toBe(false);

        expect(built.showMessage).toHaveBeenCalledWith('Failed to delete the session.', 'error');
        expect(built.clearChatHistoryUI).not.toHaveBeenCalled();
        expect(built.createNewSessionClicked).not.toHaveBeenCalled();
    });

    it('reports success and returns true when the session was deleted', async () => {
        const built = loadRecycle();

        expect(await built.recycle({}, {})).toBe(true);
        expect(built.clearChatHistoryUI).toHaveBeenCalledOnce();
        expect(built.createNewSessionClicked).toHaveBeenCalledOnce();
    });
});

describe('session transcript commands (#179)', () => {
    it.each(['copy', 'copy_md', 'export', 'export_md'])('reports an empty session for /%s without side effects', async command => {
        const built = loadSessionCommands({ streamRequestId: 'live-request' });
        const createObjectURL = vi.spyOn(URL, 'createObjectURL');
        const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
        try {
            await built.api.runSessionSystemCommand(command, { value: `/${command}` });

            expect(built.getSession).toHaveBeenCalledExactlyOnceWith('session-7', false, false);
            expect(built.showMessage).toHaveBeenCalledExactlyOnceWith('The active session has no turns to share.', 'info');
            expect(debug).toHaveBeenCalledWith(expect.stringContaining(`/${command}`));
            expect(built.copyWithFeedback).not.toHaveBeenCalled();
            expect(createObjectURL).not.toHaveBeenCalled();
            expect(built.laiAbortRequest).not.toHaveBeenCalled();
            expect(built.createNewSessionClicked).not.toHaveBeenCalled();
        } finally {
            debug.mockRestore();
            createObjectURL.mockRestore();
        }
    });

    it.each([
        ['copy', 'User:\nPrompt', 'text'],
        ['copy_md', '**User:**\nPrompt', 'markdown']
    ])('passes /%s through the shared clipboard feedback path', async (command, transcript, format) => {
        const built = loadSessionCommands({
            getSession: vi.fn(async () => ({ messages: [{ role: 'user', content: 'Prompt' }] }))
        });
        const input = { value: `/${command}` };

        await built.api.runSessionSystemCommand(command, input);

        expect(input.value).toBe('');
        expect(built.copyWithFeedback).toHaveBeenCalledExactlyOnceWith(transcript, { detail: 0 }, input, format);
    });
});
