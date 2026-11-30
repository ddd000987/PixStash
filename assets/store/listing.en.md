# Chrome Web Store / Edge Add-ons listing (English)

## Name

PixStash

## Short description (max 132 characters)

A private, local stash for Pixiv users, works and single images, with folders, a library page, and optional Google Drive sync.

## Category

Tools

## Detailed description

Pixiv bookmarks are one flat list, tied to your account, and always cover the whole work. PixStash gives you a private library of your own instead: keep just the one page you love from a 30-page work, put a work in as many folders as you like, and browse your whole collection even when you are offline.

WHY PIXSTASH
- Save exactly what you want: a whole work, a single page, an ugoira, or an author.
- Organise it your way: folders grouped into categories, and an item can live in many folders.
- Stays private: everything is stored in your browser. PixStash never bookmarks, follows or posts anything on your Pixiv account.
- Never lose a work again: when an artist deletes a work, your library keeps its title, author, tags and thumbnail.
- No account, no server, no analytics. Cloud features are optional and use only your own Google Drive.

STASH WITHOUT LEAVING THE PAGE
- Hover a thumbnail and press S. That's it.
- Shift+S opens a folder picker with search, right where you are. Shift+W stashes the whole work, Shift+A stashes the author.
- Press and hold a stash button to open a radial menu: pick a category, a folder and a 1–5 star rating in one motion.
- Stashed thumbnails get a marker, and partially stashed works show a count such as 3/10, so you always know what you already have.
- Works with PixivBatchDownloader: press S while its preview shows page 4 to stash page 4 only.
- Every hotkey can be changed, and every on-page button can be turned off.

A LIBRARY THAT IS PLEASANT TO BROWSE
- Filter by rating, type, tag, author, AI or R-18; search and sort.
- Large hover previews, ugoira playback, notes, and one-click R-18 blur.
- Multi-select and drag items into folders.
- Browse an author's Pixiv works right inside the library and add any of them to your folders.
- Thumbnails are cached locally, so the library loads fast and works offline.

KEEP YOUR PIXIV BOOKMARKS SAFE (OPTIONAL)
When a bookmarked work is deleted, Pixiv shows only an empty card. PixStash can save the title, author, tags and a small thumbnail of your public and private bookmarks, and fills those empty cards back in on your Pixiv bookmark page.

BACK UP, SYNC AND SHARE (OPTIONAL)
- Export the whole library, a category or a folder as JSON or ZIP, optionally protected with a password.
- Sign in with Google to sync your library between computers through your own Google Drive, manually or automatically.
- Publish a category or folder as a link, and subscribe to collections others have published without signing in.

PRIVACY
- All data stays in your browser (IndexedDB and chrome.storage.local).
- PixStash only reads work and author information from Pixiv with your existing login, and spaces out its requests.
- Google Drive access uses the drive.file permission, so PixStash can see only the files it created.
- Privacy policy: https://github.com/ddd000987/PixStash/blob/main/PRIVACY.md

Available in English and Traditional Chinese. The interface follows your browser language and can be switched in Settings.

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

- Icon (128×128, 96×96 artwork with 16px padding): `assets/store/icon-128.png`
- Small promo tile (440×280): `promo-small.png`
- Screenshots (1280×800): `assets/store/screenshots/1-library.png` to `4-drive.png`, upload in that order. The Traditional Chinese listing uses the same files from `assets/store/screenshots/zh-TW/`.
