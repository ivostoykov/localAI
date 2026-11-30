// TODO(#143): Remove this storage state when external tools are removed.
const externalToolsDeprecationFlag = 'hideExternalToolsDeprecationNotice';
const externalToolsDeprecationPending = 'externalToolsDeprecationPending';

// TODO(#143): Remove the reminder storage helpers with external tools.
function readExternalToolsDeprecation(...additionalKeys) {
    return chrome.storage.local.get([externalToolsDeprecationFlag, externalToolsDeprecationPending, ...additionalKeys]);
}

async function suppressDeprecationDialog(reason) {
    await chrome.storage.local.set({ [externalToolsDeprecationFlag]: true });
    console.debug('External tools deprecation reminder suppressed:', reason);
}
