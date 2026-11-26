# Chrome Web Store / Edge Add-ons listing (English)

## Name

PixStash

## Short description (max 132 characters)

A private, local stash for Pixiv users, works and single images, with folders, a follow list and a library page.

## Category

Tools

## Detailed description

PixStash keeps a private stash of Pixiv content in your browser. Nothing is sent anywhere and nothing is written to your Pixiv account.

Stash from Pixiv
- Press S on a thumbnail or artwork page to stash the work into Unsorted.
- Shift+S opens a folder picker, Shift+W stashes the whole work, Shift+A stashes the author.
- Works with the PixivBatchDownloader preview: press S while it previews page 4 to stash page 4 only (ugoira too).
- Stashed thumbnails get a marker, including partial counts such as 3/10.
- Every hotkey can be changed in Settings.

Library page
- Folders grouped into categories; an item can be in many folders.
- Filters by type, tag, author, AI and R-18, text search, sorting.
- Multi-select, drag to folders, notes, one-click R-18 blur.
- Local thumbnail cache, so the library works offline.
- Ugoira playback in the detail panel.

Following
- A local follow list, separate from Pixiv follows.
- Open the Following view to see new works from the authors you follow; mark them seen; stash them straight from the feed.

Import and export
- Export the whole library, one category or one folder as JSON or zip.
- Importing a library replaces it; importing a category or folder adds it.

Privacy
- All data stays in your browser (IndexedDB).
- PixStash only sends GET requests to Pixiv's own pages with your existing login, spaced out to avoid rate limits. It never posts, bookmarks or follows on Pixiv.
- No analytics, no accounts, no cloud.

## Single purpose

Save Pixiv users, works and images into a local, private library and browse it.

## Permission justifications

- storage: saves settings.
- unlimitedStorage: the library and its thumbnail cache can grow beyond the default quota.
- declarativeNetRequest: sets the Referer header on image and metadata requests the extension makes to Pixiv, which Pixiv's image server requires.
- Host access to www.pixiv.net: adds hotkeys and markers on Pixiv pages and reads public work metadata with GET requests.
- Host access to i.pximg.net: loads thumbnails and ugoira frames.

## Data usage

PixStash does not collect or transmit any user data. Everything is stored locally in the browser.

## Assets

- Icon: `src/public/icon/128.png`
- Small promo tile (440×280): `promo-small.png`
- Screenshots (1280×800): take them by hand from a real library (library grid, folder picker on Pixiv, Following view, detail panel).
