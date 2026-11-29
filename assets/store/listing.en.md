# Chrome Web Store / Edge Add-ons listing (English)

## Name

PixStash

## Short description (max 132 characters)

A private, local stash for Pixiv users, works and single images, with folders, a library page, and optional Google Drive sync.

## Category

Tools

## Detailed description

PixStash keeps a private stash of Pixiv content in your browser. Nothing is written to your Pixiv account, and cloud sync is completely optional using only your own Google Drive.

Stash from Pixiv
- Press S on a thumbnail or artwork page to stash the work into Unsorted.
- Shift+S opens a folder picker, Shift+W stashes the whole work, Shift+A stashes the author.
- Stash buttons beside full-size images, on hovered thumbnails, and next to an author's follow button: click to stash or remove; press and hold (or press and drag) to open a radial menu with categories in the inner ring and their folders fanning out, then release on a folder to pick it; Shift+click opens the folder picker.
- Works with the PixivBatchDownloader preview: press S while it previews page 4 to stash page 4 only (ugoira too).
- Stashed thumbnails get a marker, including partial counts such as 3/10.
- Optionally use Pixiv's own heart on thumbnails: a click bookmarks on Pixiv as usual, holding it opens the PixStash menu.
- Every hotkey can be changed and each on-page button can be turned off in Settings.

Library page
- Folders grouped into categories; an item can be in many folders.
- Filters by type, tag, author, AI and R-18, text search, sorting.
- Multi-select, drag to folders, notes, 1–5 star ratings with a rating filter, hover preview, one-click R-18 blur.
- Works deleted from Pixiv stay in the library with their saved thumbnails and are marked as deleted.
- Optionally keep info and thumbnails of your Pixiv bookmarks, so bookmarked works that get deleted stay visible.
- Local thumbnail cache, so the library works offline.
- Ugoira playback in the detail panel and hover preview.

Import, export, and Google Drive (optional)
- Export the whole library, one category or one folder as JSON or zip, optionally protected with a password.
- Importing a library replaces it; importing a category or folder adds it (under No category for a folder).
- Import a backup straight from a public Google Drive link without signing in.
- Sign in with Google to sync your library across computers through your own Google Drive (manually or automatically).
- Publish a category or folder as a Drive link (optionally password-protected), and subscribe to others' published categories or folders without signing in.

Privacy
- All local data stays in your browser (IndexedDB and chrome.storage.local).
- PixStash only sends GET requests to Pixiv's own pages with your existing login, spaced out to avoid rate limits. It never posts, bookmarks or follows on Pixiv.
- Optional cloud features talk only to your own Google Drive (using the `drive.file` scope) or download public Drive links directly. There is no PixStash server, no PixStash account, and no analytics.
- Privacy policy: https://github.com/ddd000987/PixStash/blob/main/PRIVACY.md

## Single purpose

Save Pixiv users, works and images into a local, private library and browse, organize, or optionally sync and share it via Google Drive.

## Permission justifications

- storage: saves extension settings, sync status, and (when signed in) the Google account email/name in `chrome.storage.local`, and the session sign-in token in `chrome.storage.session`.
- unlimitedStorage: lets IndexedDB store the library and local thumbnail cache beyond the default storage quota.
- declarativeNetRequest: sets the `Referer: https://www.pixiv.net/` header on extension requests to `i.pximg.net` and Pixiv's `ajax` endpoints so thumbnails, ugoira frames, and work metadata can load.
- identity: signs in with Google (OAuth `drive.file` scope) for optional Google Drive sync and publishing.
- alarms: schedules automatic Google Drive library sync (after changes and every 15 minutes) and periodic subscription update checks (every 30 minutes).
- Host permission `*://www.pixiv.net/*`: runs the content script (hotkeys, stash buttons, markers) on Pixiv pages and fetches work and user metadata from Pixiv's `ajax` endpoints with GET requests.
- Host permission `*://i.pximg.net/*`: loads thumbnails, hover previews, and ugoira frames for the library page and local thumbnail cache.
- Optional host permission `https://drive.usercontent.google.com/*`: downloads publicly shared Google Drive files for import from a link and subscriptions.
- Optional host permission `https://www.googleapis.com/*`: reads and writes PixStash's own files in the user's Google Drive for sync and publishing.

## Data usage

PixStash handles Pixiv work and author metadata and thumbnails of items the user stashes (and, when the user turns it on, of the user's Pixiv bookmarks), the user's own notes and ratings, and—only when the user signs in with Google—the Google account email/name and OAuth access token.

- Data is never sold to third parties.
- Data is never used for purposes unrelated to PixStash's single purpose.
- Data is never used to determine creditworthiness or for lending purposes.
- Data is never transferred to third parties, except to Google Drive at the user's explicit request (for sync or publishing).
- Privacy policy: https://github.com/ddd000987/PixStash/blob/main/PRIVACY.md

## Assets

- Icon: `src/public/icon/128.png`
- Small promo tile (440×280): `promo-small.png`
- Screenshots (1280×800): take them by hand from a real library (library grid, folder picker on Pixiv, detail panel).
