# PixStash

English | [繁體中文](README.zh-TW.md)

**Save anything on Pixiv with one key, into your own private library.**

PixStash is a browser extension for Chrome and Edge. Works, single pages, ugoira and authors you find on Pixiv go into folders that you organise yourself. They stay in your browser and never touch your Pixiv account.

<!-- ![PixStash library](assets/screenshots/library.png) -->

Pixiv bookmarks are a single flat list tied to your account, and a bookmark always covers the whole work. PixStash lets you keep just the one page you like out of a 30-page work, put a work in as many folders as you want, and browse the whole collection even when you are offline.

## Highlights

### Stash without leaving the page

Hover a thumbnail and press `S`. You can also click the stash button on a thumbnail, beside a full-size image, or next to an author's follow button. Right-click any of these buttons for a menu where you pick folders, choose between the single page and the whole work, or remove what you already stashed. Thumbnails you have stashed get a small marker, and a partially stashed work shows a count such as `3/10`.

<!-- ![Folder picker on Pixiv](assets/screenshots/picker.png) -->

### Your own folders, your own way

Group folders into categories, and put a work in as many folders as you like. Press `Shift+S` to open a folder picker right next to what you are stashing. It has search and can create a folder on the spot. Anything you stash without picking a folder goes into **Unsorted** until you file it.

### A library that is pleasant to browse

Click the PixStash toolbar icon, or the library button on Pixiv, to open the library. You can filter by type, tag, author, AI or R-18, search by text, and sort. Hover a card for a large preview, drag items into folders, add notes, play ugoira, and blur R-18 with one click. Thumbnails are cached locally, so the library loads fast and works offline.

<!-- ![Detail panel](assets/screenshots/detail.png) -->

### Private by design

- Everything is stored in your browser and nothing else.
- PixStash never bookmarks, follows or posts anything on Pixiv. It only reads work and author information.
- There are no accounts, no cloud and no analytics.

### Back up and share

Export the whole library, or a single category or folder, as a JSON file or as a ZIP file that includes the thumbnails. You can restore it later or give a folder to a friend.

## Using with PixivBatchDownloader

PixStash works on its own, and it also fits in with [PixivBatchDownloader](https://github.com/xuejianxianzun/PixivBatchDownloader) (PBD). While PBD's hover preview shows page 4 of a work, pressing `S` stashes page 4 only, and a badge tells you when the previewed page is already stashed. PixStash's buttons line up with PBD's buttons and leave PBD's preview working.

## Install

1. Download the latest `pixstash-*-chrome.zip` from [Releases](../../releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

To build PixStash yourself instead, see [Development](#development).

## Quick start

1. Open any page on [pixiv.net](https://www.pixiv.net/).
2. Hover a thumbnail and press `S`. The work is now in **Unsorted**.
3. Click the PixStash toolbar icon to open your library and sort it into folders.

## Hotkeys

You can change every hotkey in **Settings**. Hotkeys are ignored while you type in an input field.

| Default key | Action |
|---|---|
| `S` | Stash the target into **Unsorted**: a single image when the target is an image, otherwise the work |
| `Shift+S` | Stash the target and open the folder picker |
| `Shift+W` | Stash the whole work of the target, even when the target is a single image |
| `Shift+A` | Stash the author of the target and open the folder picker |

Each on-page button can be turned off in **Settings**.

---

## Details

### Unsorted

**Unsorted** is the built-in folder used by direct stashing. It cannot be deleted and does not belong to any category, though it can be renamed. It holds exactly the items that are in no other folder: adding an item to any other folder removes it from Unsorted, and an item that leaves its last folder (removed, moved, or its folder deleted) goes back to Unsorted. In the folder picker Unsorted is exclusive.

### Library

The library page has a sidebar tree (categories → folders) plus Users, Works and Images views, a virtualized grid, and a detail panel with notes and metadata refresh. Multi-select works with `Ctrl`/`Cmd`-click, `Shift`-click, a marquee, or Select mode. Dragging to a folder adds the items, and holding `Alt` while dragging moves them.

### Import and export

- **Whole library** (**Settings → Backup**): Exports every table, including Unsorted. Importing a library file **replaces** the entire current library after a confirmation prompt.
- **Category or folder** (from a category or folder's `⋯` menu, or **Import category or folder** in the sidebar): Exports one category (with its folders) or one folder. Importing adds a new category or places the folder under **No category**; items already in the library are kept as-is and added to the imported folders. On a name clash, you can rename or cancel.
- Every export asks whether to save plain `.json` (metadata only) or `.zip` (metadata plus cached thumbnails).

### Privacy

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

## Development

PixStash is a Manifest V3 extension. Building it requires Node.js 20 or later.

```bash
npm install
npm run build
```

Then load `.output/chrome-mv3` with **Load unpacked** as described in [Install](#install).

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

## License

[MIT](LICENSE)
