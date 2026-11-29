# PixStash

English | [繁體中文](README.zh-TW.md)

**Save anything on Pixiv with one key, into your own private library.**

PixStash is a browser extension for Chrome and Edge. Works, single pages, ugoira and authors you find on Pixiv go into folders that you organise yourself. They stay in your browser and never touch your Pixiv account.

![PixStash library](assets/screenshots/library.png)

Pixiv bookmarks are a single flat list tied to your account, and a bookmark always covers the whole work. PixStash lets you keep just the one page you like out of a 30-page work, put a work in as many folders as you want, and browse the whole collection even when you are offline.

## Highlights

### Stash without leaving the page

Hover a thumbnail and press `S`. You can also click the stash button on a thumbnail, beside a full-size image, or next to an author's follow button. Press and hold one of these buttons (or press and drag) to open a radial menu: categories sit in the inner ring, and moving onto one fans out its folders, so you pick a folder by letting go on it. Keep going past the folder to the outer ring of stars to rate it at the same time (1 to 5 stars); letting go on the folder itself saves it without a rating. The menu also switches between the single page and the whole work (with the mouse wheel), removes what you already stashed, and opens the full folder picker. If you would rather keep Pixiv's own heart on thumbnails, choose **Settings → Thumbnail button → Pixiv heart**: a click on the heart bookmarks the work on Pixiv as usual, and holding it opens the radial menu (the hold time is a separate setting). Thumbnails you have stashed get a small marker, and a partially stashed work shows a count such as `3/10`.

![Radial menu on Pixiv](assets/screenshots/radial.png)

### Your own folders, your own way

Group folders into categories, and put a work in as many folders as you like. Press `Shift+S` to open a folder picker right next to what you are stashing. It has search and can create a folder on the spot. Anything you stash without picking a folder goes into **Unsorted** until you file it.

### A library that is pleasant to browse

Click the PixStash toolbar icon, or the library button on Pixiv, to open the library. You can rate any user, work or image from 1 to 5 stars (in the detail panel, or many at once from the selection toolbar), and filter by rating, type, tag, author, AI or R-18, search by text, and sort. Hover a card for a large preview, drag items into folders, add notes, play ugoira, and blur R-18 with one click. Thumbnails are cached locally, so the library loads fast and works offline.

![Filters and detail panel](assets/screenshots/detail.png)

### Private by design

- Everything is stored in your browser. Cloud features are optional and use only your own Google Drive.
- PixStash never bookmarks, follows or posts anything on Pixiv. It only reads work and author information.
- There is no PixStash account, no PixStash server and no analytics.

### Back up and share

Export the whole library, or a single category or folder, as a JSON file or as a ZIP file that includes the thumbnails. You can restore it later or give a folder to a friend.

### Sync and share through Google Drive

Sign in with Google to keep your library in your own Google Drive and sync it between computers, with one click or automatically. Publish a category or folder as a link, and anyone with PixStash can subscribe to it and see your later updates. You can also import a backup straight from a public Google Drive link without signing in.

![Google Drive sync](assets/screenshots/drive.png)

### English and Traditional Chinese

The interface is available in English and Traditional Chinese (繁體中文). By default it follows your browser language: Traditional Chinese for `zh-TW`, `zh-HK`, `zh-MO` and `zh-Hant`, and English for everything else. You can switch it any time in **Settings → Language**.

## Using with PixivBatchDownloader

