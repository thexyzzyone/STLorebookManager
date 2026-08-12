# Lorebook Manager

A [SillyTavern](https://github.com/SillyTavern/SillyTavern) extension for browsing, organizing, and editing World Info / lorebook entries.

## Status

Early development. Bootstrapped from the `new-sillytavern-plugin` skill — not yet functional.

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
