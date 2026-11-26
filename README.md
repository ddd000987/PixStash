# PixStash

English | [繁體中文](README.zh-TW.md)

PixStash is a private, local stash for Pixiv users, works, and single images (including ugoira), organised into folders and categories, with a local follow list and a standalone library page. It is a Manifest V3 extension for Chrome and Edge only.

## Features

- **Stash from Pixiv pages**: Use hotkeys on hovered thumbnails, artwork pages, or user pages to stash works, single images, ugoira, or authors without leaving the page.
- **Folder picker**: Press `Shift+S` (or `Shift+A` for authors) to open a floating picker near the target with search, multi-folder checkboxes grouped by category, and inline folder creation.
- **Stashed markers**: Thumbnails of stashed works show a corner icon on Pixiv; works with only some pages stashed as images show a partial count such as `3/10`.
- **PixivBatchDownloader integration**: Works standalone, and integrates with the hover preview of [PixivBatchDownloader](https://github.com/xuejianxianzun/PixivBatchDownloader) (PBD). While PBD previews page 4 of a work, pressing `S` stashes page 4; a small badge indicates when the previewed page is already stashed.
- **Library page**: A standalone extension page with a sidebar tree (categories → folders), virtualized grid, filters (type, tags, author, AI, R-18, text search), sorting, multi-select (`Ctrl`/`Cmd`-click, `Shift`-click, marquee, or Select mode), drag-and-drop to folders (`Alt` to move), a detail panel with notes and metadata refresh, an R-18 blur toggle, local thumbnail caching, and ugoira playback.
- **Following**: A local follow list separate from Pixiv. New works are checked on demand when you open the Following view (no background polling), with per-author and global "Mark seen" actions and direct stashing from the feed.
- **Import and export**: Export and import either the whole library (which replaces the current library) or a single category or folder, as plain JSON or a ZIP archive including cached thumbnails.

## Privacy

- All library data and cached thumbnails stay in your browser's IndexedDB; settings are stored in `chrome.storage.local`.
- PixStash never writes to Pixiv: it does not add Pixiv bookmarks, does not follow or unfollow on Pixiv, and never sends `POST` requests to Pixiv.
- Metadata is fetched with `GET` requests to Pixiv's `ajax` endpoints using your own login cookies (required for R-18 works), rate-limited by a configurable request gap (default `1000` ms).
- No cloud sync, no telemetry, and no analytics.

### Permissions

- `storage`: Stores extension settings in `chrome.storage.local`.
- `unlimitedStorage`: Lets IndexedDB store the library and local thumbnail cache without the default storage quota cap.
- `declarativeNetRequest`: Adds the `Referer: https://www.pixiv.net/` header to extension requests to `i.pximg.net` and Pixiv's `ajax` endpoints so thumbnails, ugoira frames and metadata can load.
- `*://www.pixiv.net/*`: Runs the content script on Pixiv pages and fetches work and user metadata from Pixiv's `ajax` endpoints.
- `*://i.pximg.net/*`: Fetches thumbnails and ugoira frames for the library page and local thumbnail cache.

## Install

Requires Node.js 20 or later.

```bash
npm install
npm run build
```

Then load the unpacked extension in Chrome or Edge:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `.output/chrome-mv3`.

To package the extension into a ZIP archive in `.output/`, run:

```bash
npm run zip
```

## Usage

### Hotkeys

All hotkeys can be rebound in **Settings**. Hotkeys are ignored while focus is inside an input field or editable area.

| Default key | Action |
|---|---|
| `S` | Stash the target into **Unsorted** (image when the target is an image, otherwise work) |
| `Shift+S` | Stash the target and open the folder picker |
| `Shift+W` | Stash the whole work of the target (even when the target is a single image) |
| `Shift+A` | Stash the author of the target and open the folder picker |
| `Shift+F` | Toggle the author of the target in the local follow list |

### Unsorted

**Unsorted** is the built-in folder used by direct stashing. It cannot be deleted and does not belong to any category, though it can be renamed. It holds exactly the items that are in no other folder: adding an item to any other folder removes it from Unsorted, and an item that leaves its last folder (removed, moved, or its folder deleted) goes back to Unsorted. In the folder picker Unsorted is exclusive.

### Library

Click the PixStash toolbar icon to open the library page. From there you can browse categories and folders, filter and sort items, edit notes, manage the local thumbnail cache, and adjust settings.

### Following

The local follow list is independent from stashed users—the same author can be in both. Right after you follow an author, PixStash records their newest work as a baseline so only works posted after you follow count as new. Opening the **Following** view checks followed authors (results are kept for 10 minutes per page session) and lets you mark individual authors or all authors as seen.

### Import and export

- **Whole library** (**Settings → Backup**): Exports every table, including Unsorted and follows. Importing a library file **replaces** the entire current library after a confirmation prompt.
- **Category or folder** (from a category or folder's `⋯` menu, or **Import category or folder** in the sidebar): Exports one category (with its folders) or one folder. Importing adds a new category or places the folder under **No category**; items already in the library are kept as-is and added to the imported folders. On a name clash, you can rename or cancel.
- Every export asks whether to save plain `.json` (metadata only) or `.zip` (metadata plus cached thumbnails).

## Development

| Command | Description |
|---|---|
| `npm run dev` | Start WXT in development mode |
| `npm run build` | Build the extension into `.output/chrome-mv3` |
| `npm run zip` | Package the built extension into a `.zip` file in `.output/` |
| `npm run check` | Run `svelte-check` and TypeScript type checking |
| `npm test` | Run unit tests with Vitest |
| `npm run assets` | Render the extension icons from `assets/icon.svg` and the store promo tile with headless Chrome |

**Stack**: [WXT](https://wxt.dev), Svelte 5, Dexie (IndexedDB), `fflate` (ZIP), Vitest.

For the full product specification and architecture details, see [docs/SPEC.md](docs/SPEC.md).
