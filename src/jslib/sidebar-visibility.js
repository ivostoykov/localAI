/**
 * Sidebar visibility wiring (#104).
 *
 * The gate is created after the open transition so the transition itself does not
 * read as "hidden". Sensitive actions stay blocked until IntersectionObserver v2
 * reports the sidebar fully visible; engines without v2 allow them.
 */

function waitForOpenTransition(target, {
    timeoutMs = 700,
    setTimeoutImpl = globalThis.setTimeout,
    clearTimeoutImpl = globalThis.clearTimeout
} = {}) {
    if (!target?.addEventListener) { return Promise.resolve(); }

    return new Promise(resolve => {
        let settled = false;
        const finish = () => {
            if (settled) { return; }
            settled = true;
            clearTimeoutImpl(timer);
            target.removeEventListener?.('transitionend', onTransitionEnd);
            resolve();
        };
        const onTransitionEnd = event => {
            if (!event || event.target === target) { finish(); }
        };
        const timer = setTimeoutImpl(finish, timeoutMs);
        target.addEventListener('transitionend', onTransitionEnd);
    });
}

function createSidebarVisibilityController({
    getRoot,
    showMessage = () => { },
    createGate = createVisibilityGate,
    IntersectionObserverImpl = globalThis.IntersectionObserver,
    waitForTransition = waitForOpenTransition,
    requestReport = async () => null,
    now = () => Date.now(),
    throttleMs = 2000,
    warn = (...args) => console.warn(...args)
} = {}) {
    let gate = null;
    let enabling = null;
    let generation = 0;
    let lastBlockAt = null;
    let lastBlockResult = null;

    function blockedMessage(result) {
        if (result?.raised) {
            return 'Something on the page covers the sidebar. It has been brought to the front; try again. Details are in the console.';
        }
        return 'Something on the page covers the sidebar. Details are in the console.';
    }

    function reportBlock(action) {
        const at = now();
        if (lastBlockAt !== null && at - lastBlockAt < throttleMs) {
            showMessage(blockedMessage(lastBlockResult), 'warning');
            return;
        }
        lastBlockAt = at;

        const prefix = `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] -`;
        const entry = gate?.getLastEntry?.() ?? null;
        warn(`${prefix} Sidebar action blocked: ${action}`, {
            action,
            lastEntry: entry,
            visibilityState: globalThis.document?.visibilityState,
            hasFocus: typeof globalThis.document?.hasFocus === 'function' ? globalThis.document.hasFocus() : false
        });

        Promise.resolve()
            .then(() => requestReport({ action }))
            .then(result => {
                lastBlockResult = result;
                if (result?.report) { warn(`${prefix} Possible covering elements:`, result.report); }
                showMessage(blockedMessage(result), 'warning');
            })
            .catch(error => {
                warn(`${prefix} Could not collect the covering-element report.`, error);
                showMessage(blockedMessage(null), 'warning');
            });
    }

    async function enable() {
        if (gate) { return gate; }
        if (enabling) { return enabling; }
        const root = getRoot?.();
        if (!root) { return null; }

        const current = ++generation;
        enabling = (async () => {
            await waitForTransition(root);
            if (current !== generation) { return null; }
            if (!gate) {
                gate = createGate({ target: root, IntersectionObserverImpl });
            }
            enabling = null;
            return gate;
        })();
        return enabling;
    }

    function disable() {
        generation += 1;
        gate?.disconnect?.();
        gate = null;
        enabling = null;
    }

    function guard(action, label = 'action') {
        if (!gate) {
            action();
            return true;
        }
        return guardAction(gate, action, () => {
            reportBlock(label);
        });
    }

    return {
        enable,
        disable,
        guard,
        isVisible: () => gate?.isVisible?.() ?? true
    };
}
