// Pixiv page integration for the bookmark archive (docs/SPEC.md 14.2, 14.4).

import {
  BOOKMARK_PAGE_LIMIT,
  PIXIV_USER_ID_STORAGE_KEY,
  bookmarksListUrl,
  parseBookmarkListBody,
  type BookmarkRest,
  type PixivBookmarkWorkRaw,
} from '../lib/bookmarkArchive';
import { t } from '../lib/i18n';
import type { ArchivedBookmarkWithThumb } from '../lib/messages';
import { pixivAjaxGet } from '../lib/pixiv/ajax';

const STYLE_ATTR = 'data-pixstash-bookmark-archive';
const ARCHIVED_ATTR = 'data-pixstash-archived';
const CARD_OVERLAY_ATTR = 'data-pixstash-archived-card';
const MUTATION_DEBOUNCE_MS = 250;

const ARCHIVE_CSS = `
[${CARD_OVERLAY_ATTR}] {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
  padding: 6px;
  border-radius: 8px;
  border: 1px solid rgba(128, 128, 128, 0.25);
  background: rgba(128, 128, 128, 0.08);
  font: 400 12px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  box-sizing: border-box;
  max-width: 100%;
}
[${CARD_OVERLAY_ATTR}] .pixstash-archived-thumb {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
  border-radius: 6px;
  display: block;
}
[${CARD_OVERLAY_ATTR}] .pixstash-archived-title {
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[${CARD_OVERLAY_ATTR}] .pixstash-archived-author {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}
[${CARD_OVERLAY_ATTR}] .pixstash-archived-author a {
  color: inherit;
  text-decoration: none;
}
[${CARD_OVERLAY_ATTR}] .pixstash-archived-author a:hover {
  text-decoration: underline;
}
[${CARD_OVERLAY_ATTR}] .pixstash-archived-label {
  font-size: 11px;
  color: #0096fa;
  font-weight: 700;
}
`;

export interface BookmarkPageParams {
  userId: string;
  tag: string;
  page: number;
  offset: number;
  limit: number;
  rest: BookmarkRest;
}

