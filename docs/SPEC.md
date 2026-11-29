# PixStash — Specification

Status: draft v1 (2026-11-25). This document is the source of truth for product behavior. Change it before changing behavior.

## 1. Overview

PixStash is a Chrome / Edge extension that keeps a **private, local stash** of Pixiv content:

- **Users** (authors)
- **Works** (a whole illustration / manga post)
- **Images** (a single page of a work, or an ugoira animation)

Stashed items are organized into **folders**, and folders are organized into **categories**. A standalone **library page** (an extension page, outside pixiv.net) shows everything. The whole library, a category or a folder can be exported to a file and imported back.

PixStash works on its own, and also integrates with the hover preview of [PixivBatchDownloader](https://github.com/xuejianxianzun/PixivBatchDownloader) (PBD): while PBD previews page 4 of a work, pressing `S` stashes page 4.

### Non-goals

- **No writes to Pixiv.** PixStash never adds Pixiv bookmarks, never follows/unfollows on Pixiv, never sends `POST` requests to Pixiv.
- No Firefox support.
- No downloading of original images (that is PBD's job).
- Cloud storage is Google Drive only (section 13). No real-time collaboration: subscriptions to someone else's category or folder are read-only copies.

## 2. Terminology

| Term | Meaning |
|---|---|
| Item | One stashed user, work, or image |
| Folder | Named container of items. An item can be in many folders |
| Category | Named group of folders. A folder is in at most one category |
| Unsorted | Built-in folder used by direct stashing. Cannot be deleted or renamed (its name follows the UI language), has no category. Holds exactly the items that are in no other folder: adding an item to any other folder removes it from Unsorted, and an item that leaves its last folder (removed, moved, or its folder deleted) goes back to Unsorted. Unsorted membership is automatic, so items cannot be removed from Unsorted directly. In the folder picker, Unsorted is exclusive |
| Snapshot | Metadata copied from Pixiv at stash time, so the library works offline and survives deleted works |

## 3. Platform and stack

- Manifest V3, Chromium only (Chrome, Edge).
- TypeScript, built with [WXT](https://wxt.dev).
- Library page UI: Svelte (any light component framework is acceptable; decide in phase 1 and record here).
- Storage: IndexedDB via Dexie, owned by the extension origin. Settings in `chrome.storage.local`.
- Zip: `fflate`.
- Permissions: `storage`, `unlimitedStorage`, `declarativeNetRequest`; host permissions `*://www.pixiv.net/*`, `*://i.pximg.net/*`. Cloud (section 13) adds the optional host permission `https://drive.usercontent.google.com/*`, requested on first cloud use, and later `https://www.googleapis.com/*`, `identity` and `alarms`.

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
- Stash requests sent from a pixiv.net tab carry a snapshot fetched by the content script (same origin, so cookies always apply). The background fetches metadata itself only when there is no pixiv.net context (metadata refresh, ugoira playback, hover preview page lists).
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
  needsRefresh?: boolean   // partial snapshot
  goneAt?: number          // works / images only: when PixStash found the work gone from Pixiv (7.1)
  rating?: 1 | 2 | 3 | 4 | 5 // stars (7.2); absent = not rated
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

interface Thumb { itemKey: string; blob: Blob; mime: string; savedAt: number }
```

Dexie stores and indexes:

```
items:       key, type, pixivId, addedAt, *snapshot.tags, snapshot.userId
categories:  id, order
folders:     id, categoryId, order
folderItems: [folderId+itemKey], folderId, itemKey, addedAt
thumbs:      itemKey
```

Version 2 drops the old `follows` table. Version 3 adds `syncState`, version 4 `publications` and `subscriptions` (13), version 5 `pixivBookmarks` and `pixivBookmarkThumbs` (14).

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

PBD consumes `B C D V F L Esc`, arrow keys and `Space` without modifiers, and ignores keys with modifiers, so the defaults do not conflict. The listener is registered on `window` in the capture phase and calls `preventDefault` / `stopPropagation` only for keys it handles.

### 6.3 Folder picker

Small floating panel near the target:

- Search box (focused), list of folders grouped by category, checkboxes for multi-folder selection.
- Already-member folders are pre-checked; unchecking removes the membership.
- "New folder" inline, with category selector.
- When opened from the radial menu (6.10) with more than one target, a switch at the top chooses what to stash (e.g. *Page 4* or *Whole work*), starting on the target the radial menu had; switching re-checks the folders that target is in. When the chosen target is already stashed, **Remove from library** removes it, with Undo as in 6.7.
- When opened from a category's **More…** cell in the radial menu, the list shows only that category's folders (the search still filters within it).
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
- Press and hold (or press and drag) opens the radial menu (6.10) in both states; its targets are this page and the whole work, starting on the page. Shift+click opens the folder picker for the page.
- With PBD installed, it sits below PBD's buttons for that image, on the same side; without PBD it sits at the top on the right.
- Can be turned off in settings.

### 6.8 Thumbnail stash button

- While the pointer is on a work thumbnail (a link to `/artworks/{id}` containing an image), a stash button appears at its top-right corner. It hides 100 ms after the pointer leaves both the thumbnail and the button.
- It acts on the whole work: click on an empty button stashes the work into Unsorted, like `Shift+W`; click on a filled button (the work item is stashed) removes the work item, with Undo as in 6.7. Image items of the same work are not touched. Shift+click opens the folder picker.
- Press and hold (or press and drag) opens the radial menu (6.10). While PBD previews a page of this work, its targets are that page and the whole work, starting on the page; otherwise only the whole work. While the radial menu is open, the wheel switches its target instead of being forwarded to PBD.
- With PBD installed, it sits below PBD's buttons shown for that thumbnail, at the same left edge.
- The button never modifies Pixiv's DOM: it lives under `<html>`, positioned by page coordinates. It does not move while the pointer is on it.
- Moving onto the button does not count as leaving the thumbnail, so PBD keeps its preview and buttons. PixStash withholds the `mouseleave` events caused by that move (and the `mouseenter` events when the pointer returns) and replays the `mouseleave` events once the pointer goes elsewhere, or after the menu closes. Wheel events on the button are forwarded to the element PBD listens on, so the wheel still switches preview pages. `mouseover` / `mouseout` are never touched.
- Hovering PBD's buttons or other parts of the element PBD listens on (marked `data-mouseover`) keeps it shown.
- Can be turned off in settings.

**Pixiv heart mode** (setting "Thumbnail button", default "PixStash button")

- With "Pixiv heart", Pixiv's own bookmark heart on a thumbnail takes the place of the button above:
  - A click on the heart reaches Pixiv unchanged, so it adds or removes the Pixiv bookmark as Pixiv does. PixStash never writes to Pixiv itself.
  - Holding the heart for the heart hold time (setting, default 350 ms), or pressing and dragging it more than 8 px, opens the radial menu (6.10) for that work, with the same targets as the button. The click that follows the release is swallowed, so Pixiv does not see it.
  - Shift+click goes to Pixiv like a plain click (no folder picker); right-click and other buttons are left alone.
  - Thumbnails without a heart (for example deleted works) keep the PixStash button. Thumbnails with a heart show no PixStash button.
- Finding the heart: an element marked `data-ga4-label="bookmark_button"`, which is either the button itself or a wrapper of exactly one `button`. The work is the id in its `data-ga4-entity-id` when that reads `illust/{id}`; any other kind (`collection/…`, `novel/…`) is ignored. Without an entity id, the work is the only `/artworks/{id}` id linked from the nearest of its 4 ancestors that links to one. Hearts outside a work thumbnail (no such link) are ignored.
- Pixiv's DOM is never modified: one capture-phase `pointerdown` listener on the document picks out heart presses, and `pointerdown` is not cancelled or stopped, so Pixiv's own handling of the press stays the same.

### 6.9 Author stash button

- A "Stash author" button sits right after Pixiv's follow button, in the same row:
  - On user pages (`/users/{id}` and its tabs), after the header's follow button; the author is the page's user. The header's button has a `gtm-profile-follow-button-*` class only while not following, so a follow button whose `data-gtm-user-id` is the page's user counts too. Follow buttons of other users (recommendations) are left alone.
  - On artwork pages, after the follow button in the author's row (`button[data-click-label="follow"]`; the label stays `follow` while following). The author is the button's `data-gtm-user-id` (set when signed in), else the only user linked from the button's row or up to 3 ancestors. Only the author of the first such row in `<main>` gets the button, so follow buttons of other users (recommendations) are left alone; other follow buttons for the same author get one too.
  - It is not shown where there is no follow button (your own profile and works).
- Click on the outlined button stashes the author into Unsorted, like `Shift+A` with no folder choice; the button then fills and reads "Author stashed". Click on the filled button removes the author, with Undo. Shift+click opens the folder picker for the author; press and hold (or press and drag) opens the radial menu (6.10) for the author.
- The state is read with `getItemState` and refreshed on `dbChanged` for that author's key. A `MutationObserver` puts the button back when Pixiv re-renders the header or navigates to another user.
- Can be turned off in settings.

### 6.10 Radial menu

All three stash buttons (6.7–6.9) share one press gesture. The same radial menu and folder picker are also shared with the library page's optional card quick-action button (7.4). Right-click on them gets no PixStash menu.

**Gesture**

| Input | Result |
|---|---|
| Primary-button press released within the hold time and within 8 px | Tap: the button's click action (6.7–6.9); with Shift, the folder picker |
| Press held for the hold time (setting, default 150 ms) | Opens the radial menu |
| Press moved more than 8 px before the hold time | Opens the radial menu at once |
| Keyboard activation (Enter / Space on the focused button) | Tap |
| Other mouse buttons | Nothing (the browser's default) |

- The button takes pointer capture on press, so moves and the release are received anywhere. Native drag of the surrounding link is prevented, so it cannot cancel the gesture.
- On Pixiv's heart (6.8, heart mode) the hold time is the heart hold time instead, and a tap is left to Pixiv instead of running a PixStash action.
- Folders, categories and the targets' states are requested on press, so the menu has them when it opens.

**Layout**

- The menu is centred on the press point, moved inwards just enough to fit in the viewport (8 px margin); when the viewport is too small, it is centred in the viewport.
- Dead zone in the centre (radius 30 px), inner ring (30–95 px), outer ring (99–175 px), rating ring (179–235 px). The viewport fit uses the rating ring's radius.
- Inner ring, evenly divided, clockwise from the bottom: **More…** (at the bottom), **Remove from library** (disabled when the current target is not stashed), **No category**, then the categories in their order. At most 8 category slices including No category; further categories are reached through More…. A category slice that holds the current target shows a dot.
- Moving onto a category slice expands its outer arc at once: its folders in their order (for No category: Unsorted first, then the uncategorized folders), then **+ New**. Cells are 28° wide and centred on the category's direction. At most 10 cells: with more than 9 folders, the first 8 folders, **+ New** and **More…**. Folders the current target is in show a check.
- While a folder cell is highlighted, its rating arc is shown beyond it: five cells (1★ to 5★, clockwise), each 16° wide, centred on the folder cell's direction. Cells up to the current target's rating are drawn filled. **+ New** and **More…** cells have no rating arc.
- Labels longer than the cell are cut with an ellipsis; a caption next to the menu shows the current target and the full name of the highlighted entry. With more than one target the caption says that the wheel switches it.

**Selection**

- The highlighted entry follows the pointer's direction from the centre and its distance: dead zone = none; inner ring = that slice; beyond the inner ring = a cell of the expanded arc. Distance past the outer ring still counts, so a quick flick works.
- Once the pointer is beyond the inner ring, the expanded category stays until the pointer comes back into the inner ring. A flick straight out through a category slice expands it and picks the cell in the same direction.
- Beyond the outer ring (more than 175 px) the folder cell in that direction is locked and its rating arc is used: the highlight is the rating cell in the pointer's direction. The locked folder stays until the pointer comes back within the outer ring. A flick straight out through a folder cell picks the rating in the same direction; to save without a rating, release on the folder cell itself.
- Nothing is highlighted until the pointer has moved 8 px since the menu opened (the centre may have been moved inwards, so the pointer may start over an entry).

**Release**

| Released on | Result |
|---|---|
| A folder cell | Toggles that folder for the current target, with the picker's rules (6.3, Unsorted is exclusive): not stashed → stashed into that folder; not a member → added; a member → removed (an item that leaves its last folder goes back to Unsorted; Unsorted itself cannot be unchecked) |
| A rating cell | Puts the current target in that folder without ever removing it (not stashed → stashed into it; not a member → added; a member → unchanged), then sets its rating. The toast names the folder and the rating; Undo restores both the folders and the previous rating |
| **+ New** | A small name box opens next to the menu; `Enter` creates the folder in that category and adds the target to it, `Esc` cancels |
| A category's **More…** | The folder picker, filtered to that category |
| Inner **More…** | The folder picker with the menu's targets, starting on the current target |
| **Remove from library** | Removes the current target, with Undo as in 6.7 |
| A category slice, or anywhere before the pointer moved 8 px | The menu stays open: moving highlights, a click picks, a click in the dead zone or outside the rings closes |
| The dead zone after moving | Closes, nothing changes |

- Every change shows the same toasts as the picker (6.4), with Undo and Change folder.
- `Esc`, window blur or hiding the page closes the menu. While it is open the wheel switches between the targets (when there is more than one) and does not scroll the page; hotkeys (6.2) are ignored; the thumbnail button keeps PBD's withheld `mouseleave` events until it closes (6.8).

## 7. Library page

Opened from the extension toolbar icon (`library.html`).

- **Sidebar**: All, Unsorted, Users, Works (ugoira works included), Images (single stashed pages), then categories → folders tree, then "No category" folders. Drag to reorder folders and categories, drag folders between categories.
- **Main grid**: thumbnail cards, virtualized, under a heading with the current view's name and item count. Card shows thumb, title, author, the page count of a multi-page work (image items show no page number), a centred play mark for ugoira, AI / R-18 badges. Click shows the item in the detail panel (it does not select; a user card opens the author view, 7.3); double-click (or middle-click) opens it on Pixiv; image items open the work.
- **Filters**: type (user / work / image / ugoira), rating (7.2), tags, author, AI, R-18, text search on title / author / tags. Sort by added time, created time.
- **Selection**: multi-select with Ctrl/Cmd-click, Shift-click, marquee on empty space, or a "Select" mode toggle in the toolbar where a plain click toggles selection, then add to folder, remove from folder, delete.
- **Drag and drop** items onto sidebar folders to add membership (`Alt` to move instead of add).
- **R-18 blur** toggle in the toolbar, remembered.
- **Look**: content-first. The chrome stays neutral grey so the thumbnails carry the colour; one blue accent (`#0096fa`) marks navigation, active states and primary actions; red (`#ff4060`) is kept for the R-18 badge; the assertive orange-red is only for destructive actions. Buttons are oval, surfaces are separated by 1 px translucent borders rather than shadows (shadows only on hover and overlays), thumbnails have 8 px corners, text uses the system font stack at 14 / 22 px with weights 400 and 700 only. Light and dark themes follow the system. All tokens and shared component styles (buttons, fields, checkboxes, switches, menus, dialogs, badges, tags) live in `src/entrypoints/library/theme.css`; icons come from one `Icon.svelte` component.
- **Sidebar look**: categories and folders must be told apart at a glance. Categories are group headers (chevron, category icon, folder count) and are never selectable; folders are rows with a folder icon hanging off a guide line under their category. A "Categories and folders" heading separates the tree from the fixed entries (All, Unsorted, Users, Works, Images).
- **Detail panel**: snapshot, note editor, folder memberships, "Refresh metadata".
- **Ugoira playback**: ugoira items show a Play button on the preview. Pressing it asks the background for `/ajax/illust/{id}/ugoira_meta`, downloads the 600 px frame zip (`src`, not `originalSrc`) from `i.pximg.net`, and plays the frames in a loop with their delays; Play / Pause toggles. Frames live in memory only while the panel shows the item; nothing is stored.
- **Hover preview**: resting the pointer on the thumbnail of a work or image card for 400 ms opens a floating window with the larger image. Setting "Preview works on hover", default on.
  - Not shown for user cards, for cards that are blurred (R-18 blur on), while a mouse button is held, during a marquee or drag, or while a dialog is open.
  - Image: the 1200 px "regular" image. A work starts at page 1; an image item shows only its own page. The URL is built from the stashed thumbnail URL (`regularPageUrl` in `src/lib/library/preview.ts`); multi-page works also ask the background for `/ajax/illust/{id}/pages` (`getWorkPages`, through the request queue, cached for the life of the page) for each page's URL and size. While the regular image loads, the cached thumbnail is shown stretched in its place.
  - Multi-page works: the mouse wheel over the card flips pages (wrapping) while the window is open, instead of scrolling the grid. The next page is preloaded.
  - Ugoira: the window plays the animation (same frame source as the detail panel) and shows the poster until the frames are ready.
  - Placement: beside the thumbnail on the side with more room, 12 px away, vertically centred on it, kept 16 px inside the viewport; when neither side has 240 px, it is centred over the viewport. The image keeps its ratio and is never scaled up. The window never takes pointer events, so it cannot steal the hover.
  - Multi-page works show the page (`2 / 5`) in the top-left corner of the image. There is no caption bar.
  - The select circle in the top-left corner shows only in select mode or while something is selected (and on touch / `hover: none` devices); hovering a card does not show it.
  - Badges (Deleted, R-18 / R-18G, AI, ugoira) sit in one row in the top-left corner; while the select circle shows they start to its right. The page count of a multi-page work sits in the top-right corner. Badge sizes follow the grid size (`gridSize / 200`, clamped to 0.65–1.5).
  - Closes when the pointer leaves the card, on scroll, mouse down, window blur, Escape and view change. Fetch errors are silent; a failed image shows "Couldn't load preview" in the window.
- **Author card**: resting the pointer for 400 ms on an author name with a known `userId` (on a work or image card — under the thumbnail or in the hover caption overlay — or in the detail panel) or on the round avatar of a user card (a stashed author; only the avatar itself, not the rest of the thumbnail box) opens a floating ~320 px author card. Setting "Preview authors on hover" (`authorPreviewOnHover`), default on.
  - Suppresses the work hover preview while open or pending, and does not open while the radial menu, folder picker, or a dialog is open. Placed below the trigger (centred horizontally, 8 px gap), flipping above when there is not enough room below, kept 12 px inside the viewport.
  - Shows the profile background image as a full-width banner on top (`backgroundUrl`, 128 px, cover; a plain 56 px band when the author has none), the avatar (68 px circle) overlapping its bottom edge, name, the opening of the profile comment (line breaks collapsed, up to 3 lines, omitted when empty), "Browse works" (opens the author view and closes the card) and "Open on Pixiv" buttons — no follow button (GET only) — and a 3-thumbnail strip of the newest works (illustrations and manga merged, newest first by id; masked/missing works skipped; strip hidden when empty; clicking a thumbnail opens the work on Pixiv).
  - Data comes from two requests sent in parallel: `getAuthorCardProfile` (`/ajax/user/{id}?full=1`) and `getAuthorCardWorks` (`/ajax/user/{id}/profile/top`, newest illustrations and manga with thumbnails, masked works skipped). Both run through the request queue's `runNow`: they start at once, skipping queued tasks and the request gap (they are few and user-triggered), but still wait out a 429/503 pause, and count as a start for the next queued task's gap. Each part shows as soon as it arrives (the strip shows 3 placeholder tiles until then); when the author view already holds the profile, it is reused. Each part is cached in memory per `userId` for the page session (in-flight requests shared, failures kept for 60 s). Stays open while the pointer is over the trigger or card; closes ~200 ms after leaving both, or on Escape, scroll, outside mousedown, window blur, view change, or turning the setting off.
- Metadata refresh runs from the background worker (with host permissions and cookies). If a request fails because the user is not logged in, the page says so.

### 7.1 Works gone from Pixiv

A stashed work or image keeps its snapshot after the work is deleted (or made unavailable) on Pixiv: a failed fetch never overwrites it. PixStash marks such items with `goneAt` and protects their cached thumbnails, without any extra requests to Pixiv.

- **Detection** happens only during requests the user already makes:
  - Metadata refresh (single or batch): `/ajax/illust/{id}` answering HTTP **404** with `error: true` means gone. Only that counts; network errors, 429 / 403, not logged in and other failures never mark anything. (Checked on live Pixiv: a missing id answers 404 with `{"error":true,"message":"","body":[]}`; R-18 works answer 200 even when not logged in.) The background fetch and the pixiv.net tab fallback both report it. The item keeps its snapshot, gets `goneAt = now` (kept if already set), and the refresh reports "gone" instead of a failure. A later successful refresh clears `goneAt`.
  - Pixiv bookmark archive scan (14.3), when the archive is on: a masked work marks own work / image items with the same `pixivId` as gone; a listed, not masked work clears their `goneAt`. No extra request.
  - `addFromArchive` (14.5) of an archived work marked deleted gives the new own item `goneAt = deletedAt`.
  - Stashing the work again with a full snapshot clears `goneAt`, like `needsRefresh`.
- **No requests for gone items**: the thumbnail cache never queues them (also not on "refresh missing thumbnails" or after import / sync), a refresh never force-refetches their thumbnail before the fetch succeeded, the hover preview shows only the cached thumbnail (no regular image or page list fetch), ugoira playback is off, and a card or detail panel with no cached thumbnail shows the placeholder instead of loading it from `i.pximg.net`.
- **Thumbnail protection**: "Clear cache" (Settings) keeps the thumbnails of gone items and says how many it kept. Deleting the item from the library still deletes its thumb.
- **Library**: work and image cards show a "Deleted" badge; the detail panel shows "Found deleted on {date}". A "Deleted" filter (Any / Only deleted / Hide deleted) sits with the AI and R-18 filters (not in the Pixiv bookmarks view, which has its own status filter). Double-click still opens the Pixiv URL.
- `goneAt` is an ordinary item field: it is exported, imported (8.2 accepts an optional number) and synced (13.4) like `needsRefresh`.

### 7.2 Ratings

Every item (user, work, image) can be rated from 1 to 5 stars. `rating` is an optional item field; absent means not rated. Old data has no ratings and needs no migration.

- **Writing**: only the background writes ratings, with `setRating { keys, rating }` (`rating` an integer 1–5, or `null` to clear). Keys not in the library are skipped; the response says how many items changed. A change broadcasts `dbChanged` and counts as a local change for auto sync.
- **Detail panel**: a row of five star buttons under the title. Clicking a star sets that rating; clicking the star of the current rating clears it. Hovering previews the rating. Each star has an accessible name ("3 stars") and the row says the current rating to screen readers.
- **Batch**: the selection toolbar has a "Rate" menu: 1–5 stars and "Clear rating", applied to every selected item, with a toast ("Rated 4 items 3 stars", "Cleared the rating of 4 items").
- **Rating from Pixiv**: the radial menu has a rating ring after the folder ring (6.10).
- **Filter**: a row of toggles next to the type filter: "Not rated", 1★, 2★, 3★, 4★, 5★. Several can be on; an item is shown when its rating (or "not rated") is one of them. None on = no rating filter. The row is counted by "Clear filters" and hidden in the Pixiv bookmarks view.
- **Import, export, sync**: `rating` is exported, imported (8.2 keeps an integer 1–5 and drops anything else) and synced (13.4) like `note`. Publications include ratings only when chosen (13.5).

### 7.3 Author view

The library can browse an author's works on Pixiv, like the user page on pixiv.net, without leaving the library.

- **Opening**: a plain click on a user card (in any view) opens the author view for that user; double-click still opens the user on Pixiv. Clicking the author name on a work or image card opens that author (Ctrl / Shift click and select mode keep selecting the card instead). The detail panel of a user has a "Browse works" button. The author need not be stashed.
- **Layout**: the toolbar heading shows the author's name, the number of works and a Back button (to the view the author view was opened from; All when that folder or subscription is gone). The filter rows are replaced by tabs All / Illustrations / Manga with counts, and a pager (previous, first, pages around the current one, last, next). 48 works per page, newest first, as on Pixiv. Novels and the author's bookmarks are not shown. The detail panel shows the author (the own user item when stashed).
- **Data**: the background fetches, through the request queue with the tab fallback (12):
  - `getAuthorProfile { userId }`: `/ajax/user/{id}?full=1` (name, avatar, comment, `background.url`; without `full=1` Pixiv leaves out `comment`; user metadata refresh uses the same URL) and `/ajax/user/{id}/profile/all` (ids of `illusts` and `manga`; Pixiv sends `[]` for none).
  - `getAuthorWorks { userId, ids }` (at most 100 ids): `/ajax/user/{id}/profile/illusts?ids[]=…&work_category=illustManga&is_first_page=0`, mapped like bookmark list data (14.3). Masked works and ids Pixiv does not return are left out.
  - Fetched pages are kept in memory while the author is shown; nothing is stored. Errors show in the grid with "Try again".
- **Cards**: works are ordinary work cards with remote thumbnails, hover preview and ugoira playback. A work already in the own library shows the own item (cached thumbnail, rating, note).
- **Stashing**: selection, "Add to folder" (toolbar and detail panel) and drag onto a sidebar folder add the works, or the author, to an own folder with `addItems { folderId, items }`: own items just get the membership; others are created from the shown snapshot (no note or rating) and their thumbnails are queued. Only users and works with numeric ids are accepted, at most 500 per request.

### 7.4 Card quick-action button

An optional setting ("Show quick-action button on cards", default off) places a small round button (~26 px) in the top-right corner of each card's cover, including user cards.

- **Visibility**: shown on card hover and `:focus-within`, and always visible on touch / `hover: none` devices. While visible, the multi-page badge shifts left so it does not overlap. Hidden in read-only subscription views and on subscription-only items; shown in the Pixiv bookmarks view with limited actions for items not yet in the own library.
- **Gesture**: shares the press gesture (6.10) with the same radial hold time (`radialHoldMs`). A tap (or Enter / Space) opens the folder picker; holding or dragging past 8 px opens the shared radial menu at the press point. Pointer, click, double-click, and drag events on the button do not trigger card selection, opening, marquee, or drag. Hover preview is suppressed while the pointer is on the button or while the menu / picker is open; library hotkeys and grid wheel scrolling are ignored while the menu is open.
- **Targets**:
  - When the card is not part of a multi-selection of 2+ items: one target (the card itself).
  - When the card is part of a multi-selection of 2+ items: two targets — `[this card, "N selected items"]`, starting on this card, switchable with the wheel (or target toggle in the picker). The group target shows folders that all selected items belong to, and their common rating if all share the same rating.
- **Actions**:
  - Single target: folder cell toggles membership with the picker's rules (Unsorted exclusive, leaving the last folder returns to Unsorted); rating cell ensures membership (never removes) and sets the rating; `+ New` creates a folder in that category and adds the item; `More…` opens the folder picker (category-filtered or all); `Remove from library` removes the item at once.
  - Group target: folder cell removes the folder from all if every item is in it (Unsorted cannot be removed; items left with no folder return to Unsorted), otherwise adds it to all; rating cell adds all to that folder and sets their rating; `Remove from library` removes all own items in the selection at once.
  - Pixiv bookmarks view (item not yet in own library): folder and rating cells add via `addFromArchive` (then `setRating` for rating); `Remove from library` is disabled. Items already in the own library behave like normal items.
  - Every change shows a library toast with Undo. Undo of a removal (`restoreItems`) puts the items back exactly as they were (snapshot, note, rating, `goneAt`, added time and folder memberships; folders deleted in the meantime are skipped, and an item left without a folder goes to Unsorted). Cached thumbnails of gone items are sent back with it, since they cannot be fetched again; other thumbnails are queued again. Items stashed again in the meantime are left alone.

## 8. Import and export

There are two units:

- **Library**: the whole library. Importing it **replaces** the current library.
- **Part**: one category (with its folders) or one folder. Importing it adds a new category, or a new folder under "No category".

There is no selection export.

### 8.1 Format

Plain export: `pixstash-YYYYMMDD-HHmm.json`. With thumbnails: `.zip` containing `pixstash.json`, `thumbs/{encodeURIComponent(itemKey)}.{ext}`, and (when the Pixiv bookmark archive is included) `pixiv-bookmarks/thumbs/{encodeURIComponent(illustId)}.{ext}`.

```json
{
  "format": "pixstash",
  "version": 2,
  "exportedAt": "2026-11-25T12:00:00Z",
  "scope": { "type": "all" },
  "categories": [],
  "folders": [],
  "items": [],
  "folderItems": [],
  "pixivBookmarks": {
    "ownerUserId": "12345",
    "records": []
  }
}
```

`scope.type` is `all`, `category` or `folder`.

- **all**: every library table, ids kept, Unsorted included. Optionally includes `pixivBookmarks` (`{ ownerUserId: string | null, records: PixivBookmark[] }`, records sorted by `bookmarkId` numeric descending then `illustId`). Scan progress and last-scan state are never exported.
- **category**: exactly one category, its folders, their items and memberships.
- **folder**: exactly one folder (never Unsorted) with `categoryId: null`, its items and memberships.
- The exporter asks every time whether to include thumbnails (zip) or not (json). For whole-library export, when the Pixiv bookmark archive has at least one record, an unchecked-by-default checkbox "Also export Pixiv bookmarks ({count})" lets the user include it (records only in json; records + archive thumbnails in zip). When checked and any archived bookmark is private, a hint near the password section recommends setting a password. The archive can be exported even when "Keep Pixiv bookmark info" is off.
- Entry points:
  - Settings → Backup: "Export library", "Import library", "Import category or folder".
  - The ⋯ menu of a category or a folder: "Export".
  - The sidebar: "Import category or folder".
- Downloads use an object URL and `<a download>`; no `downloads` permission.

### 8.2 Validation

- Validate `format` and `version`. Older versions are migrated; newer versions are rejected with a message.
- **Version history**: 1 = original; 2 = items may have `rating` (7.2), and `all`-scope files may include optional `pixivBookmarks`. Version 1 files are read as they are (no ratings). Every file is written as version 2, so a PixStash version without ratings rejects it with "newer version" instead of silently dropping the ratings: an old device's sync stops with `newerVersion` and overwrites nothing, an old subscriber keeps its last copy with an error status. Every device has to be updated to keep syncing.
- Invalid records are dropped and counted in the preview. For `all` scope, if `pixivBookmarks` is present, each record is validated (invalid records dropped and counted; duplicate `illustId` keeps the one with larger `lastSeenAt`; a malformed container is treated as absent and counted as invalid) and archive thumbnails in a zip are filtered to ids with a valid record. For `category` and `folder` scopes, `pixivBookmarks` is ignored.
- A file of the wrong unit is rejected with a hint to use the other import.

### 8.3 Library import (replace)

1. Show a prominent warning that everything in the library will be deleted and replaced (noting that the Pixiv bookmark archive is kept/merged), with current vs file counts and an "Export current library first" button. If the file includes `pixivBookmarks`, show the archive record count (and archive thumbnail count for zips), and warn if both the file's `ownerUserId` and the stored `pixivUserId` are known and differ (import is still allowed).
2. The replace button is enabled only after the user ticks "I understand".
3. In one transaction, clear every library table (`items`, `categories`, `folders`, `folderItems`, `thumbs`), then load the file as is (ids kept, so export → import is exact). Write zip library thumbnails when thumbnail caching is on. Never clear the Pixiv bookmark archive tables:
   - If `pixivBookmarks` is present, merge it in the same transaction: new `illustId`s are inserted; existing `illustId`s pick the record with larger `lastSeenAt` (local wins ties), set `firstSeenAt = min(local, incoming)`, and keep the winner's `deletedAt`/`removedAt`. Archive thumbnails from a zip are written when the incoming record won or when no local thumbnail row exists (not gated on the thumbnail-caching setting). Writes happen even when "Keep Pixiv bookmark info" is off, without changing the setting.
   - If `pixivBookmarks` is absent, the archive is untouched.
4. The background then broadcasts a full refresh and queues missing library thumbnails. If archive records were written while "Keep Pixiv bookmark info" is off, the summary shows a hint to turn it on in Settings.

### 8.4 Category / folder import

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

### 8.5 Password protection

Exports (8.1) and publications (13.5) can be protected with a password. A protected file is encrypted: without the password nothing inside can be read (no names, items, notes or thumbnails), only that it is a PixStash encrypted file and its size. Library sync (13.4) is never encrypted.

Module: `src/lib/backup/crypto.ts`, using WebCrypto only (no new dependency).

- **Container**: the plain file (the `.json` or `.zip` bytes exactly as 8.1) wrapped as
  - magic `PXSE` (4 bytes), version byte `1`, header length (uint32, big-endian), header (UTF-8 JSON), ciphertext;
  - header: `{ "kdf": "PBKDF2-SHA256", "iterations": 600000, "salt": "<base64, 16 bytes>", "iv": "<base64, 12 bytes>" }`;
  - cipher: AES-256-GCM with the key derived from the password with PBKDF2-SHA256, the salt and the iterations. The bytes before the ciphertext (magic to the end of the header) are the additional authenticated data, so a changed header fails to decrypt.
  - Every encryption uses a new random iv. A new password always gets a new random salt.
- **Reading** (`readBackupFile`): a file starting with the magic is decrypted first, then parsed exactly like a plain file. Without a password it fails with `passwordRequired`; when decryption fails (wrong password, damaged file) with `wrongPassword`. An unknown container version fails with `newerVersion`. A file can also be decrypted with a stored raw key instead of a password (13.6).
- **Password rules**: at least 1 character, no upper limit, compared exactly (no trimming). Where a password is set (export, publish) it is typed twice and must match. Every place that sets a password warns that **a forgotten password cannot be recovered**.
- **Export**: the export dialog (json or zip) has an optional "Protect with a password" switch with the two password fields. A protected export keeps the usual name with the `.pixstash` extension (`pixstash-YYYYMMDD-HHmm.pixstash`); file pickers also accept `.pixstash`. The password is not stored.
- **Import** (8.3, 8.4, 13.3): reading a protected file asks for the password in the same dialog (a password field and "Open"). A wrong password shows "Wrong password" and the user can try again. The password is not stored. The rest of the import is unchanged.
- Large files are encrypted and decrypted in memory in one piece; this is acceptable up to the 100 MB download limit (13.2).

## 9. Settings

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
| Thumbnail button: PixStash button or Pixiv heart (6.8) | PixStash button |
| Heart hold time (ms, 200–1000) | 350 |
| Show a stash author button next to the follow button | On |
| Radial menu hold time (ms, 80–500) | 150 |
| Blur R-18 in library | Off |
| Preview works on hover | On |
| Preview authors on hover | On |
| Show quick-action button on cards (7.4) | Off |
| Auto sync with Google Drive (13.4) | Off |
| Show subscriptions in All and search (13.6) | Off |
| Keep Pixiv bookmark info (14) | Off |

## 10. Internationalization

- All UI strings live in locale files `src/locales/{lang}.json`. Adding a language is adding one file.
- Shipped: `en`, `zh-TW`.
- Language is switchable at runtime on the library page; default follows `navigator.language`, fallback `en`. `chrome.i18n` is used only for the manifest name and description, because it cannot switch at runtime.
- The content script reads the same locale files and the same language setting.

## 11. Phases and acceptance criteria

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
5. **Polish**
   - Ugoira playback in the detail panel, `README.md` and `README.zh-TW.md`, store assets.
   - Store assets: extension icons (16, 32, 48, 128 px) in `src/public/icon/`, generated from `assets/icon.svg` by `npm run assets` (headless Chrome); a 440×280 small promo tile and the store listing text (English and Traditional Chinese) in `assets/store/`. Screenshots (1280×800) are taken by hand from a real library.
   - Sidebar makes categories and folders visually distinct.
6. **Cloud: import from a link** (13.3)
   - Pasting a public Google Drive link of a PixStash json or zip opens the library import or the category / folder import, exactly as a picked file would. No sign-in.
   - Clear messages for a link that is not a Drive file, not shared publicly, not found, too large or not a PixStash backup.
7. **Cloud: sign-in and library sync** (13.4)
   - Sign in with Google in Chrome and Edge; manual "Sync now"; first-sync choice; three-way merge; auto sync.
   - Test: two libraries that changed different things since the last sync both end up with both changes.
8. **Cloud: publish and subscribe** (13.5, 13.6)
   - Publish a category or folder (with or without notes), update it, stop publishing.
   - Subscribe from a link, see the owner's updates, copy as my own, unsubscribe without touching the own library.
9. **Pixiv bookmark archive** (14)
   - With the setting on, "Full scan" saves every public and private Pixiv bookmark (snapshot and thumbnail).
   - After a bookmarked work is deleted, the next scan keeps its record as deleted; Pixiv's bookmark page shows its thumbnail, title and author; the library's "Pixiv bookmarks" view lists it and can copy it to the own stash with its thumbnail.

## 12. Risks

- **PBD DOM changes** (`#previewWorkWrap`, image URL pattern). Mitigation: isolated adapter, runtime detection, a test page fixture.
- **Pixiv ajax changes or rate limits.** Mitigation: one fetch module, request queue with gap, partial snapshots with "needs refresh" flag.
- **Pixiv cookies from the service worker** may not be sent in some browser configurations. Fallback: run metadata fetches through an open pixiv.net tab's content script.
- **Pixiv heart markup** (`data-ga4-label="bookmark_button"`, 6.8) may change. Mitigation: heart mode is opt-in, and thumbnails where no heart is found fall back to the PixStash button.
- **Storage size** with thumbnail cache. Mitigation: `unlimitedStorage`, cache small thumbnails only (~20–60 KB), show usage in settings with a "clear cache" button.

## 13. Cloud (Google Drive)

Three features, delivered in phases 6–8:

- **Import from a link** (13.3): read a public PixStash file from Google Drive and import it like a picked file. No sign-in.
- **Library sync** (13.4): keep the own library in the user's Drive and merge changes between devices.
- **Publish and subscribe** (13.5, 13.6): share one category or folder as a public file; others subscribe to it and see its updates.

Google Drive is the only provider. Drive access lives behind one module (`src/lib/cloud/`) so another provider can be added later.

### 13.1 Google setup and configuration

- Reading public files (13.3, 13.6) needs **no Google Cloud project and no API key**; it uses Drive's direct download URL (13.2).
- Sign-in, sync and publishing (phases 7–8) need a Google Cloud project with the Drive API enabled and an OAuth client, created once by the developer (see `docs/google-cloud-setup.md`). The client id is a build-time value `WXT_GOOGLE_CLIENT_ID` in `.env.local` (not committed; `.env.example` is). Without it, the sign-in features are hidden.
- OAuth scope: **only `https://www.googleapis.com/auth/drive.file`**. It is a non-sensitive scope (no security assessment) and gives access only to files PixStash created. Broader Drive scopes are not used.
- Sign-in uses `chrome.identity.launchWebAuthFlow` (works in Chrome and Edge; `getAuthToken` does not work in Edge). The redirect URI is `https://{extension-id}.chromiumapp.org/`, so the extension id must be stable (manifest `key` in development and GitHub builds, the store id in store builds).

### 13.2 Drive access

- **Reading a public file** uses the direct download URL `https://drive.usercontent.google.com/download?id={id}&export=download&confirm=t` (`confirm=t` skips the virus-scan page of large files). It is not a documented API; all code that depends on it lives in `src/lib/cloud/drive.ts`. If Google changes it, the fallback is the Drive API with an API key.
- **Signed-in requests** (phases 7–8) go to `https://www.googleapis.com/drive/v3` (and `/upload/drive/v3`).
- Host permissions for both are optional and requested with `chrome.permissions.request` on the first action that needs them (a user gesture on the library page).
- Accepted link forms (a bare file id also works):
  - `https://drive.google.com/file/d/{id}/view?…`
  - `https://drive.google.com/open?id={id}`
  - `https://drive.google.com/uc?id={id}&…`
  - `https://drive.usercontent.google.com/download?id={id}&…`
  - An optional `resourcekey={key}` query parameter is passed on to the download URL.
- The download is sent without cookies (`credentials: 'omit'`) and without following redirects (`redirect: 'manual'`): a public file is served directly, a file that is not shared publicly redirects to the Google sign-in page. So only files that anyone with the link can open are accepted, whatever account the browser is signed in to.
- Errors are mapped to: `invalidLink`; `notFound` (404); `unavailable` (a redirect, or an HTML page instead of a file: not shared publicly, a Google Docs file, a quota page); `forbidden` (403); `rateLimited` (429); `tooLarge` (over 100 MB, by `Content-Length` or by the downloaded size); `network`. Anything that downloads but is not a PixStash backup gets the normal parse errors (8.2).
- The file name comes from `Content-Disposition`, falling back to `pixstash.json`.
- Files PixStash writes are plain JSON in the export format (8.1) without thumbnails. Thumbnails are fetched again from Pixiv by the normal thumbnail cache.

### 13.3 Import from a link

- Entry points: Settings → Backup "Import from link", and the sidebar import menu ("From file" / "From link").
- A dialog asks for the link and shows progress (checking the link, downloading).
- The downloaded file is routed by its `scope`: `all` opens the library import (8.3), `category` / `folder` opens the category / folder import (8.4). From there everything is the same as a picked file, including the replace warning and give-up-or-rename.
- Nothing is remembered about the link: this is a one-time import, not a subscription.

### 13.4 Library sync (phase 7)

Modules: `src/lib/cloud/auth.ts` (sign-in, tokens), `driveApi.ts` (signed-in Drive client), `merge.ts` (pure three-way merge), `sync.ts` (sync engine). Contracts in `src/lib/cloud/types.ts`. The sync engine runs in the background worker, which stays the only writer.

- **Sign-in**: Settings → Cloud "Sign in with Google". The click first requests the optional host permission `https://www.googleapis.com/*`, then runs `launchWebAuthFlow` (implicit flow, `response_type=token`, scope `drive.file`, `prompt=select_account`).
  - The access token and its expiry are kept in `chrome.storage.session` (gone when the browser closes). The account (`about.get`: e-mail, name) is kept in `chrome.storage.local`, so PixStash knows it is signed in.
  - An expired token is renewed silently (`interactive: false`, `prompt=none`, `login_hint` = the account e-mail). When that fails, sync stops with `authRequired` and Settings shows "Sign in again".
  - Sign out revokes the token (fire-and-forget), forgets the account and the sync state. Local data is kept.
- **Stable extension id**: development builds and the builds published on GitHub (`npm run build` / `npm run zip`) set a fixed manifest `key`, giving the id `faklnlahkkffdplfebfficecilaghgke`; its redirect URI must be registered on the OAuth client. The fixed id also keeps an unpacked install's data when it is replaced by a newer version. Store builds (`npm run zip:store`, `PIXSTASH_STORE_BUILD=1`) leave the key out and use the store ids, whose redirect URIs are registered as well.
- **Remote file**: `library.json` in a Drive folder `PixStash`, both created by PixStash; the file is tagged `appProperties: { pixstash: "library" }`. A device finds it with `files.list` on that tag (with `drive.file` PixStash sees only its own files).
- **Content**: an export file (8.1) of scope `all` without thumbnails. In phase 8 the file also has a top-level `cloud` object `{ publications: Publication[], subscriptions: SubscriptionRef[] }` (absent = both empty); they are merged like the other records, by `id`.
- **Sync state** (Dexie table `syncState`, one record `library`): `{ fileId, remoteVersion, base, syncedAt }`, where `base` is the content after the last successful sync.
- **Sync** (one at a time; a second request waits for the running one):
  1. No sync state yet (**first sync** on this device):
     - no remote file → upload the local library (create the file);
     - remote file, and the local library is empty → use the remote library;
     - remote file and a non-empty local library → stop with `needsChoice`. Settings asks: **Merge both** (recommended), **Use the cloud library** (replaces this device's library) or **Use this device's library** (replaces the cloud copy). "Merge both" merges with an empty base after giving same-named categories, and same-named folders in the same category, the local ids, so they combine instead of duplicating.
  2. Otherwise read the remote metadata. A missing or trashed remote file is treated as "no remote file": upload and create a new one.
  3. When the remote `version` equals the stored one and the local content equals the base, stop (up to date).
  4. Download the remote file when its version changed and validate it (8.2). An invalid file stops with `invalidRemote`, a newer version with `newerVersion`; nothing is overwritten.
  5. Three-way merge (below) of base, local and remote.
  6. When the merge differs from the local content: write it locally in one transaction (thumbnails of removed items deleted, the others kept), enforce the Unsorted rule, broadcast a full refresh, queue missing thumbnails.
  7. When the result differs from the remote content: re-read the remote version; if it changed since step 4, start over from step 2 (at most 3 times). Upload it.
  8. Store the result as the new base with the new remote version.
- **Three-way merge** (`mergeContent`), per record: items by `key`, categories and folders by `id`, memberships by `folderId + itemKey`.
  - Changed on one side only: take that side.
  - Added on both sides, or changed on both sides: merge field by field (top-level fields); a field changed on both sides to different values takes the **local** value.
  - Deleted on one side, unchanged on the other: delete.
  - Deleted on one side, changed on the other: **keep** the changed record.
  - After the merge, folders whose category is gone move to "no category", and memberships pointing to a missing folder or item are dropped. The Unsorted rule is enforced when the result is written.
- **UI**: Settings → Cloud (hidden when the build has no OAuth client id): signed out → a short explanation ("PixStash can only see files it creates in your Drive") and "Sign in with Google"; signed in → the account, "Sync now", the last sync time or the running / error state, the "Auto sync" switch, "Sign out". The first-sync choice is a dialog.
  - While signed in, the library toolbar also has a "Sync now" icon button next to Settings. It spins and is disabled while a sync runs; its errors are shown as toasts, because the toolbar has no status line.
- **Auto sync** (setting, off by default) uses `chrome.alarms`: a one-shot alarm 1 minute after the last local change (re-created on every change, so it acts as a debounce), a repeating alarm every 15 minutes, and a sync on browser start. Changes written by sync itself do not schedule a sync. Sync errors in auto sync are shown in Settings only, never as toasts on Pixiv.
- A library replace import (8.3) is an ordinary local change: the next sync uploads it (deleted records count as deleted).

### 13.5 Publish a category or folder (phase 8)

Module: `src/lib/cloud/publish.ts`. Records: `Publication` in `src/lib/cloud/types.ts`, Dexie table `publications` (key: Drive file id, index `sourceId`).

- **Entry points**: the ⋯ menu of a category or folder (not Unsorted). Not published: "Publish to cloud" (shown only when the build has sign-in; signed out, it explains that sign-in is needed and opens Settings → Cloud). Published: "Copy link", "Update cloud copy", "Stop publishing". Published categories and folders show a cloud mark in the sidebar.
- **Publish dialog**: warns that **anyone with the link can see the content, including R-18 works**, and has the options **"Include notes"** and **"Include ratings"** (both off by default). Publishing needs an explicit click on "Publish". On success the dialog shows the link with a Copy button.
- **Publishing** (background, `cloudPublish`):
  1. Build the part export (scope `category` / `folder`, 8.1) of the source. Without "Include notes", item `note` fields are removed; without "Include ratings", item `rating` fields are removed.
  2. `createPartFile`: write `{name}.json` (name sanitised: `/\:*?"<>|` and control characters replaced by `_`, at most 100 characters) to `PixStash/Published`, tagged `appProperties: { pixstash: "part" }`, then give it the permission "Anyone with the link: reader". If sharing fails, the file is deleted.
  3. Store `{ id: fileId, kind, sourceId, name, includeNotes, includeRatings, publishedAt, updatedAt, contentHash }`. `includeRatings` is optional (absent = off, for publications made before ratings); updates keep the stored choice. A source has at most one publication.
- **Content hash** (`partContentHash`): SHA-256 hex of `stableStringify` of the export without `exportedAt`. It decides whether an update is needed.
- **Update** (`cloudUpdatePublication`): rebuild the export; when its hash differs, replace the file content (`updateFile`: same file id, so the link never changes) and store the new hash, name and `updatedAt`. A publication whose source no longer exists fails with `sourceDeleted`.
- **Automatic update**: after every successful library sync (manual or automatic, 13.4), every publication whose source exists and whose hash changed is updated. Errors are recorded in the sync status, never as toasts.
- **Stop publishing** (`cloudUnpublish`): after a confirmation, delete the Drive file (a missing file is fine) and the record. Subscribers then see "Source no longer available" and keep their last copy.
- **Deleting a published category or folder**: the delete confirmation says it is published. The publication stays as "source deleted"; Settings → Cloud lists all publications (name, Copy link, Stop publishing), so it can still be stopped there.
- **Sync**: publications are part of the synced library content (13.4), so another signed-in device of the owner shows and updates them. All publish operations run in the same queue as library sync.
- **Password** (8.5): the publish dialog has an optional "Protect with a password" switch with the two password fields and the cannot-be-recovered warning.
  - The password can only be set when publishing. It cannot be added, changed or removed later: to change it, stop publishing and publish again (a new link).
  - On publish, a new salt is drawn and the AES key derived once. The publication stores `encryption: { salt, key }` (both base64; `key` is the raw 256-bit key, never the password). Every write of the file (publish, update, automatic update) encrypts the part export with that key, the stored salt in the header and a new iv. The content hash stays the hash of the plain export.
  - A protected publication is written as `pixstash.pixstash` instead of `{name}.json`, so its name does not show in the Drive file name.
  - `encryption` is part of the synced publication record, so the owner's other devices can update the file without the password. Library sync is not encrypted, so the key is stored in plain form in the owner's own `library.json` (readable only by PixStash and the owner).
  - The publication shows a lock mark next to the cloud mark in the sidebar and in the Settings → Cloud list.

### 13.6 Subscriptions (phase 8)

Module: `src/lib/cloud/subscriptions.ts`. Records: `Subscription` in `src/lib/cloud/types.ts`, Dexie table `subscriptions` (key: Drive file id, index `order`).

Subscriptions are **kept apart from the own library**. Subscribed content never becomes own items, folders or memberships, so the Unsorted rule, the own sync, thumbnail caching and Pixiv stashed markers ignore it.

- **Subscribe** (`subscribe`): the sidebar "Subscriptions" section → "+" → a dialog asking for the link (it first requests the Drive read permission, 13.2). No sign-in is needed. The file is downloaded and parsed like a link import (13.3); only `category` and `folder` files are accepted (`notPart` otherwise), and a file id that is already subscribed fails with `alreadySubscribed`.
- **Record**: `{ id: fileId, resourceKey?, kind, name, data (the parsed export file), contentHash (SHA-256 of the downloaded bytes), checkedAt, updatedAt, status, addedAt, order }`. `status` is `ok`, `pending` (synced from another device, not downloaded yet), `gone` (`notFound`, `unavailable`, `forbidden`: shown as "Source no longer available") or `error` (anything else). A failed or invalid download keeps the last good `data`.
- **Updates** (`checkSubscriptions`): when the library page opens, every 30 minutes (`chrome.alarms` `pixstash-subs-check`, created when there is at least one subscription) and from the ⋯ menu "Check for updates". Each subscription is downloaded; when the SHA-256 differs from `contentHash`, the file is parsed and replaces `data` and `name`. Without the Drive read permission, the automatic checks do nothing.
- **Sidebar**: a "Subscriptions" section below the own folders. A category subscription shows as a group (cloud mark, name, status) with its folders; a folder subscription as one row. Each subscription has a ⋯ menu: "Check for updates", "Copy as my own", "Copy link", "Unsubscribe".
- **View**: clicking a subscribed folder shows its items in the grid with the usual filters and sort. The view is read-only: no rename, reorder or drop onto it, no delete, remove from folder, refresh or note editing.
- **Items**: an item whose key is in the own library is shown as the own item. Other items are subscription items: the detail panel shows them read-only, labelled with the subscription name, and shows the publisher's note and rating (when included) labelled as such, read-only. The rating filter uses the rating shown: the own rating for own items, the publisher's for subscription items. Thumbnails of subscription items come straight from Pixiv; they are not cached.
- **Taking items**: selecting items in a subscription view and choosing "Add to folder", or dragging them onto an own folder, runs `addFromSubscriptions`: own keys only get the membership; other keys are copied from the subscription into the own library (without the publisher's note and rating, `addedAt` = now) and their thumbnails are queued. "Copy as my own" on a subscription opens the category / folder import (8.4) with its data.
- **Show subscriptions in All and search** (setting, off by default): when on, All, Users, Works and Images also list subscription items whose keys are not in the own library, so search and filters cover them.
- **Unsubscribe** (`unsubscribe`): after a confirmation, delete the record. The own library is never touched.
- **Sync**: only the list of subscriptions (`id`, `resourceKey`, `kind`, `name`, `addedAt`, `order`, `encryption`) is part of the synced library content; a subscription added by sync starts as `pending` and is downloaded by the next check, which runs right after such a sync.
- **Password** (8.5): when the downloaded file is protected, `subscribe` fails with `passwordRequired` and the dialog asks for the password (the same link stays filled in); "Subscribe" again sends the password. A wrong password fails with `wrongPassword` and nothing is stored.
  - On success the subscription stores `encryption: { salt, key }`: the header's salt and the raw key derived from the password. The password itself is not stored. The password is asked only once: every later check decrypts with the stored key, without asking.
  - `encryption` is synced with the subscription list, so the user's other devices download and decrypt it without asking.
  - A check whose file cannot be decrypted with the stored key (a different salt in the header, or decryption fails) keeps the last good `data` and sets `status: 'error'`. A protected subscription that receives a plain file accepts it and keeps its `encryption`.
  - A protected subscription shows a lock mark in the sidebar.

## 14. Pixiv bookmark archive

Pixiv keeps a bookmark of a deleted (or made private) work, but shows it as an empty card: no thumbnail, title or author. The **bookmark archive** keeps that information for the user's own Pixiv bookmarks, so it stays visible after a work is gone. It is off by default (setting "Keep Pixiv bookmark info", 9) and only reads Pixiv (`GET`), like everything else (1, non-goals).

Module: `src/lib/bookmarkArchive.ts`. Records live in their own Dexie tables (version 5), **apart from the own library**, like subscriptions (13.6): they are never items, folders or memberships, so the Unsorted rule, stashed markers, the thumbnail cache and cloud sync / publish ignore them. Whole-library export and import can optionally include and merge them (8).

### 14.1 Data

```ts
interface PixivBookmark {
  illustId: string         // primary key
  bookmarkId: string       // Pixiv's bookmarkData.id; grows with bookmark time
  private: boolean         // from rest=hide
  snapshot: WorkSnapshot   // as in 5; thumbUrl is the list thumbnail Pixiv returns
  firstSeenAt: number      // first scan that saved it
  lastSeenAt: number       // last scan that listed it (masked or not)
  deletedAt?: number       // first scan that found it masked; cleared if it comes back
  removedAt?: number       // a complete scan did not list it: no longer bookmarked on Pixiv
}

interface PixivBookmarkThumb { illustId: string; blob: Blob; mime: string; savedAt: number }
```

```
pixivBookmarks:      illustId, bookmarkId, snapshot.userId, lastSeenAt
pixivBookmarkThumbs: illustId
```

### 14.2 Own Pixiv user id

The bookmark API needs the signed-in user's id. While the setting is on, the content script reads it on every pixiv.net page (`user_id:'(\d+)'` in `document.head`, else the id in the `/users/{id}/bookmarks` link of the header menu) and stores it in `chrome.storage.local` as `pixivUserId` when it changed. A scan without a known id fails with `noUserId` ("Open pixiv.net while signed in, then scan again").

### 14.3 Scan

Started only by hand from Settings → "Pixiv bookmarks" (`archiveScan { mode, resume? }`). It runs in the background worker; one scan at a time. `archiveScan` replies immediately (`{ ok: true, started: true }`) once accepted, and the worker broadcasts `archiveScanDone` when it finishes while keeping the service worker alive with a periodic `getPlatformInfo()` ping. While a scan is active, the shared request queue enforces a minimum 1 s gap (`MIN_SCAN_GAP_MS = 1000`). There are two modes:

- **Full scan** (`mode: 'full'`, the default): steps 1–5 below.
- **Quick scan** (`mode: 'quick'`): Pixiv lists bookmarks newest first, so for each list it stops after the first page that holds a *known* work: one whose record exists (seen before this scan started) with the same `bookmarkId` (a work bookmarked again gets a new `bookmarkId`, so it counts as new). Every work on the pages it reads is handled as in step 2, so a deletion on those pages is still caught. Step 3 is skipped (no `removedAt`), and step 4 downloads thumbnails for queued and missing archived works. With an empty archive it reads everything, like a full scan without step 3.

1. For `rest=show` then `rest=hide`, request `https://www.pixiv.net/ajax/user/{pixivUserId}/illusts/bookmarks?tag=&offset={n}&limit=100&rest={rest}` page by page through the request queue (4), until `offset >= total` or a page has no works. Requests go out from the background with cookies; when that fails (other than 429/503), they run through an open pixiv.net tab's content script, as metadata refresh does (12). On HTTP 429 or 503, the shared request queue is paused for `Retry-After` (seconds or HTTP-date) or backoff (`30 s`, `60 s`, `120 s`), up to 3 retries; waiting respects Cancel. Exhausted retries stop with `rateLimited`; other errors (e.g. 403) stop immediately with `fetchFailed`.
2. For each work:
   - **Not masked** (`isMasked: false`): upsert the record with a fresh snapshot (from the list data: `title`, `userId`, `userName`, `tags`, `xRestrict`, `aiType`, `illustType`, `pageCount`, `width`, `height`, `createDate`, `url` as `thumbUrl`), `bookmarkId`, `private`, `lastSeenAt = now`; clear `deletedAt` and `removedAt`. Queue its thumbnail when there is none or `thumbUrl` changed.
   - **Masked** (`isMasked: true`): when a record exists, keep its snapshot and thumbnail, set `lastSeenAt = now`, set `deletedAt = now` if not set, clear `removedAt`. When there is none, nothing is saved; the work is counted as "deleted before it was archived".
3. Only when both lists were read to the end: records with `lastSeenAt` older than this scan's original start (`startedAt`) get `removedAt = now` (if not set). A cancelled or failed scan marks nothing removed.
4. Thumbnails download after the lists, through the same queue, from `i.pximg.net` (Referer rule, 3), resized like cached thumbs (`resizeThumb`), into `pixivBookmarkThumbs`. The queue is the union of works queued during this run (including changed `thumbUrl`) and all live (`deletedAt === undefined`) archived bookmarks missing a row in `pixivBookmarkThumbs`. HTTP 429 / 503 uses the same pause-and-retry rule (exhausted → `rateLimited`); other failures are skipped and retried by a later scan, except 10 consecutive thumbnail failures stop the scan with `fetchFailed`.
5. **Checkpoint and manual resume**: progress is saved in `chrome.storage.local` under `bookmarkArchiveProgress` (`{ userId, mode, startedAt, phase, rest, offset, counts, updatedAt }`) before the first request, after every list page, on switching to `thumbs`, and every 25 thumbnails. The checkpoint is removed only when a scan completes (`ok && complete`), on "Start over" / starting a fresh scan, or on "Delete archive". Scans never auto-resume on browser or extension startup. Resuming (`archiveScan { resume: true }`) requires the same `pixivUserId` (else `userMismatch`), reuses `startedAt` and `counts`, skips `show` when `rest === 'hide'`, overlaps one list page (`max(0, offset - 100)`), and skips the list and step 3 when `phase === 'thumbs'`.
6. Progress (`archiveProgress { phase: 'list' | 'thumbs', done, total }`) is broadcast to library pages; the settings section shows it with a Cancel button (`archiveCancel`). The result: saved, updated, newly deleted, deleted before archived, removed, thumbnails saved / failed. `lastScan { at, mode, complete, counts }` is kept in `chrome.storage.local`.

### 14.4 On Pixiv's bookmark page

While the setting is on, on the signed-in user's own bookmark pages (`/users/{pixivUserId}/bookmarks/artworks[/{tag}]`, with `?p=` and `?rest=hide`):

- The content script asks Pixiv for the same list the page shows (`offset = (p - 1) * 48`, `limit = 48`, same `tag` and `rest`). When the list has masked works, it asks the background (`getArchivedBookmarks { ids }`) for their records and thumbnails (as data URLs).
- Cards of masked works are the grid cards with no link to `/artworks/{id}`. They are paired in order with the masked works of the list. When the counts differ, nothing is filled (the page changed in between).
- A filled card shows the archived thumbnail, the title, and the author linked to `/users/{userId}`, plus a small "Deleted · kept by PixStash" label. Masked works with no record get nothing. Pixiv's own controls on the card (edit mode checkbox, remove bookmark) are left as they are.
- A `MutationObserver` refills after Pixiv re-renders or changes page.

### 14.5 Library page

- **Sidebar**: while the setting is on, a "Pixiv bookmarks" entry with the record count, below the subscriptions.
- **View**: the archive in the grid, newest bookmark first (`bookmarkId` descending, numeric), with the usual search (title / author / tags) and the type, AI and R-18 filters, plus a status filter (All / Deleted / No longer bookmarked) and a visibility filter (All / Public / Private). Cards show the archived thumbnail and a "Deleted" or "No longer bookmarked" badge. Double-click opens the work on Pixiv. The view is read-only: no rename, drop onto it, notes or refresh.
- **Detail panel**: the snapshot read-only, labelled "Pixiv bookmark", with first seen, last seen, deleted / removed dates. An archived work that is also in the own library is shown as the own item instead, as in subscription views.
- **Copy to my stash**: selecting archived works and "Add to folder", or dragging them onto an own folder, runs `addFromArchive`: own keys (`work:{illustId}`) only get the membership; other works are added as own work items with the archived snapshot (`addedAt` = now) and the archived thumbnail copied into `thumbs` (kept even though the work is gone; queued from Pixiv when there is no archived thumbnail and thumbnail caching is on).
- **Delete**: selected records can be deleted from the archive ("Delete from archive", with a confirmation), e.g. entries no longer bookmarked. It never touches Pixiv or the own library.

### 14.6 Settings section

Settings → "Pixiv bookmarks": the switch "Keep Pixiv bookmark info", the buttons "Full scan" and "Quick scan" (each with a hover tooltip that explains what it reads and what it can detect) / progress / Cancel, the last scan time, mode and result, counts (archived, deleted, no longer bookmarked), the storage used by archived thumbnails, and "Delete archive" (confirmation; clears both tables, `lastScan`, and any unfinished checkpoint). When an unfinished scan checkpoint exists and no scan is running, Settings shows "Last scan didn't finish" (with mode, start time, and stopped phase) and replaces "Full scan" / "Quick scan" with "Continue" (manual resume) and "Start over" (discard checkpoint and run that mode fresh). Turning the setting off hides the sidebar entry and the Pixiv page filling but keeps the data.
