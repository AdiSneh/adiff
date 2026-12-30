# GitHub Chrome Extension

Collapse, search, and mark as viewed the files in a GitHub pull request.

## Install

Requires Chrome 140 or later.

1. Click **Code**, then **Download ZIP**, and unzip it somewhere permanent. Chrome runs the extension from that folder, so don't move or delete it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder, the one that contains `manifest.json`.
4. Refresh any GitHub tabs that are already open.

## Keyboard shortcut

Press `Ctrl+Shift+F` (`Control+Shift+F` on Mac, not Command) to open the popup with the search field focused. If text is selected on the page, the popup searches the diff for it. To change the shortcut, click **Change** at the bottom of the popup, or open `chrome://extensions/shortcuts`.

If the popup says "Not set", another extension probably uses the same shortcut, so choose a different one.

## Update

1. Download the ZIP again and replace the contents of the same folder. If you cloned the repository, run `git pull` instead.
2. Click the reload button on the extension's card in `chrome://extensions`.
3. Refresh your GitHub tabs.
