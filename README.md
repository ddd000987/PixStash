# PixStash

English | [繁體中文](README.zh-TW.md)

**Save anything on Pixiv with one key, into your own private library.**

PixStash is a browser extension for Chrome and Edge. Works, single pages, ugoira and authors you find on Pixiv go into folders that you organise yourself. They stay in your browser and never touch your Pixiv account.

![PixStash library](assets/screenshots/library.png)

Pixiv bookmarks are a single flat list tied to your account, and a bookmark always covers the whole work. PixStash lets you keep just the one page you like out of a 30-page work, put a work in as many folders as you want, and browse the whole collection even when you are offline.

## Highlights

### Stash without leaving the page

- Hover a thumbnail and press `S`.
- Or click the stash button on a thumbnail, beside a full-size image, or next to an author's follow button.
- Press and hold a stash button to open a radial menu: pick a category, then a folder, and optionally a 1–5 star rating, all in one motion.
- Stashed thumbnails get a marker, and a partially stashed work shows a count such as `3/10`.

![Radial menu on Pixiv](assets/screenshots/radial.png)

### Your own folders, your own way

Group folders into categories, and put a work in as many folders as you like. Press `Shift+S` to open a folder picker right next to what you are stashing. It has search and can create a folder on the spot. Anything you stash without picking a folder goes into **Unsorted** until you file it.

### A library that is pleasant to browse

Click the PixStash toolbar icon, or the library button on Pixiv, to open the library. Rate users, works and images from 1 to 5 stars; filter by rating, type, tag, author, AI or R-18; search and sort. Hover a card for a large preview, hover an author name for an author card with their newest works, drag items into folders, add notes, play ugoira, and blur R-18 with one click. Thumbnails are cached locally, so the library loads fast and works offline.

![Detail panel and author card](assets/screenshots/detail.png)

### Back up, sync and share

Export the whole library, a category or a folder as JSON, or as ZIP with thumbnails. Sign in with Google to sync your library between computers through your own Google Drive. Publish a category or folder as a link that anyone with PixStash can subscribe to.

![Google Drive sync](assets/screenshots/drive.png)

### Private by design

- Everything is stored in your browser. Cloud features are optional and use only your own Google Drive.
- PixStash never bookmarks, follows or posts anything on Pixiv. It only reads work and author information.
- There is no PixStash account, no PixStash server and no analytics.

### English and Traditional Chinese

The interface follows your browser language, and you can switch it in **Settings → General → Language**.

## Using with PixivBatchDownloader

