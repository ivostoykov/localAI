const externalToolsRemovalSeen = 'externalToolsRemovalNoticeSeen';
const externalToolsRemovalPending = 'externalToolsRemovalNoticePending';

function readExternalToolsDeprecation() {
    return chrome.storage.local.get([externalToolsRemovalSeen, externalToolsRemovalPending, storageToolsKey]);
}

function hasStoredFunctions(functions) {
    return Array.isArray(functions) && functions.length > 0;
}
