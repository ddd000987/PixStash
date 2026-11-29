import type { DbChangedMessage, WorkStashState } from '../lib/messages';
import { parseArtworkIdFromHref } from '../lib/pixiv/parse';
import { isInsidePbdPreview } from './pbd';

const COALESCE_MS = 50;
const CHUNK_SIZE = 500;
const MUTATION_DEBOUNCE_MS = 250;

const MARKER_ATTR = 'data-pixstash-marker';
const POS_ATTR = 'data-pixstash-pos';
const STYLE_ATTR = 'data-pixstash-markers';

const MARKER_CSS = `
a[${MARKER_ATTR}]::after {
  content: attr(${MARKER_ATTR});
  position: absolute;
  top: 4px;
  left: 4px;
  z-index: 2;
  padding: 1px 6px;
  border-radius: 9px;
  font: 600 11px/16px system-ui, sans-serif;
  color: #fff;
  background: rgba(0, 150, 250, 0.9);
  pointer-events: none;
}
a[${POS_ATTR}] {
  position: relative;
}
`;

export type FetchStatesFn = (
  ids: string[],
) => Promise<Record<string, WorkStashState>>;

export interface StashStateStore {
  get: (id: string) => WorkStashState | null | undefined;
  request: (ids: Iterable<string>) => void;
  invalidate: (ids?: Iterable<string>) => void;
  subscribe: (cb: () => void) => () => void;
}

export function createStashStateStore(
  fetchStates: FetchStatesFn,
): StashStateStore {
  const cache = new Map<string, WorkStashState | null>();
  const pending = new Set<string>();
  const inFlight = new Set<string>();
  const subscribers = new Set<() => void>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  const invalidatedDuringFlight = new Set<string>();

  const notify = () => {
    for (const cb of subscribers) {
      cb();
    }
  };

  const flush = () => {
    flushTimer = null;
    if (pending.size === 0) return;

    const batch = [...pending];
    pending.clear();

    for (let i = 0; i < batch.length; i += CHUNK_SIZE) {
      const chunk = batch.slice(i, i + CHUNK_SIZE);
      const startGen = generation;
      for (const id of chunk) {
        inFlight.add(id);
        invalidatedDuringFlight.delete(id);
      }

      void fetchStates(chunk)
        .then((states) => {
          let changed = false;
          const discarded: string[] = [];
          for (const id of chunk) {
            inFlight.delete(id);
            if (generation !== startGen || invalidatedDuringFlight.has(id)) {
              invalidatedDuringFlight.delete(id);
              discarded.push(id);
              continue;
            }
            cache.set(id, states[id] ?? null);
            changed = true;
          }
          if (discarded.length > 0) {
            request(discarded);
          }
          if (changed) {
            notify();
          }
        })
        .catch(() => {
          for (const id of chunk) {
            inFlight.delete(id);
            invalidatedDuringFlight.delete(id);
          }
        });
    }
  };

  const request = (ids: Iterable<string>) => {
    let added = false;
    for (const id of ids) {
      if (!id) continue;
      if (cache.has(id) || pending.has(id) || inFlight.has(id)) continue;
      pending.add(id);
      added = true;
    }
    if (added && flushTimer === null) {
      flushTimer = setTimeout(flush, COALESCE_MS);
    }
  };

  const invalidate = (ids?: Iterable<string>) => {
    if (!ids) {
      generation += 1;
      cache.clear();
      pending.clear();
      invalidatedDuringFlight.clear();
      notify();
      return;
    }

    let changed = false;
    for (const id of ids) {
      if (cache.delete(id)) changed = true;
      if (inFlight.has(id)) {
        invalidatedDuringFlight.add(id);
        changed = true;
      }
    }
    if (changed) {
      notify();
    }
  };

  const subscribe = (cb: () => void): (() => void) => {
    subscribers.add(cb);
    return () => {
      subscribers.delete(cb);
    };
  };

  return {
    get: (id: string) => cache.get(id),
    request,
    invalidate,
    subscribe,
  };
}

export function markerText(
  state: WorkStashState | null | undefined,
): string | null {
  if (!state) return null;
  const hasWork = state.work;
  const pageCount = state.pages.length;
  if (!hasWork && pageCount === 0) return null;

  const pagesLabel =
    state.pageCount > 0 ? `${pageCount}/${state.pageCount}` : `${pageCount}`;

  if (hasWork && pageCount === 0) return '★';
  if (!hasWork && pageCount > 0) return pagesLabel;
  return `★ ${pagesLabel}`;
}

