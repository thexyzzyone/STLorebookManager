import { extension_settings } from '../../../extensions.js';
import { characters, chat_metadata, getRequestHeaders, saveSettingsDebounced } from '../../../../script.js';
import { POPUP_RESULT, POPUP_TYPE, callGenericPopup } from '../../../popup.js';
import { deleteWorldInfo, METADATA_KEY, selected_world_info, world_info, world_names } from '../../../world-info.js';
import { getCharaFilename } from '../../../utils.js';

const extensionName = 'STLorebookManager';
const extensionFolderPath = `scripts/extensions/third-party/${extensionName}`;
const defaultSettings = {
    skipLorebooks: [],
};

const REGEX_LITERAL = /^\/(.*)\/([a-z]*)$/i;

function loadSettings() {
    extension_settings[extensionName] = extension_settings[extensionName] || {};
    for (const key of Object.keys(defaultSettings)) {
        if (extension_settings[extensionName][key] === undefined) {
            extension_settings[extensionName][key] = defaultSettings[key];
        }
    }
    $('#lorebookManager_skipLorebooks').val(extension_settings[extensionName].skipLorebooks.join('\n'));
}

/**
 * Lines wrapped in slashes (optionally with trailing flags), e.g. `/^Temp_/i`,
 * are treated as JS regexes; everything else is an exact lorebook name.
 * Returns the lines that look like a regex literal but fail to compile, so
 * the caller can reject the save instead of persisting a broken pattern.
 */
function findInvalidRegexLines(lines) {
    const invalid = [];
    for (const line of lines) {
        const match = line.match(REGEX_LITERAL);
        if (!match) continue;
        try {
            new RegExp(match[1], match[2]);
        } catch {
            invalid.push(line);
        }
    }
    return invalid;
}

function onSaveSkipLorebooksClick() {
    const lines = String($('#lorebookManager_skipLorebooks').val())
        .split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0);

    const invalid = findInvalidRegexLines(lines);
    if (invalid.length > 0) {
        toastr.error(`Invalid regex, not saved: ${invalid.join(', ')}`);
        return;
    }

    extension_settings[extensionName].skipLorebooks = lines;
    saveSettingsDebounced();
    toastr.success('Skip list saved.');
}

/** Adds a lorebook name to the skip list (if not already present) and syncs the settings textarea. */
function addToSkipList(name) {
    const skipLines = extension_settings[extensionName].skipLorebooks;
    if (!skipLines.includes(name)) {
        skipLines.push(name);
        saveSettingsDebounced();
    }
    $('#lorebookManager_skipLorebooks').val(skipLines.join('\n'));
}

/** True if `name` matches any skip-list line (exact match, or regex match for `/pattern/flags` lines). */
function isNameSkipped(name, skipLines) {
    for (const line of skipLines) {
        const match = line.match(REGEX_LITERAL);
        if (match) {
            try {
                if (new RegExp(match[1], match[2]).test(name)) return true;
            } catch {
                // Invalid regex lines are rejected at save time; ignore here rather than crash the scan.
            }
        } else if (line === name) {
            return true;
        }
    }
    return false;
}

const CHAT_SCAN_CONCURRENCY = 8;
// If more than this fraction of chat-binding lookups fail, abort the scan rather than
// risk treating their lorebooks as unattached (see getAttachedWorldNames).
const CHAT_SCAN_MAX_FAILURE_RATE = 0.1;

/** Runs `fn` over `items` with at most `limit` in flight at once, preserving order. */
async function mapWithConcurrency(items, limit, fn) {
    const results = new Array(items.length);
    let nextIndex = 0;
    async function worker() {
        while (nextIndex < items.length) {
            const current = nextIndex++;
            results[current] = await fn(items[current]);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
}

/** The chat-bound lorebook name(s), if any, for one character's saved chats. Throws on a request failure. */
async function fetchCharacterChatBindings(character) {
    const response = await fetch('/api/characters/chats', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ avatar_url: character.avatar, metadata: true }),
    });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} for character "${character.name}"`);
    }
    const data = await response.json();
    if (!data || data.error) return []; // no chats directory for this character — not a failure
    return Object.values(data)
        .map((chat) => chat?.chat_metadata?.[METADATA_KEY])
        .filter(Boolean);
}

/** The chat-bound lorebook name, if any, for one saved group chat. Throws on a request failure. */
async function fetchGroupChatBindings(groupChatId) {
    const response = await fetch('/api/chats/group/get', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ id: groupChatId }),
    });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} for group chat "${groupChatId}"`);
    }
    const messages = await response.json();
    const world = messages?.[0]?.chat_metadata?.[METADATA_KEY];
    return world ? [world] : [];
}