const HEAD_USER_ID_RE = /user_id:'(\d+)'/;
const BOOKMARKS_HREF_RE = /\/users\/(\d+)\/bookmarks(?:\/|$|\?|#)/;
const BOOKMARK_PAGE_PATH_RE =
  /^(?:\/en)?\/users\/(\d+)\/bookmarks\/artworks(?:\/([^/?#]+))?\/?$/;

/**
 * Reads the signed-in Pixiv user's id from `document.head` (`user_id:'...'`),
 * falling back to a `/users/{id}/bookmarks` link in the header or document.
 */
export function detectOwnPixivUserId(doc: Document): string | null {
  const headHtml = doc.head?.innerHTML ?? '';
  const headMatch = HEAD_USER_ID_RE.exec(headHtml);
  if (headMatch?.[1]) {
    return headMatch[1];
  }

  const headerLinks = doc.querySelectorAll<HTMLAnchorElement>(
    'header a[href*="/bookmarks"]',
  );
  for (const link of headerLinks) {
    const href = link.getAttribute('href') ?? '';
    const match = BOOKMARKS_HREF_RE.exec(href);
    if (match?.[1]) return match[1];
  }

  const anyLinks = doc.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/users/"][href*="/bookmarks"]',
  );
  for (const link of anyLinks) {
    const href = link.getAttribute('href') ?? '';
    const match = BOOKMARKS_HREF_RE.exec(href);
    if (match?.[1]) return match[1];
  }

  return null;
}

/**
 * Parses a Pixiv bookmark page URL when it belongs to `ownUserId`.
 * Returns null on other pages or other users' bookmark pages.
 */
export function parseBookmarkPageUrl(
  loc: { pathname: string; search: string },
  ownUserId: string,
): BookmarkPageParams | null {
  if (!ownUserId) return null;
  const match = BOOKMARK_PAGE_PATH_RE.exec(loc.pathname);
  if (!match || match[1] !== ownUserId) {
    return null;
  }

  let tag = '';
  if (match[2]) {
    try {
      tag = decodeURIComponent(match[2]);
    } catch {
      tag = match[2];
    }
  }

  const params = new URLSearchParams(loc.search);
  const parsedPage = Number.parseInt(params.get('p') ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const rest: BookmarkRest = params.get('rest') === 'hide' ? 'hide' : 'show';

  return {
    userId: ownUserId,
    tag,
    page,
    offset: (page - 1) * BOOKMARK_PAGE_LIMIT,
    limit: BOOKMARK_PAGE_LIMIT,
    rest,
  };
}

function directLiChildren(ul: Element): HTMLElement[] {
  const result: HTMLElement[] = [];
  for (const child of Array.from(ul.children)) {
    if (child.tagName === 'LI' && child instanceof HTMLElement) {
      result.push(child);
    }
  }
  return result;
}

function isInChromeArea(el: Element): boolean {
  return el.closest('header, nav, footer, aside') !== null;
}

/**
 * Finds the masked (deleted) artwork cards in Pixiv's bookmark grid:
 * grid `li` cards with no `a[href*="/artworks/"]`.
 */
export function findMaskedBookmarkCards(root: ParentNode): HTMLElement[] {
  let gridUl: Element | null = null;

  if (root instanceof Element && root.tagName === 'UL') {
    gridUl = root;
  } else {
    const lists = Array.from(root.querySelectorAll('ul')).filter(
      (ul) => !isInChromeArea(ul),
    );

    // Prefer a <ul> that contains artwork links (the bookmark grid).
    let bestWithArtworks: { ul: Element; count: number } | null = null;
    for (const ul of lists) {
      const items = directLiChildren(ul);
      if (items.length === 0) continue;
      const hasArtworkLink = items.some(
        (li) => li.querySelector('a[href*="/artworks/"]') !== null,
      );
      if (hasArtworkLink) {
        if (!bestWithArtworks || items.length > bestWithArtworks.count) {
          bestWithArtworks = { ul, count: items.length };
        }
      }
    }

    if (bestWithArtworks) {
      gridUl = bestWithArtworks.ul;
    } else {
      // Fallback when every card on the page is masked: pick the largest grid-like <ul>
      // inside <section> or <main> whose <li> items contain controls or images.
      let bestMaskedOnly: { ul: Element; count: number } | null = null;
      for (const ul of lists) {
        if (!ul.closest('section, main')) continue;
        const items = directLiChildren(ul);
        if (items.length === 0) continue;
        const looksLikeCardGrid = items.some(
          (li) =>
            li.querySelector('button, input[type="checkbox"], svg, img') !==
            null,
        );
        if (looksLikeCardGrid) {
          if (!bestMaskedOnly || items.length > bestMaskedOnly.count) {
            bestMaskedOnly = { ul, count: items.length };
          }
        }
      }
      gridUl = bestMaskedOnly?.ul ?? null;
    }
  }

  if (!gridUl) return [];

  return directLiChildren(gridUl).filter(
    (li) => li.querySelector('a[href*="/artworks/"]') === null,
  );
}

/**
 * Pairs masked DOM cards in order with the masked works from Pixiv's ajax list.
 * Returns `null` when the counts differ (page changed in between), so callers
 * skip filling.
 */
export function pairMaskedCards<T>(
  cards: HTMLElement[],
  maskedWorks: T[],
): Array<{ card: HTMLElement; work: T }> | null {
  if (cards.length === 0 && maskedWorks.length === 0) {
    return [];
  }
  if (cards.length !== maskedWorks.length) {
    return null;
  }
  return cards.map((card, i) => ({ card, work: maskedWorks[i]! }));
}

/**
 * Fills one masked bookmark card with the archived thumbnail, title, author link,
 * and "Deleted · kept by PixStash" label. Idempotent: does nothing if already filled.
 */
export function fillMaskedCard(
  card: HTMLElement,
  entry: ArchivedBookmarkWithThumb,
  doc: Document = document,
): boolean {
  if (card.hasAttribute(ARCHIVED_ATTR)) {
    return false;
  }

  const { record, thumbDataUrl } = entry;
  const { snapshot } = record;
  card.setAttribute(ARCHIVED_ATTR, record.illustId);

  const box = doc.createElement('div');
  box.setAttribute(CARD_OVERLAY_ATTR, record.illustId);

  if (thumbDataUrl) {
    const img = doc.createElement('img');
    img.className = 'pixstash-archived-thumb';
    img.src = thumbDataUrl;
    img.alt = snapshot.title || t('untitled');
    box.appendChild(img);
  }

  const titleEl = doc.createElement('div');
  titleEl.className = 'pixstash-archived-title';
  titleEl.textContent = snapshot.title || t('untitled');
  titleEl.title = snapshot.title || t('untitled');
  box.appendChild(titleEl);

  const authorEl = doc.createElement('div');
  authorEl.className = 'pixstash-archived-author';
  const authorName = snapshot.userName || t('unknownUser');
  if (snapshot.userId) {
    const link = doc.createElement('a');
    link.href = `/users/${encodeURIComponent(snapshot.userId)}`;
    link.textContent = authorName;
    authorEl.appendChild(link);
  } else {
    const span = doc.createElement('span');
    span.textContent = authorName;
    authorEl.appendChild(span);
  }
  box.appendChild(authorEl);

  const labelEl = doc.createElement('div');
  labelEl.className = 'pixstash-archived-label';
  labelEl.textContent = t('archive.deletedLabel');
  box.appendChild(labelEl);

  card.appendChild(box);
  return true;
}

export interface BookmarkArchiveControllerDeps {
  getArchivedBookmarks: (
    ids: string[],
  ) => Promise<Record<string, ArchivedBookmarkWithThumb>>;
  fetchBookmarkList?: (url: string) => Promise<PixivBookmarkWorkRaw[]>;
  getStoredUserId?: () => Promise<string | null>;
  setStoredUserId?: (userId: string) => Promise<void>;
  doc?: Document;
  win?: Window;
}

export interface BookmarkArchiveController {
  setEnabled: (enabled: boolean) => void;
  refresh: () => void;
  dispose: () => void;
}

export function createBookmarkArchiveController(
  deps: BookmarkArchiveControllerDeps,
): BookmarkArchiveController {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const fetchList =
    deps.fetchBookmarkList ??
    (async (url: string) => {
      const body = await pixivAjaxGet(url, fetch);
      return parseBookmarkListBody(body).works;
    });
  const getStoredUserId =
    deps.getStoredUserId ??
    (async () => {
      const stored = await browser.storage.local.get(PIXIV_USER_ID_STORAGE_KEY);
      const val = stored[PIXIV_USER_ID_STORAGE_KEY];
      return typeof val === 'string' && /^\d+$/.test(val) ? val : null;
    });
  const setStoredUserId =
    deps.setStoredUserId ??
    (async (userId: string) => {
      await browser.storage.local.set({ [PIXIV_USER_ID_STORAGE_KEY]: userId });
    });

  let enabled = false;
  let observer: MutationObserver | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cachedOwnUserId: string | null = null;
  let lastHref = '';
  let listCache: { url: string; maskedWorks: PixivBookmarkWorkRaw[] } | null =
    null;
  let inFlight = false;
  let pendingRetry = false;
  let generation = 0;

  const ensureStyle = () => {
    if (doc.querySelector(`style[${STYLE_ATTR}]`)) return;
    const style = doc.createElement('style');
    style.setAttribute(STYLE_ATTR, '');
    style.textContent = ARCHIVE_CSS;
    (doc.head ?? doc.documentElement).appendChild(style);
  };

  const removeStyle = () => {
    doc.querySelector(`style[${STYLE_ATTR}]`)?.remove();
  };

  const clearInjected = () => {
    for (const overlay of Array.from(
      doc.querySelectorAll(`[${CARD_OVERLAY_ATTR}]`),
    )) {
      overlay.remove();
    }
    for (const card of Array.from(doc.querySelectorAll(`[${ARCHIVED_ATTR}]`))) {
      card.removeAttribute(ARCHIVED_ATTR);
    }
  };

  const syncUserId = async (): Promise<string | null> => {
    const detected = detectOwnPixivUserId(doc);
    if (detected) {
      if (detected !== cachedOwnUserId) {
        const stored = await getStoredUserId().catch(() => null);
        cachedOwnUserId = detected;
        if (stored !== detected) {
          await setStoredUserId(detected).catch(() => {});
        }
      }
      return detected;
    }
    if (!cachedOwnUserId) {
      cachedOwnUserId = await getStoredUserId().catch(() => null);
    }
    return cachedOwnUserId;
  };

  const runPass = async () => {
    if (!enabled) return;
    if (inFlight) {
      pendingRetry = true;
      return;
    }

    const myGen = generation;
    inFlight = true;
    pendingRetry = false;

    try {
      const ownUserId = await syncUserId();
      if (!enabled || myGen !== generation || !ownUserId) return;

      const currentHref = win.location.href;
      if (currentHref !== lastHref) {
        lastHref = currentHref;
        listCache = null;
      }

      const pageParams = parseBookmarkPageUrl(win.location, ownUserId);
      if (!pageParams) return;

      const cards = findMaskedBookmarkCards(doc);
      if (cards.length === 0) return;

      // If all masked cards are already filled, skip work.
      if (cards.every((c) => c.hasAttribute(ARCHIVED_ATTR))) {
        return;
      }

      const ajaxUrl = bookmarksListUrl(
        pageParams.userId,
        pageParams.rest,
        pageParams.offset,
        pageParams.limit,
        pageParams.tag,
      );

      let maskedWorks: PixivBookmarkWorkRaw[];
      if (listCache && listCache.url === ajaxUrl) {
        maskedWorks = listCache.maskedWorks;
      } else {
        const works = await fetchList(ajaxUrl);
        if (!enabled || myGen !== generation) return;
        if (win.location.href !== currentHref) return;
        maskedWorks = works.filter((w) => w.isMasked === true);
        listCache = { url: ajaxUrl, maskedWorks };
      }

      const currentCards = findMaskedBookmarkCards(doc);
      const pairs = pairMaskedCards(currentCards, maskedWorks);
      if (!pairs || pairs.length === 0) return;

      const idsToFetch: string[] = [];
      for (const { card, work } of pairs) {
        if (card.hasAttribute(ARCHIVED_ATTR)) continue;
        const id =
          work.id !== undefined && work.id !== null ? String(work.id) : '';
        if (id) idsToFetch.push(id);
      }
      if (idsToFetch.length === 0) return;

      const archived = await deps.getArchivedBookmarks(idsToFetch);
      if (!enabled || myGen !== generation) return;
      if (win.location.href !== currentHref) return;

      // Re-verify DOM cards match after async fetch.
      const finalCards = findMaskedBookmarkCards(doc);
      const finalPairs = pairMaskedCards(finalCards, maskedWorks);
      if (!finalPairs) return;

      for (const { card, work } of finalPairs) {
        const id =
          work.id !== undefined && work.id !== null ? String(work.id) : '';
        if (!id) continue;
        const entry = archived[id];
        if (entry) {
          fillMaskedCard(card, entry, doc);
        }
      }
    } catch {
      // Silent: bookmark page filling is best-effort.
    } finally {
      inFlight = false;
      if (pendingRetry && enabled && myGen === generation) {
        pendingRetry = false;
        schedulePass();
      }
    }
  };

  const schedulePass = () => {
    if (!enabled) return;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void runPass();
    }, MUTATION_DEBOUNCE_MS);
  };

  const onPopState = () => {
    listCache = null;
    schedulePass();
  };

  const start = () => {
    ensureStyle();
    lastHref = win.location.href;
    listCache = null;
    if (!observer && doc.body) {
      observer = new MutationObserver(() => {
        if (win.location.href !== lastHref) {
          lastHref = win.location.href;
          listCache = null;
        }
        schedulePass();
      });
      observer.observe(doc.body, { childList: true, subtree: true });
    }
    win.addEventListener('popstate', onPopState);
    void runPass();
  };

  const stop = () => {
    generation += 1;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    observer?.disconnect();
    observer = null;
    win.removeEventListener('popstate', onPopState);
    listCache = null;
    pendingRetry = false;
    clearInjected();
    removeStyle();
  };

  return {
    setEnabled(next: boolean) {
      if (next === enabled) return;
      enabled = next;
      if (enabled) {
        start();
      } else {
        stop();
      }
    },
    refresh() {
      if (!enabled) return;
      void runPass();
    },
    dispose() {
      enabled = false;
      stop();
    },
  };
}
