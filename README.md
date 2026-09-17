# Lorebook Manager

A [SillyTavern](https://github.com/SillyTavern/SillyTavern) extension for finding and cleaning up World Info / lorebooks you're no longer using.

![Broom button on the Worlds/Lorebooks panel, and the Unattached Lorebooks cleanup modal](Images/ButtonandListing.jpg)

## Cleaning up unattached lorebooks

A broom button sits in the top-right corner of the **Worlds/Lorebooks** panel header. Clicking it scans every lorebook and lists the ones that aren't attached to anything:

- Not a character's primary or auxiliary World Info
- Not in the global "Active World(s) for all chats" list
- Not bound to any saved chat, character or group, via "Assign Lorebook to Chat"
- Not matching an entry in the [skip list](#settings)

Chat-bound lorebooks live in each chat file's own metadata, not in any in-memory list, so checking them means asking the server for every character's and group's saved chats. For a large character library this can take a few seconds — a toast lets you know the scan is running. If more than 10% of those lookups fail (e.g. the server hiccups mid-scan), the whole scan is aborted rather than risk silently treating unreachable chats' lorebooks as orphaned; nothing is shown or deleted in that case, and the console has the details. Even so, review the list before deleting — this is a scan, not a guarantee.

Each entry has a checkbox (checked by default), with **Select All** / **Select None** for bulk selection. Clicking **Delete Selected** removes the checked lorebooks using SillyTavern's own delete logic — nothing reimplemented.

Every row also has an ignore button (the crossed-out eye icon). Clicking it immediately adds that lorebook's name to the skip list and removes it from the current list — independent of, and without needing, the modal's own Delete/Cancel buttons.

## Settings

Settings live under **Extensions → Lorebook Manager** in the Extensions panel.

![Lorebook Manager settings panel, showing the skip list textarea](Images/Settings.jpg)

**Lorebooks to skip** — one name per line, excluded from the unattached-lorebook scan above. A line can be:
- An exact lorebook name (e.g. `My Lorebook`)
- A JS-style regex, wrapped in slashes with optional flags (e.g. `/^Temp_/i`)

Saving is explicit — click **Save**, edits aren't persisted automatically as you type. An invalid regex line blocks the save entirely and is called out so nothing broken gets stored. Dismissing the whole Extensions panel without saving discards unsaved edits; collapsing just this section and reopening it does not.

## Manual installation

1. Clone this repository:
   ```bash
   git clone <this-repo-url> STLorebookManager
   cd STLorebookManager
   ```
2. Copy it into your SillyTavern install using the included script, passing the path to your SillyTavern root (the folder that contains `public/`):
   ```bash
   ./install.sh /path/to/SillyTavern
   ```
   This copies `manifest.json`, `index.js`, `style.css`, and `settings.html` into:
   ```
   /path/to/SillyTavern/public/scripts/extensions/third-party/STLorebookManager/
   ```
   To update after pulling changes, just re-run the same command — it overwrites the installed copy.

   **Without the script:** create the destination folder yourself and copy the same four files into it:
   ```bash
   mkdir -p /path/to/SillyTavern/public/scripts/extensions/third-party/STLorebookManager
   cp manifest.json index.js style.css settings.html \
     /path/to/SillyTavern/public/scripts/extensions/third-party/STLorebookManager/
   ```

## Reloading SillyTavern

No server restart is required, either for the initial install or for picking up updates — SillyTavern discovers extensions live on every page load. Just reload the SillyTavern tab in your browser.

If you re-installed an update and don't see the change take effect, do a hard refresh (Cmd+Shift+R on Mac, Ctrl+Shift+R on Windows/Linux) to bypass the browser's cache of the extension's JS file.

## License

[MIT](LICENSE.md)