/**
 * Lorebooks bound to a specific chat rather than a character or the global list — via
 * SillyTavern's "Assign Lorebook to Chat". These live in each chat file's own metadata,
 * so every character's and group's saved chats have to be fetched from the server; there's
 * no in-memory list of them. Includes the currently open chat's live (possibly unsaved)
 * binding as well.
 *
 * Fails loudly rather than quietly under-reporting: if more than
 * {@link CHAT_SCAN_MAX_FAILURE_RATE} of the lookups error out, throws instead of returning
 * a Set that's silently missing bindings (which is exactly how the previous version of this
 * scan ended up treating in-use lorebooks as orphaned).
 * @returns {Promise<Set<string>>}
 */
async function getChatBoundWorldNames() {
    const bound = new Set();

    const liveBinding = chat_metadata?.[METADATA_KEY];
    if (liveBinding) bound.add(liveBinding);

    const groupsResponse = await fetch('/api/groups/all', { method: 'POST', headers: getRequestHeaders() });
    if (!groupsResponse.ok) {
        throw new Error(`Could not list groups (HTTP ${groupsResponse.status})`);
    }
    const groups = await groupsResponse.json();
    const groupChatIds = groups.flatMap((group) => Array.isArray(group.chats) ? group.chats : []);

    const sources = [
        ...characters.map((character) => () => fetchCharacterChatBindings(character)),
        ...groupChatIds.map((id) => () => fetchGroupChatBindings(id)),
    ];

    let failures = 0;
    const perSource = await mapWithConcurrency(sources, CHAT_SCAN_CONCURRENCY, async (load) => {
        try {
            return await load();
        } catch (error) {
            failures++;
            console.error('[Lorebook Manager] Failed to read a chat binding:', error);
            return [];
        }
    });
    perSource.flat().forEach((name) => bound.add(name));

    if (sources.length && failures / sources.length > CHAT_SCAN_MAX_FAILURE_RATE) {
        throw new Error(`Could not read chat bindings for ${failures} of ${sources.length} characters/group chats.`);
    }

    return bound;
}

/**
 * Every lorebook name referenced by a character (primary world or auxiliary books), present
 * in the global "Active World(s) for all chats" list, or bound to a specific chat (character
 * or group) via "Assign Lorebook to Chat".
 * @returns {Promise<Set<string>>}
 */
async function getAttachedWorldNames() {
    const attached = new Set(selected_world_info);
    characters.forEach((character, chid) => {
        const primary = character?.data?.extensions?.world;
        if (primary) attached.add(primary);

        const fileName = getCharaFilename(chid);
        const extraCharLore = world_info.charLore?.find((e) => e.name === fileName);
        if (extraCharLore?.extraBooks?.length) {
            extraCharLore.extraBooks.forEach((book) => attached.add(book));
        }
    });

    const chatBound = await getChatBoundWorldNames();
    chatBound.forEach((name) => attached.add(name));

    return attached;
}

/** Lorebooks that aren't attached to any character/global list/chat and don't match the skip list. */
async function scanUnattachedLorebooks() {
    const attached = await getAttachedWorldNames();
    const skipLines = extension_settings[extensionName].skipLorebooks;
    return world_names.filter((name) => !attached.has(name) && !isNameSkipped(name, skipLines));
}

/**
 * Builds the cleanup popup: a checklist (checked by default) of unattached
 * lorebook names, a Select All/None toolbar, and a per-row "ignore" button
 * that immediately adds that name to the skip list and removes the row —
 * separate from, and not gated by, the popup's own OK/Cancel.
 * @param {string[]} names
 * @returns {JQuery<HTMLElement>}
 */