export function extractIllustIdsFromKeys(keys: string[]): string[] {
  const ids = new Set<string>();
  for (const key of keys) {
    if (key.startsWith('work:')) {
      const id = key.slice('work:'.length);
      if (id) ids.add(id);
    } else if (key.startsWith('image:')) {
      const rest = key.slice('image:'.length);
      const colon = rest.indexOf(':');
      const id = colon >= 0 ? rest.slice(0, colon) : rest;
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

export interface MarkersController {
  setEnabled: (enabled: boolean) => void;
  handleDbChanged: (msg: DbChangedMessage) => void;
  dispose: () => void;
}

/**
 * Whether the link can be made `position: relative` to hold the marker
 * without changing the page. It cannot when an absolutely positioned
 * descendant (often the cover image) is laid out against an ancestor above
 * the link: the link would become its containing block, and an inline link
 * wrapping blocks has a zero-size box, so the image would collapse. In that
 * case the marker anchors to that same ancestor, which is the thumbnail box.
 */
export function canPositionLink(link: HTMLElement, view: Window): boolean {
  const style = view.getComputedStyle(link);
  if (style.position !== 'static' || style.display === 'contents') {
    return false;
  }
  for (const el of link.querySelectorAll<HTMLElement>('*')) {
    if (view.getComputedStyle(el).position !== 'absolute') continue;
    const container = el.offsetParent;
    if (!container || !link.contains(container)) return false;
  }
  return true;
}

export function createMarkersController(
  store: StashStateStore,
  doc: Document = document,
): MarkersController {
  let enabled = false;
  let observer: MutationObserver | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let styleEl: HTMLStyleElement | null = null;
  let unsubscribeStore: (() => void) | null = null;
  /** Work id each marked link was last marked for. */
  const markedIds = new WeakMap<Element, string>();
  /** Links that must stay static; their marker anchors to an ancestor. */
  const unpositionable = new WeakSet<Element>();

  const view = doc.defaultView ?? window;

  const ensureStyle = () => {
    if (styleEl && styleEl.isConnected) return;
    const existing = doc.head?.querySelector<HTMLStyleElement>(
      `style[${STYLE_ATTR}]`,
    );
    if (existing) {
      styleEl = existing;
      return;
    }
    const el = doc.createElement('style');
    el.setAttribute(STYLE_ATTR, '');
    el.textContent = MARKER_CSS;
    doc.head?.appendChild(el);
    styleEl = el;
  };

  const removeStyle = () => {
    styleEl?.remove();
    styleEl = null;
  };

  const clearAllMarkers = () => {
    const marked = doc.querySelectorAll(`[${MARKER_ATTR}], [${POS_ATTR}]`);
    for (const el of marked) {
      el.removeAttribute(MARKER_ATTR);
      el.removeAttribute(POS_ATTR);
    }
  };

  const scan = () => {
    if (!enabled) return;
    const links = doc.querySelectorAll<HTMLAnchorElement>('a[href]');
    const unknownIds = new Set<string>();

    for (const link of links) {
      if (isInsidePbdPreview(link) || link.closest('[data-pixstash-host]')) {
        continue;
      }

      const href = link.getAttribute('href');
      const illustId = href ? parseArtworkIdFromHref(href) : null;
      if (!illustId || !link.querySelector('img')) {
        if (link.hasAttribute(MARKER_ATTR)) {
          link.removeAttribute(MARKER_ATTR);
          link.removeAttribute(POS_ATTR);
        }
        continue;
      }

      const state = store.get(illustId);
      if (state === undefined) {
        unknownIds.add(illustId);
        // Keep the old marker while this work is re-fetched (avoids flicker
        // after dbChanged); drop it if the link now points at another work.
        if (markedIds.get(link) !== illustId && link.hasAttribute(MARKER_ATTR)) {
          link.removeAttribute(MARKER_ATTR);
          link.removeAttribute(POS_ATTR);
        }
        continue;
      }

      const text = markerText(state);
      if (text === null) {
        if (link.hasAttribute(MARKER_ATTR)) {
          link.removeAttribute(MARKER_ATTR);
          link.removeAttribute(POS_ATTR);
        }
      } else {
        if (link.getAttribute(MARKER_ATTR) !== text) {
          link.setAttribute(MARKER_ATTR, text);
        }
        markedIds.set(link, illustId);
        if (
          !link.hasAttribute(POS_ATTR) &&
          !unpositionable.has(link)
        ) {
          if (canPositionLink(link, view)) {
            link.setAttribute(POS_ATTR, '');
          } else {
            unpositionable.add(link);
          }
        }
      }
    }

    if (unknownIds.size > 0) {
      store.request(unknownIds);
    }
  };

  const scheduleScan = () => {
    if (!enabled) return;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      scan();
    }, MUTATION_DEBOUNCE_MS);
  };

  const start = () => {
    ensureStyle();
    if (!unsubscribeStore) {
      unsubscribeStore = store.subscribe(() => {
        if (enabled) scan();
      });
    }
    if (!observer && doc.body) {
      observer = new MutationObserver(scheduleScan);
      observer.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['href'],
      });
    }
    scan();
  };

  const stop = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    observer?.disconnect();
    observer = null;
    unsubscribeStore?.();
    unsubscribeStore = null;
    clearAllMarkers();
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
    handleDbChanged(msg: DbChangedMessage) {
      if (msg.all) {
        store.invalidate();
        if (enabled) scan();
        return;
      }
      if (msg.keys.length === 0 && msg.foldersChanged) return;
      const ids = extractIllustIdsFromKeys(msg.keys);
      if (ids.length === 0) return;
      store.invalidate(ids);
      if (enabled) {
        scan();
      }
    },
    dispose() {
      enabled = false;
      stop();
    },
  };
}
