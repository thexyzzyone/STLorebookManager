import { extension_settings } from '../../../extensions.js';
import { characters, saveSettingsDebounced } from '../../../../script.js';
import { POPUP_RESULT, POPUP_TYPE, callGenericPopup } from '../../../popup.js';
import { deleteWorldInfo, selected_world_info, world_info, world_names } from '../../../world-info.js';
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

/**
 * Every lorebook name referenced by a character (primary world or auxiliary
 * books) or present in the global "Active World(s) for all chats" list.
 * Does NOT include per-chat lorebook bindings ("Assign Lorebook to Chat") —
 * those live in individual chat files and aren't scanned.
 * @returns {Set<string>}
 */
function getAttachedWorldNames() {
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
    return attached;
}

/** Lorebooks that aren't attached to any character/global list and don't match the skip list. */
function scanUnattachedLorebooks() {
    const attached = getAttachedWorldNames();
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
        `${names.length} lorebook(s) aren't attached to any character and aren't in the global Active World(s) list. `
        + 'Chat-bound lorebooks (via "Assign Lorebook to Chat") aren\'t checked — review before deleting if you rely on those.',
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
    const unattached = scanUnattachedLorebooks();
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