function buildCleanupPopupContent(names) {
    const container = $('<div class="lorebookManager_popup"></div>');
    container.append($('<h3></h3>').text('Unattached Lorebooks'));
    container.append($('<small></small>').text(
        `${names.length} lorebook(s) aren't attached to any character, any saved chat (including group chats), or in the global Active World(s) list. `
        + 'Still, review the list before deleting — this is a scan, not a guarantee.',
    ));

    const toolbar = $('<div class="lorebookManager_toolbar flex-container alignItemsCenter"></div>');
    const selectAllButton = $('<div class="menu_button menu_button_icon"></div>').text('Select All');
    const selectNoneButton = $('<div class="menu_button menu_button_icon"></div>').text('Select None');
    toolbar.append(selectAllButton, selectNoneButton);
    container.append(toolbar);

    const list = $('<div class="lorebookManager_list"></div>');
    for (const name of names) {
        const row = $('<div class="lorebookManager_row"></div>').attr('data-name', name);
        const label = $('<label class="lorebookManager_rowLabel"></label>');
        label.append($('<input type="checkbox" checked />'));
        label.append($('<span class="lorebookManager_name"></span>').text(name));
        const ignoreButton = $('<div class="lorebookManager_ignoreBtn menu_button fa-solid fa-eye-slash" title="Add to skip list"></div>');
        row.append(label, ignoreButton);
        list.append(row);
    }
    container.append(list);

    selectAllButton.on('click', () => list.find('input[type="checkbox"]').prop('checked', true));
    selectNoneButton.on('click', () => list.find('input[type="checkbox"]').prop('checked', false));

    list.on('click', '.lorebookManager_ignoreBtn', function () {
        const row = $(this).closest('.lorebookManager_row');
        const name = row.attr('data-name');
        addToSkipList(name);
        row.remove();
        toastr.info(`Added "${name}" to the skip list.`, 'Lorebook Manager');
    });

    return container;
}

async function onCleanButtonClick() {
    toastr.info('Scanning characters, group chats, and saved chats for lorebook bindings…', 'Lorebook Manager');

    let unattached;
    try {
        unattached = await scanUnattachedLorebooks();
    } catch (error) {
        console.error('[Lorebook Manager] Scan aborted:', error);
        toastr.error('Could not verify all lorebook attachments, so nothing was checked or deleted. See console for details.', 'Lorebook Manager');
        return;
    }

    if (!unattached.length) {
        toastr.info('No unattached lorebooks found.', 'Lorebook Manager');
        return;
    }

    const content = buildCleanupPopupContent(unattached);
    const result = await callGenericPopup(content, POPUP_TYPE.TEXT, '', {
        wide: true,
        okButton: 'Delete Selected',
        cancelButton: 'Cancel',
    });

    if (result !== POPUP_RESULT.AFFIRMATIVE) {
        return;
    }

    const selectedNames = content.find('.lorebookManager_row')
        .filter((_, row) => $(row).find('input[type="checkbox"]').prop('checked'))
        .map((_, row) => $(row).attr('data-name'))
        .get();

    if (!selectedNames.length) {
        return;
    }

    let deletedCount = 0;
    for (const name of selectedNames) {
        const deleted = await deleteWorldInfo(name);
        if (deleted) deletedCount++;
    }

    toastr.success(`Deleted ${deletedCount} of ${selectedNames.length} selected lorebook(s).`, 'Lorebook Manager');
}

function addCleanButton() {
    const button = $('<div id="lorebookManager_cleanButton" class="menu_button fa-fw fa-solid fa-broom" title="Clean unattached lorebooks"></div>');
    button.on('click', onCleanButtonClick);
    $('#WorldInfo > .flex-container.alignitemscenter.gap10px').append(button);
}

/**
 * Re-syncs the textarea to the saved value whenever the top-level Extensions
 * panel (#rm_extensions_block) is reopened, so unsaved edits left behind by
 * dismissing the whole panel without clicking Save don't linger — while
 * edits survive just collapsing/expanding this extension's own inline
 * disclosure within that panel. The panel can open via a direct click on its
 * navbar icon OR via a `data-target` quick-link that calls the toggle
 * function directly (bypassing jQuery's click event), so a MutationObserver
 * on its class list is used instead of a click listener to catch both paths.
 */
function watchExtensionsPanelOpen() {
    const panel = document.getElementById('rm_extensions_block');
    if (!panel) return;
    const observer = new MutationObserver(() => {
        if (panel.classList.contains('openDrawer')) {
            loadSettings();
        }
    });
    observer.observe(panel, { attributes: true, attributeFilter: ['class'] });
}

jQuery(async () => {
    const settingsHtml = await $.get(`${extensionFolderPath}/settings.html`);
    $('#extensions_settings').append(settingsHtml);
    $('#lorebookManager_saveSkipLorebooks').on('click', onSaveSkipLorebooksClick);
    loadSettings();

    addCleanButton();
    watchExtensionsPanelOpen();
});
