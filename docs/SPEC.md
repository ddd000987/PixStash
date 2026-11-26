# PixStash — Specification

Status: draft v1 (2026-11-25). This document is the source of truth for product behavior. Change it before changing behavior.

## 1. Overview

PixStash is a Chrome / Edge extension that keeps a **private, local stash** of Pixiv content:

- **Users** (authors)
- **Works** (a whole illustration / manga post)
- **Images** (a single page of a work, or an ugoira animation)

Stashed items are organized into **folders**, and folders are organized into **categories**. A separate local **follow list** tracks authors and shows their new works. A standalone **library page** (an extension page, outside pixiv.net) shows everything. The whole library, a category or a folder can be exported to a file and imported back.

PixStash works on its own, and also integrates with the hover preview of [PixivBatchDownloader](https://github.com/xuejianxianzun/PixivBatchDownloader) (PBD): while PBD previews page 4 of a work, pressing `S` stashes page 4.

### Non-goals

- **No writes to Pixiv.** PixStash never adds Pixiv bookmarks, never follows/unfollows on Pixiv, never sends `POST` requests to Pixiv.
- No Firefox support.
- No downloading of original images (that is PBD's job).
- No cloud sync. Moving data between devices is done with export / import.

## 2. Terminology

| Term | Meaning |
|---|---|
| Item | One stashed user, work, or image |
| Folder | Named container of items. An item can be in many folders |
| Category | Named group of folders. A folder is in at most one category |
| Unsorted | Built-in folder used by direct stashing. Cannot be deleted, has no category, can be renamed. Holds exactly the items that are in no other folder: adding an item to any other folder removes it from Unsorted, and an item that leaves its last folder (removed, moved, or its folder deleted) goes back to Unsorted. Unsorted membership is automatic, so items cannot be removed from Unsorted directly. In the folder picker, Unsorted is exclusive |
| Follow | Entry in the local follow list. Independent from stashing a user |
| Snapshot | Metadata copied from Pixiv at stash time, so the library works offline and survives deleted works |

## 3. Platform and stack

- Manifest V3, Chromium only (Chrome, Edge).
- TypeScript, built with [WXT](https://wxt.dev).
- Library page UI: Svelte (any light component framework is acceptable; decide in phase 1 and record here).
- Storage: IndexedDB via Dexie, owned by the extension origin. Settings in `chrome.storage.local`.
- Zip: `fflate`.
- Permissions: `storage`, `unlimitedStorage`, `declarativeNetRequest`; host permissions `*://www.pixiv.net/*`, `*://i.pximg.net/*`.

## 4. Architecture

```
pixiv.net tab                         extension origin
┌──────────────────────┐   messages   ┌───────────────────────────┐
│ content script       │ ───────────▶ │ background service worker │
│  - target detection  │ ◀─────────── │  - only DB writer         │
│  - PBD adapter       │  broadcasts  │  - metadata fetch         │
│  - hotkeys, picker   │              │  - thumbnail cache        │
│  - stashed markers   │              │  - import / export        │
└──────────────────────┘              └─────────────┬─────────────┘
                                                    │ Dexie (IndexedDB)
                                      ┌─────────────┴─────────────┐
                                      │ library.html (ext. page)  │
                                      └───────────────────────────┘
```

- The background worker is the **only writer** to the database. Content scripts and the library page send typed messages (`stash`, `unstash`, `moveItems`, `createFolder`, ...). One exception: **import** runs on the library page in a single Dexie transaction, because files and thumbnail blobs cannot be passed to the service worker efficiently; the page then sends `importApplied` so the background broadcasts the change and queues missing thumbnails. Export only reads, so the library page does it directly.
- After every write the background broadcasts `dbChanged { keys[] }` to all pixiv.net tabs and library pages, so markers and views refresh.
- The library page may read Dexie directly for speed, but writes through the background.
- Pixiv metadata is fetched with `GET` requests to Pixiv's public `ajax` endpoints, using the user's cookies (needed for R-18 works). Requests are queued with a minimum gap (default 1 s) to avoid rate limits.
- Stash requests sent from a pixiv.net tab carry a snapshot fetched by the content script (same origin, so cookies always apply). The background fetches metadata itself only when there is no pixiv.net context (metadata refresh, following feed).
- Images from `i.pximg.net` need `Referer: https://www.pixiv.net/`. A dynamic `declarativeNetRequest` rule, registered on install, sets this header for requests whose initiator is the extension.

## 5. Data model

```ts
type ItemType = 'user' | 'work' | 'image'

interface Item {
  key: string              // 'user:{userId}' | 'work:{illustId}' | 'image:{illustId}:{page}'
  type: ItemType
  pixivId: string          // userId or illustId
  page?: number            // image only, 0-based
  isUgoira?: boolean       // image only
  snapshot: WorkSnapshot | UserSnapshot
  addedAt: number          // epoch ms
  note?: string
}

interface WorkSnapshot {
  title: string
  userId: string
  userName: string
  tags: string[]
  xRestrict: 0 | 1 | 2     // all ages / R-18 / R-18G
  aiType: number           // 2 = AI generated
  illustType: 0 | 1 | 2    // illust / manga / ugoira
  pageCount: number
  width: number            // of the stashed page when known, else page 0
  height: number
  createDate: string       // ISO
  thumbUrl: string         // i.pximg.net URL of the stashed page (or page 0)
  fetchedAt: number
}

interface UserSnapshot {
  name: string
  avatarUrl: string
  comment?: string
  fetchedAt: number
}

interface Category { id: string; name: string; order: number; createdAt: number }

interface Folder {
  id: string               // 'unsorted' for the built-in folder
  name: string
  categoryId: string | null
  order: number
  createdAt: number
}

interface FolderItem { folderId: string; itemKey: string; addedAt: number }

interface Follow {
  userId: string
  snapshot: UserSnapshot
  followedAt: number
  lastCheckedAt?: number
  lastSeenWorkId?: string  // highest work id the user has seen in the feed
}

interface Thumb { itemKey: string; blob: Blob; mime: string; savedAt: number }
```

Dexie stores and indexes:

```
items:       key, type, pixivId, addedAt, *snapshot.tags, snapshot.userId
categories:  id, order
folders:     id, categoryId, order
folderItems: [folderId+itemKey], folderId, itemKey, addedAt
follows:     userId, followedAt
thumbs:      itemKey
```

Rules:

- Items are unique by `key`. Stashing an existing item only adds missing folder memberships.
- Every item is in at least one folder; an item with no other folder is in Unsorted. Deleting from the library removes the item, its memberships, and its thumb.
- A work and an image of the same work are separate items.
- Deleting a category moves its folders to "no category". Deleting a folder removes its memberships, not the items; items left in no folder go to Unsorted.
- The background enforces the Unsorted rule on startup and after every membership change and import.
- Schema changes bump the Dexie version with a migration.

## 6. Pixiv page features (content script)

### 6.1 Target detection

On each hotkey press, the target is resolved in this order:

1. **PBD preview** — `#previewWorkWrap` exists and its computed `display` is not `none`. Parse the `src` of its `img` with `/\/(\d+)_p(\d+)[_.]/` → `illustId`, `page`. Ugoira is decided from fetched metadata (`illustType === 2`).
2. **Hovered image on an artwork page** — the pointer is over an `img` from `i.pximg.net` whose URL matches the pattern above → that image.
3. **Hovered thumbnail** — the pointer is inside an element containing a link to `/artworks/{id}` → that work.
4. **Current page** — on `/artworks/{id}` → that work; on `/users/{id}` → that user (for user actions only).

The PBD adapter lives in its own module and is feature-detected at runtime. If PBD's DOM changes, only this module changes. PixStash does not copy PBD code (PBD is GPL-3.0).

### 6.2 Hotkeys

Defaults, all rebindable in settings. Hotkeys are ignored while focus is in an `input`, `textarea`, or `contenteditable`.

| Key | Action |
|---|---|
| `S` | Stash the target into **Unsorted** (unless it is already in another folder). Image when the target is an image, otherwise work |
| `Shift+S` | Same target, open the folder picker |
| `Shift+W` | Stash the whole work of the target (even when the target is an image) |
| `Shift+A` | Stash the author of the target, open the folder picker |
| `Shift+F` | Toggle the author of the target in the follow list |

PBD consumes `B C D V F L Esc`, arrow keys and `Space` without modifiers, and ignores keys with modifiers, so the defaults do not conflict. The listener is registered on `window` in the capture phase and calls `preventDefault` / `stopPropagation` only for keys it handles.

### 6.3 Folder picker

Small floating panel near the target:

- Search box (focused), list of folders grouped by category, checkboxes for multi-folder selection.
- Already-member folders are pre-checked; unchecking removes the membership.
- "New folder" inline, with category selector.
- When opened from a button's menu, a switch at the top chooses what to stash (e.g. *Page 4* or *Whole work*); switching re-checks the folders that target is in. When the chosen target is already stashed, **Remove from library** removes it, with Undo as in 6.7.
- `Enter` confirms, `Esc` closes. While the picker is open, PBD's preview must not close (PixStash stops propagation of `Esc` and keys typed in the picker).

### 6.4 Feedback

- Toast on every action: "Saved page 4 of *Title* to Unsorted", with **Change folder** and **Undo** buttons (5 s).
- Toast when the item already existed: "Already in *Folder*", naming the folders it is in.
- Errors (metadata fetch failed, not logged in for R-18) are shown as toasts; the item is still saved with a partial snapshot and marked for refresh.

### 6.5 Stashed markers

- Thumbnails of stashed works get a small corner icon. When only some pages are stashed as images, it shows `3/10`.
- The marker is a pseudo-element on the thumbnail link. The link is made `position: relative` only when that cannot move its content: not when an absolutely positioned descendant (often the cover image) is laid out against an ancestor above the link. Then the marker anchors to that ancestor instead.
- When PBD previews a page that is stashed as an image, a small badge is shown next to the preview.
- Markers update on `dbChanged` broadcasts. Thumbnails are found with a `MutationObserver` (Pixiv is an SPA).

### 6.6 Library button

- A button on the right edge of every pixiv.net page opens the library page, or focuses it when it is already open.
- With PBD installed, it sits at the bottom of PBD's column of floating buttons; without PBD it floats alone at the same spot (15 % from the top).
- Can be turned off in settings.

### 6.7 Image stash buttons

- On artwork pages, each full-size image (`a.gtm-expand-full-size-illust`, present for single-page works and after "Show all" on multi-page works) gets a stash button outside its top corner.
- The button is filled when that page is already stashed as an image item.
- Click on an empty button stashes that page into Unsorted, like `S`. Click on a filled button removes that image item from the library; the toast offers Undo, which stashes it again into the same folders (with a fresh snapshot; its note is not restored).
- Right-click (or Shift+click) opens the folder picker in both states. From the right-click menu, it can stash this page or the whole work.
- With PBD installed, it sits below PBD's buttons for that image, on the same side; without PBD it sits at the top on the right.
- Can be turned off in settings.

### 6.8 Thumbnail stash button

- While the pointer is on a work thumbnail (a link to `/artworks/{id}` containing an image), a stash button appears at its top-right corner. It hides 100 ms after the pointer leaves both the thumbnail and the button.
- It acts on the whole work: click on an empty button stashes the work into Unsorted, like `Shift+W`; click on a filled button (the work item is stashed) removes the work item, with Undo as in 6.7. Image items of the same work are not touched. Shift+click opens the folder picker.
- Right-click opens the folder picker as a menu. While PBD previews a page of this work, the menu can stash that page or the whole work, and starts on the page; otherwise it offers the whole work.
- With PBD installed, it sits below PBD's buttons shown for that thumbnail, at the same left edge.
- The button never modifies Pixiv's DOM: it lives under `<html>`, positioned by page coordinates. It does not move while the pointer is on it.
- Moving onto the button does not count as leaving the thumbnail, so PBD keeps its preview and buttons. PixStash withholds the `mouseleave` events caused by that move (and the `mouseenter` events when the pointer returns) and replays the `mouseleave` events once the pointer goes elsewhere, or after the menu closes. Wheel events on the button are forwarded to the element PBD listens on, so the wheel still switches preview pages. `mouseover` / `mouseout` are never touched.
- Hovering PBD's buttons or other parts of the element PBD listens on (marked `data-mouseover`) keeps it shown.
- Can be turned off in settings.

### 6.9 Author stash button

- A "Stash author" button sits right after Pixiv's follow button, in the same row:
  - On user pages (`/users/{id}` and its tabs), after the header's follow button (`button[class*="gtm-profile-follow-button"]`); the author is the page's user.
  - On artwork pages, after the follow button in the author's row (`button[data-click-label="follow"]`; the label stays `follow` while following). The author is the only user linked from the button's row or up to 3 ancestors. Only the author of the first such row in `<main>` gets the button, so follow buttons of other users (recommendations) are left alone; other follow buttons for the same author get one too.
  - It is not shown where there is no follow button (your own profile and works).
- Click on the outlined button stashes the author into Unsorted, like `Shift+A` with no folder choice; the button then fills and reads "Author stashed". Click on the filled button removes the author, with Undo. Shift+click or right-click opens the folder picker for the author.
- The state is read with `getItemState` and refreshed on `dbChanged` for that author's key. A `MutationObserver` puts the button back when Pixiv re-renders the header or navigates to another user.
- Can be turned off in settings.

## 7. Library page

Opened from the extension toolbar icon (`library.html`).

- **Sidebar**: All, Unsorted, Users, Works (ugoira works included), Images (single stashed pages), Following (feed — appears in phase 5), then categories → folders tree, then "No category" folders. Drag to reorder folders and categories, drag folders between categories.
- **Main grid**: thumbnail cards, virtualized, under a heading with the current view's name and item count. Card shows thumb, title, author, the page count of a multi-page work (image items show no page number), a centred play mark for ugoira, AI / R-18 badges. Click shows the item in the detail panel (it does not select); double-click (or middle-click) opens it on Pixiv; image items open the work.
- **Filters**: type (user / work / image / ugoira), tags, author, AI, R-18, text search on title / author / tags. Sort by added time, created time.
- **Selection**: multi-select with Ctrl/Cmd-click, Shift-click, marquee on empty space, or a "Select" mode toggle in the toolbar where a plain click toggles selection, then add to folder, remove from folder, delete.
- **Drag and drop** items onto sidebar folders to add membership (`Alt` to move instead of add).
- **R-18 blur** toggle in the toolbar, remembered.
- **Look**: content-first. The chrome stays neutral grey so the thumbnails carry the colour; one blue accent (`#0096fa`) marks navigation, active states and primary actions; red (`#ff4060`) is kept for the R-18 badge; the assertive orange-red is only for destructive actions. Buttons are oval, surfaces are separated by 1 px translucent borders rather than shadows (shadows only on hover and overlays), thumbnails have 8 px corners, text uses the system font stack at 14 / 22 px with weights 400 and 700 only. Light and dark themes follow the system. All tokens and shared component styles (buttons, fields, checkboxes, switches, menus, dialogs, badges, tags) live in `src/entrypoints/library/theme.css`; icons come from one `Icon.svelte` component.
- **Sidebar look**: categories and folders must be told apart at a glance. Categories are group headers (chevron, category icon, folder count) and are never selectable; folders are rows with a folder icon hanging off a guide line under their category. A "Categories and folders" heading separates the tree from the fixed entries (All, Unsorted, Users, Works, Images, Following).
- **Detail panel**: snapshot, note editor, folder memberships, "Refresh metadata".
- **Ugoira playback**: ugoira items show a Play button on the preview. Pressing it asks the background for `/ajax/illust/{id}/ugoira_meta`, downloads the 600 px frame zip (`src`, not `originalSrc`) from `i.pximg.net`, and plays the frames in a loop with their delays; Play / Pause toggles. Frames live in memory only while the panel shows the item; nothing is stored.
- **Hover preview**: resting the pointer on the thumbnail of a work or image card (library grid and feed cards) for 400 ms opens a floating window with the larger image. Setting "Preview works on hover", default on.
  - Not shown for user cards, for cards that are blurred (R-18 blur on), while a mouse button is held, during a marquee or drag, or while a dialog is open.
  - Image: the 1200 px "regular" image. A work starts at page 1; an image item shows only its own page. The URL is built from the stashed thumbnail URL (`regularPageUrl` in `src/lib/library/preview.ts`); multi-page works also ask the background for `/ajax/illust/{id}/pages` (`getWorkPages`, through the request queue, cached for the life of the page) for each page's URL and size. While the regular image loads, the cached thumbnail is shown stretched in its place.
  - Multi-page works: the mouse wheel over the card flips pages (wrapping) while the window is open, instead of scrolling the grid. The next page is preloaded.
  - Ugoira: the window plays the animation (same frame source as the detail panel) and shows the poster until the frames are ready.
  - Placement: beside the thumbnail on the side with more room, 12 px away, vertically centred on it, kept 16 px inside the viewport; when neither side has 240 px, it is centred over the viewport. The image keeps its ratio and is never scaled up. The window never takes pointer events, so it cannot steal the hover.
  - A caption bar under the image shows the page (`2 / 5`) for multi-page works, the pixel size, and "Scroll to flip" for multi-page works.
  - Closes when the pointer leaves the card, on scroll, mouse down, window blur, Escape and view change. Fetch errors are silent; a failed image shows "Couldn't load preview" in the window.
- Metadata refresh and the feed run from the background worker (with host permissions and cookies). If a request fails because the user is not logged in, the page says so.

## 8. Following

- The follow list is local and separate from stashed users. The same user can be both.
- **Follow / unfollow**:
  - `Shift+F` on Pixiv toggles the author of the target (user page, or the author of the hovered or current work); the toast has **Undo**.
  - On the library page: the Following view (add by user id or profile URL, unfollow) and a Follow toggle in the detail panel of user, work and image items.
- **Baseline**: right after a user is followed, the background fetches their newest work id into `lastSeenWorkId`, so only later works count as new. If that fails, the first feed check sets it silently.
- **Feed** (Following view): when the view is opened (and again on "Check again"), the page asks the background to check each followed user, two at a time; the background queue applies the request gap. Results stream in as they arrive, with a progress count. Results are kept for the life of the page; reopening the view within 10 minutes does not check again.
  - A check fetches the user's work id list (`/ajax/user/{id}/profile/all`, illusts and manga) and the details of the newest new works, at most 48 (`/ajax/user/{id}/profile/illusts`).
  - New works = ids greater than `lastSeenWorkId` (numeric compare).
- **Layout**: a list of followed users with avatar, name, new count and status, sorted by new count, then name. The main area shows all new works, newest first. Selecting a user shows that user's latest 48 works, new ones marked.
- **Mark seen**: "Mark all seen" sets each checked user's `lastSeenWorkId` to their newest id; each user also has "Mark seen". `lastSeenWorkId` never moves backwards.
- **Feed cards**: thumbnail, title, author, flags, and a "stashed" mark when the work is in the library. Click opens the work on Pixiv. A Stash button saves the work to Unsorted. Dragging a card onto a sidebar folder stashes it into that folder.
- No background polling. No badge on the toolbar icon.
- Metadata requests try the service worker first. If that fails, they run through an open pixiv.net tab (same origin, cookies), limited to `https://www.pixiv.net/ajax/` GET URLs.

## 9. Import and export

There are two units:

- **Library**: the whole library. Importing it **replaces** the current library.
- **Part**: one category (with its folders) or one folder. Importing it adds a new category, or a new folder under "No category".

There is no selection export.

### 9.1 Format

Plain export: `pixstash-YYYYMMDD-HHmm.json`. With thumbnails: `.zip` containing `pixstash.json` and `thumbs/{encodeURIComponent(itemKey)}.{ext}`.

```json
{
  "format": "pixstash",
  "version": 1,
  "exportedAt": "2026-11-25T12:00:00Z",
  "scope": { "type": "all" },
  "categories": [],
  "folders": [],
  "items": [],
  "folderItems": [],
  "follows": []
}
```

`scope.type` is `all`, `category` or `folder`.

- **all**: every table, ids kept, Unsorted and follows included.
- **category**: exactly one category, its folders, their items and memberships.
- **folder**: exactly one folder (never Unsorted) with `categoryId: null`, its items and memberships.
- The exporter asks every time whether to include thumbnails (zip) or not (json).
- Entry points:
  - Settings → Backup: "Export library", "Import library", "Import category or folder".
  - The ⋯ menu of a category or a folder: "Export".
  - The sidebar: "Import category or folder".
- Downloads use an object URL and `<a download>`; no `downloads` permission.

### 9.2 Validation

- Validate `format` and `version`. Older versions are migrated; newer versions are rejected with a message.
- Invalid records are dropped and counted in the preview.
- A file of the wrong unit is rejected with a hint to use the other import.

### 9.3 Library import (replace)

1. Show a prominent warning that everything in the library will be deleted and replaced, with current vs file counts and an "Export current library first" button.
2. The replace button is enabled only after the user ticks "I understand".
3. In one transaction, clear every table, then load the file as is (ids kept, so export → import is exact). Write zip thumbnails when thumbnail caching is on.
4. The background then broadcasts a full refresh and queues missing thumbnails.

### 9.4 Category / folder import

1. Preview: name, folder count, new items, items already in the library.
2. Placement:
   - A folder always goes under "No category".
   - A category is added at the end.
3. Name clash: an existing category with the same name (category file), or a "No category" folder with the same name (folder file). Comparison is trimmed and case-insensitive.
   - On a clash the user chooses **Give up** (nothing imported) or **Rename** (a name field prefilled with `Name (2)`, validated live).
4. In one transaction:
   - Create the category and its folders, or the folder, with fresh ids.
   - Add new items.
   - Items already in the library are kept as they are and only added to the imported folders.
   - Write zip thumbnails for new items only.
5. Show a summary.

## 10. Settings

Stored in `chrome.storage.local`, edited on the library page.

| Setting | Default |
|---|---|
| Language | Follow system, fallback English |
| Hotkeys | As in 6.2 |
| Cache thumbnails locally | On |
| Request gap (ms) | 1000 |
| Show stashed markers on Pixiv | On |
| Show PBD preview badge | On |
| Show library button on Pixiv | On |
| Show stash buttons beside artwork images | On |
| Show a stash button on hovered thumbnails | On |
| Show a stash author button next to the follow button | On |
| Blur R-18 in library | Off |
| Preview works on hover | On |

## 11. Internationalization

- All UI strings live in locale files `src/locales/{lang}.json`. Adding a language is adding one file.
- Shipped: `en`, `zh-TW`.
- Language is switchable at runtime on the library page; default follows `navigator.language`, fallback `en`. `chrome.i18n` is used only for the manifest name and description, because it cannot switch at runtime.
- The content script reads the same locale files and the same language setting.

## 12. Phases and acceptance criteria

1. **Foundation**
   - WXT project, Dexie schema, background message API, settings storage, i18n loader.
   - `S` / `Shift+W` on a hovered thumbnail or artwork page stashes the work into Unsorted with a full snapshot; toast shown.
   - A minimal library page lists all items.
2. **PBD integration and Pixiv UI**
   - With PBD installed, scrolling the preview to page 4 and pressing `S` stashes `image:{id}:3`. Works for ugoira (`isUgoira: true`).
   - Without PBD, all non-preview paths still work.
   - Folder picker, Undo / Change folder in toast, stashed markers incl. `3/10`, PBD preview badge.
3. **Library page**
   - Local thumbnail cache (setting on by default) with storage usage and "clear cache" in settings.
   - Sidebar tree with CRUD and drag reorder, grid with virtualization (10 000 items scroll smoothly), filters, multi-select, drag to folder, detail panel, R-18 blur, settings page, language switch.
4. **Import / export**
   - Library export / replace import with a warning; category and folder export / import with give-up-or-rename on name clashes; json and zip.
   - Round-trip test: export library → replace another library → identical data.
5. **Following**
   - `Shift+F` with Undo, follow list management (add, unfollow, detail panel toggle), Following feed with streaming results, per-user view and "Mark all seen" / "Mark seen", stash from the feed.
   - The `Shift+F` hotkey is rebindable and included in the duplicate check.
6. **Polish**
   - Ugoira playback in the detail panel, `README.md` and `README.zh-TW.md`, store assets.
   - Store assets: extension icons (16, 32, 48, 128 px) in `src/public/icon/`, generated from `assets/icon.svg` by `npm run assets` (headless Chrome); a 440×280 small promo tile and the store listing text (English and Traditional Chinese) in `assets/store/`. Screenshots (1280×800) are taken by hand from a real library.
   - Sidebar makes categories and folders visually distinct.

## 13. Risks

- **PBD DOM changes** (`#previewWorkWrap`, image URL pattern). Mitigation: isolated adapter, runtime detection, a test page fixture.
- **Pixiv ajax changes or rate limits.** Mitigation: one fetch module, request queue with gap, partial snapshots with "needs refresh" flag.
- **Pixiv cookies from the service worker** may not be sent in some browser configurations. Fallback: run metadata fetches through an open pixiv.net tab's content script.
- **Storage size** with thumbnail cache. Mitigation: `unlimitedStorage`, cache small thumbnails only (~20–60 KB), show usage in settings with a "clear cache" button.