PixStash works on its own, and it also fits in with [PixivBatchDownloader](https://github.com/xuejianxianzun/PixivBatchDownloader) (PBD). While PBD's hover preview shows page 4 of a work, pressing `S` stashes page 4 only, and a badge tells you when the previewed page is already stashed. PixStash's buttons line up with PBD's buttons and leave PBD's preview working.

## Install

1. Download the latest `pixstash-*-chrome.zip` from [Releases](../../releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

Keep the folder where it is: the browser loads PixStash from it every time it starts.

**Updating.** Download and unzip the new release, replace the files in the old folder with the new ones, and click the reload button on PixStash's card in `chrome://extensions`. Your library is kept, because every release has the same extension id. Do not click **Remove** on PixStash: removing the extension deletes its library. Export a backup first if you are unsure.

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

**Unsorted** is the built-in folder used by direct stashing. It cannot be deleted or renamed (its name follows the interface language) and does not belong to any category. It holds exactly the items that are in no other folder: adding an item to any other folder removes it from Unsorted, and an item that leaves its last folder (removed, moved, or its folder deleted) goes back to Unsorted. In the folder picker Unsorted is exclusive.

### Library

The library page has a sidebar tree (categories → folders) plus Users, Works and Images views, a virtualized grid, and a detail panel with notes and metadata refresh. Multi-select works with `Ctrl`/`Cmd`-click, `Shift`-click, a marquee, or Select mode. Dragging to a folder adds the items, and holding `Alt` while dragging moves them.

Click a user card, or the author name on a work card, to browse that author's works from Pixiv right in the library, like their Pixiv user page: All, Illustrations and Manga tabs, 48 works per page. Works you already stashed show your own copy, and you can add any of them (or the author) to your folders. Double-click still opens the user on Pixiv.

### Works deleted from Pixiv

When a stashed work is deleted from Pixiv, the library keeps its title, author, tags and cached thumbnail. PixStash sends no extra requests to Pixiv to find such works; it notices them during things you already do:

- **Refresh metadata**: when Pixiv answers that the work does not exist, the item is marked **Deleted** and its saved info is kept. Network errors, not being logged in and other failures never count as deleted.
- With **Keep Pixiv bookmark info** on, a Pixiv bookmark scan also marks deleted works that are in your library.
- Find them with the **Deleted** filter. **Clear cache** keeps their thumbnails, because those can never be downloaded again.

### Import and export

- **Whole library** (**Settings → Backup**): Exports every table, including Unsorted. Importing a library file **replaces** the entire current library after a confirmation prompt.
- **Category or folder** (from a category or folder's `⋯` menu, or **Import category or folder** in the sidebar): Exports one category (with its folders) or one folder. Importing adds a new category or places the folder under **No category**; items already in the library are kept as-is and added to the imported folders. On a name clash, you can rename or cancel.
- Every export asks whether to save plain `.json` (metadata only) or `.zip` (metadata plus cached thumbnails).
- **Password**: Turn on **Protect with a password** when exporting to encrypt the file (saved as `.pixstash`). Without the password nothing inside can be read, and importing it asks for the password. A forgotten password cannot be recovered.
- **From a link** (**Settings → Backup → Import from link**, or the sidebar import menu): Paste a Google Drive link of a PixStash backup that is shared as "Anyone with the link". It is imported exactly like a picked file. No sign-in is needed.

### Google Drive

Sign-in, sync and publishing are in **Settings → Google Drive sync**. PixStash asks only for the `drive.file` permission, so it can see only the files it created in your Drive.

- **Sync**: Your library is kept as `PixStash/library.json` in your Drive. **Sync now** (in Settings, or the button next to Settings in the library toolbar) merges the changes made on this computer and on your other computers. When both sides changed the same field, this computer's value wins. A record deleted on one side and edited on the other is kept. The first sync on a computer that already has a library asks whether to merge both, use the cloud library or use this computer's library. Since ratings were added, PixStash writes a newer file format, so every computer that syncs needs the latest PixStash; an older version stops syncing instead of losing the ratings. With **Sync automatically** on, PixStash syncs a minute after each change, every 15 minutes, and when the browser starts.
- **Publish**: **Publish to cloud** in a category or folder's `⋯` menu writes it to `PixStash/Published` and shares it as "Anyone with the link". Anyone with the link can see the content, including R-18 works. Notes and ratings are left out unless you tick **Include notes** or **Include ratings**. **Update cloud copy** keeps the same link, and changed publications are also updated after every sync. **Stop publishing** deletes the file. You can also turn on **Protect with a password** when publishing: the file is encrypted, and only people with the password can subscribe. The password cannot be changed later; to change it, stop publishing and publish again, which gives a new link.
- **Subscribe**: Paste a published link with **+** (**Subscribe to link**) in the sidebar's **Subscriptions** section. No sign-in is needed. A password-protected link asks for the password once; later updates need no password. Subscriptions are read-only and kept apart from your own library. Drag items into your own folders to keep them, or use **Copy as my own** to import the whole category or folder. PixStash checks for updates when the library opens and every 30 minutes. If the owner stops publishing, you keep the last copy. Unsubscribing never touches your own library.
- Your list of publications and subscriptions syncs with your library, but each computer downloads the subscribed content itself.

### Pixiv bookmark archive

When a work in your Pixiv bookmarks is deleted, Pixiv shows only an empty card. Turn on **Settings → Pixiv bookmarks → Keep Pixiv bookmark info** and press **Full scan** to save the title, author, tags and a small thumbnail of every public and private bookmark on this computer. Scans run only when you press the button and only read from Pixiv.

- **Full scan** reads all your bookmarks: it saves new ones, updates saved info, and finds works that were deleted or are no longer bookmarked.
- **Quick scan** reads from your newest bookmarks and stops at ones already saved, which is handy for adding new bookmarks. It does not find works that are no longer bookmarked, and finds deleted works only on the pages it reads, so run a full scan now and then.

- After a work is deleted, the next scan keeps its saved info and marks it **Deleted**. Works that were already deleted before your first scan cannot be recovered.
- On your Pixiv bookmark page, the empty cards of deleted works show the saved thumbnail, title and author.
- The library's **Pixiv bookmarks** entry lists the archive, with filters for deleted, no longer bookmarked, public and private. Drag works into your own folders to stash them, together with the saved thumbnail.
- The archive is kept apart from your own library: it is not part of export, import or Google Drive sync.

### Privacy

- All library data and cached thumbnails stay in your browser's IndexedDB; settings are stored in `chrome.storage.local`.
- PixStash never writes to Pixiv: it does not add Pixiv bookmarks, does not follow or unfollow on Pixiv, and never sends `POST` requests to Pixiv.
- Metadata is fetched with `GET` requests to Pixiv's `ajax` endpoints using your own login cookies (required for R-18 works), rate-limited by a configurable request gap (default `1000` ms).
- Cloud features talk only to Google: your library and publications go to your own Google Drive, and subscriptions are downloaded straight from Google Drive. The sign-in token is kept only until the browser closes.
- No telemetry and no analytics.

### Permissions

- `storage`: Stores extension settings in `chrome.storage.local`.
- `unlimitedStorage`: Lets IndexedDB store the library and local thumbnail cache without the default storage quota cap.
- `declarativeNetRequest`: Adds the `Referer: https://www.pixiv.net/` header to extension requests to `i.pximg.net` and Pixiv's `ajax` endpoints so thumbnails, ugoira frames and metadata can load.
- `*://www.pixiv.net/*`: Runs the content script on Pixiv pages and fetches work and user metadata from Pixiv's `ajax` endpoints.
- `*://i.pximg.net/*`: Fetches thumbnails and ugoira frames for the library page and local thumbnail cache.
- `identity`: Signs in with Google for sync and publishing.
- `alarms`: Runs auto sync and subscription update checks.
- `https://drive.usercontent.google.com/*` (optional, asked the first time): Downloads public files for import from a link and subscriptions.
- `https://www.googleapis.com/*` (optional, asked at sign-in): Reads and writes PixStash's own files in your Google Drive.

## Development

PixStash is a Manifest V3 extension. Building it requires Node.js 20 or later.

```bash
npm install
npm run build
```

Then load `.output/chrome-mv3` with **Load unpacked** as described in [Install](#install).

Sign-in, sync and publishing need a Google OAuth client id. Put it in `.env.local` as `WXT_GOOGLE_CLIENT_ID` (see `.env.example` and [docs/google-cloud-setup.md](docs/google-cloud-setup.md)). Without it these features are hidden. Import from a link and subscriptions still work.

| Command | Description |
|---|---|
| `npm run dev` | Start WXT in development mode |
| `npm run build` | Build the extension into `.output/chrome-mv3` |
| `npm run zip` | Package the built extension into a `.zip` file in `.output/` (the zip published on GitHub, with the fixed extension id) |
| `npm run zip:store` | Same, without the manifest `key`, for uploading to the Chrome Web Store or Edge Add-ons |
| `npm run check` | Run `svelte-check` and TypeScript type checking |
| `npm test` | Run unit tests with Vitest |
| `npm run assets` | Render the extension icons from `assets/icon.svg` and the store promo tile with headless Chrome |

**Stack**: [WXT](https://wxt.dev), Svelte 5, Dexie (IndexedDB), `fflate` (ZIP), Vitest.

For the full product specification and architecture details, see [docs/SPEC.md](docs/SPEC.md).

## License

[MIT](LICENSE)
