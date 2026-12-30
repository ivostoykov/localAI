var debugEnabled = false;
var manifest = chrome.runtime.getManifest();
var LAI_MAX_Z_INDEX = 2147483647;

var storageOptionKey = 'laiOptions';
var storageUserCommandsKey = 'aiUserCommands';
var activeSessionKey = 'activeSession';
var activeSessionIdKey = 'activeSessionId'; // legacy global pointer; only removed, never read (#29)
var missingSessionMessage = 'No chat session was identified for this request. Please reload the page and try again.';
var sessionSaveFailedMessage = 'Failed to save the chat session, so the request was stopped. Please try again.';
var allSessionsStorageKey = 'aiSessions';
var archivedSessionsStorageKey = 'archivedSessions';
var storageSkillsKey = 'aiSkills';
var activePageStorageKey = 'activePage';
var MAX_SESSION_PAGES = 5; // Maximum pages to keep per session
var ARCHIVE_RETENTION_DAYS = 2; // Keep archived sessions for 2 days
var mainHelpPageUrl = 'https://github.com/ivostoykov/localAI/blob/main/documentation.md';
var modifiersHelpUrl = 'https://github.com/ivostoykov/localAI/blob/main/documentation.md#modifiers';
var DEFAULT_SEARCH_ENGINE = 'duckduckgo';
var DEFAULT_SEARCH_RESULT_COUNT = 3;

function migrateModelOptions(options) {
    const { tempInput, tempRange, modelOptions, ...rest } = options || {};
    return { ...rest, modelOptions: modelOptions ?? (Number.isFinite(tempInput) ? { temperature: tempInput } : {}) };
}

function readModelFields(fields, saved = {}) {
    const values = { ...saved };
    for (const field of fields) {
        if (field.value === '') {
            delete values[field.name];
        } else {
            values[field.name] = field.name === 'stop' ? [field.value] : field.valueAsNumber;
        }
    }
    return values;
}

function fillModelFields(fields, values) {
    for (const field of fields) {
        if (field.dataset.edited) { continue; }
        const value = values[field.name];
        field.value = (Array.isArray(value) ? value[0] : value) ?? '';
    }
}

function temperatureLabel(value) {
    return value === '' ? 'Automatic' : value < 0.5 ? 'Stricter' : value > 0.5 ? 'More Creative' : 'Neutral';
}