PixStash works on its own, and it also fits in with [PixivBatchDownloader](https://github.com/xuejianxianzun/PixivBatchDownloader) (PBD). While PBD's hover preview shows page 4 of a work, pressing `S` stashes page 4 only, and a badge tells you when the previewed page is already stashed. PixStash's buttons line up with PBD's buttons and leave PBD's preview working.

## Install

Install PixStash from the [Chrome Web Store](https://chromewebstore.google.com/detail/pixstash/nddnkldjgdfoelimbkeibhiediakbigp). Updates are installed automatically.

Edge users can install it from the same page.

### Manual install from GitHub

1. Download the latest `pixstash-*-chrome.zip` from [Releases](../../releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

Keep the folder where it is: the browser loads PixStash from it every time it starts.

**Updating.** Download and unzip the new release, replace the files in the old folder with the new ones, and click the reload button on PixStash's card in `chrome://extensions`. Your library is kept, because every GitHub release has the same extension id. Do not click **Remove** on PixStash: removing the extension deletes its library. Export a backup first if you are unsure.

### Switching from the GitHub version to the store version

The store version has a different extension id, so it starts with an empty library and does not see the library of the GitHub version. To move your library over:

1. In the GitHub version, export the whole library (**Settings → Backup & cloud → Backup files**). Turn on the Pixiv bookmark archive option if you use it.
2. Install the store version and import that file in the same place.
3. Once everything is there, remove the GitHub version.

If you sync with Google Drive, you can instead sign in to the store version and pull your library from Drive. The Pixiv bookmark archive is not synced, so use an export file if you want to keep it.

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

---

## Details

### Stash buttons and the radial menu

- In the radial menu, categories sit in the inner ring and their folders fan out from them. Let go on a folder to stash into it, or keep going to the outer ring of stars to rate it as well.
- The mouse wheel switches between the single page and the whole work. The menu can also remove what you already stashed and open the full folder picker.
- To keep Pixiv's own heart on thumbnails, choose **Settings → Pixiv pages → Thumbnail button → Pixiv heart**: a click bookmarks on Pixiv as usual, and holding it opens the radial menu.
- By default, choosing a folder in the radial menu copies the item into it. Set **Settings → Pixiv pages → Choosing a folder in the radial menu** to **Move** to also take it out of the library folder you are viewing, or out of its other folders on Pixiv.
- Each on-page button can be turned off in **Settings**.

### Unsorted

**Unsorted** holds every item that is in no other folder. Adding an item to another folder takes it out of Unsorted, and an item that leaves its last folder goes back. Unsorted cannot be renamed or deleted.

### Library

The library page has a collapsible sidebar (categories → folders, Users, Works and Images views, and subscriptions) and a toolbar for filters, sorting and display. Cards sit in a justified or square grid with an adjustable size. The detail panel, with notes and metadata refresh, floats as a drawer that you can pin. Choose a light or dark theme, or match the system, in **Settings → General → Appearance**. Multi-select works with `Ctrl`/`Cmd`-click, `Shift`-click, a marquee, or Select mode. Dragging to a folder adds the items, and holding `Alt` while dragging moves them.

Click a user card, or the author name on a work card, to browse that author's Pixiv works right in the library. Works you already stashed show your own copy, and you can add any of them to your folders. Double-click opens the user on Pixiv.

Turn on **Settings → General → Library → Show quick-action button on cards** for a small button in the top-right corner of each card. Hold it (or press and drag) to open the same radial menu as on Pixiv: add to folders, rate, or remove, with Undo. Click it for the folder picker. On a selected card it can act on the whole selection.

### Works deleted from Pixiv

When a stashed work is deleted from Pixiv, the library keeps its title, author, tags and cached thumbnail, and marks it **Deleted**. PixStash notices this only during things you already do (**Refresh metadata**, or a Pixiv bookmark scan), never with extra requests. Network errors and not being logged in never count as deleted. Find these works with the **Deleted** filter; **Clear cache** keeps their thumbnails.

### Import and export

- **Whole library** (**Settings → Backup & cloud → Backup files**): importing a library file **replaces** the current library, after a confirmation. Whole-library export can optionally include your Pixiv bookmark archive (merged on import rather than replaced).
- **Category or folder** (its `⋯` menu, or **Import category or folder** in the sidebar): importing adds it alongside your library. A folder goes under **No category**.
- **Format**: `.json` (metadata only) or `.zip` (with cached thumbnails). Turn on **Protect with a password** to encrypt the file as `.pixstash`. A forgotten password cannot be recovered.
- **From a link** (**Settings → Backup & cloud → Import from link**): paste a Google Drive link of a backup shared as "Anyone with the link". No sign-in is needed.

### Google Drive

Sign-in, sync and publishing are in **Settings → Backup & cloud**. PixStash asks only for the `drive.file` permission, so it can see only the files it created in your Drive.

- **Sync**
  - Your library is kept as `PixStash/library.json` in your Drive. **Sync now** merges the changes from all your computers.
  - When both sides changed the same field, this computer's value wins. A record deleted on one side and edited on the other is kept.
  - The first sync on a computer that already has a library asks whether to merge, use the cloud library or use this computer's.
  - Every computer that syncs needs the latest PixStash.
  - **Sync automatically** syncs a minute after each change, every 15 minutes, and when the browser starts.
- **Publish**
  - **Publish to cloud** in a category or folder's `⋯` menu shares it as "Anyone with the link". Anyone with the link can see it, including R-18 works.
  - Notes and ratings are left out unless you tick **Include notes** or **Include ratings**.
  - **Update cloud copy** keeps the same link, and publications also update after every sync. **Stop publishing** deletes the file.
  - **Protect with a password** encrypts the publication. The password cannot be changed later without publishing again under a new link.
- **Subscribe**
  - Paste a published link with **+** in the sidebar's **Subscriptions** section. No sign-in is needed.
  - Subscriptions are read-only and kept apart from your own library. Drag items into your folders, or use **Copy as my own** to import the whole category or folder.
  - PixStash checks for updates when the library opens and every 30 minutes. If the owner stops publishing, you keep the last copy.
- Your list of publications and subscriptions syncs with your library, but each computer downloads the subscribed content itself.

### Pixiv bookmark archive

When a work in your Pixiv bookmarks is deleted, Pixiv shows only an empty card. Turn on **Settings → Pixiv bookmarks → Keep Pixiv bookmark info** to save the title, author, tags and a small thumbnail of every public and private bookmark on this computer. Scans run only when you press the button and only read from Pixiv.

- **Full scan** reads all your bookmarks and finds works that were deleted or are no longer bookmarked.
- **Quick scan** stops at the bookmarks already saved, which is handy for adding new ones. Run a full scan now and then.
- Scans wait at least 1 second between requests. If Pixiv starts limiting requests, the scan pauses and retries, and stops with a message if the limit lasts.
- A scan that did not finish (cancelled, rate limited, or the browser was closed) can be picked up later: Settings shows **Continue** and **Start over**. It never restarts on its own.
- Deleted works keep their saved info and are marked **Deleted**. Works deleted before your first scan cannot be recovered.
- On your Pixiv bookmark page, the empty cards of deleted works show the saved thumbnail, title and author.
- The library's **Pixiv bookmarks** entry lists the archive with filters. Drag works into your folders to stash them.
- The archive is not synced to Google Drive; it can optionally be included in a whole-library export and merged on import.

### Privacy and permissions

See the [privacy policy](PRIVACY.md) for what PixStash stores, what it sends, and why it needs each permission.

## Development

PixStash is a Manifest V3 extension. Building it requires Node.js 20 or later.

```bash
npm install
npm run build
```

Then load `.output/chrome-mv3` with **Load unpacked** as described in [Manual install from GitHub](#manual-install-from-github).

Sign-in, sync and publishing need a Google OAuth client id. Put it in `.env.local` as `WXT_GOOGLE_CLIENT_ID` (see `.env.example` and [docs/google-cloud-setup.md](docs/google-cloud-setup.md)). Without it these features are hidden. Import from a link and subscriptions still work.

| Command | Description |
|---|---|
| `npm run dev` | Start WXT in development mode |
| `npm run build` | Build into `.output/chrome-mv3` |
| `npm run zip` | Build the GitHub release zip (fixed extension id) |
| `npm run zip:store` | Build the Chrome Web Store / Edge Add-ons zip (no manifest `key`) |
| `npm run check` | Run `svelte-check` and TypeScript type checking |
| `npm test` | Run unit tests with Vitest |
| `npm run assets` | Render the icons, store icon and store promo tile |

**Stack**: [WXT](https://wxt.dev), Svelte 5, Dexie (IndexedDB), `fflate` (ZIP), Vitest.

For the full product specification and architecture details, see [docs/SPEC.md](docs/SPEC.md).

## License

[MIT](LICENSE)
