import {
  parseArtworkIdFromHref,
  parseArtworkIdFromPath,
  parseImageUrl,
  parseUserIdFromHref,
  parseUserIdFromPath,
} from '../lib/pixiv/parse';
import { isInsidePbdPreview, readPbdPreview } from './pbd';

export type Target =
  | { kind: 'image'; illustId: string; page: number; pageless: boolean }
  | { kind: 'work'; illustId: string }
  | { kind: 'user'; userId: string };

export interface ResolveTargetOptions {
  forUser?: boolean;
  doc?: Document;
}

const MAX_ANCESTOR_DEPTH = 4;

export function resolveTarget(
  hovered: Element | null,
  pathnameOrLocation: string | Pick<Location, 'pathname'>,
  opts: ResolveTargetOptions = {},
): Target | null {
  const doc = opts.doc ?? hovered?.ownerDocument ?? document;

  // 1. Visible PBD preview always takes priority regardless of hovered element.
  const pbd = readPbdPreview(doc);
  if (pbd) {
    return {
      kind: 'image',
      illustId: pbd.illustId,
      page: pbd.page,
      pageless: pbd.pageless,
    };
  }

  // The hovered element may have been removed by Pixiv's SPA navigation.
  if (hovered && !hovered.isConnected) hovered = null;

  const pathname =
    typeof pathnameOrLocation === 'string'
      ? pathnameOrLocation
      : pathnameOrLocation.pathname;
  const pageArtworkId = parseArtworkIdFromPath(pathname);

  // 2. If hovered is inside #previewWorkWrap but step 1 failed, skip straight to step 6.
  if (hovered && !isInsidePbdPreview(hovered)) {
    // 3. When resolving for a user action, check hovered user link first.
    if (opts.forUser) {
      const closestLink = hovered.closest('a[href]');
      if (closestLink) {
        const href = closestLink.getAttribute('href');
        if (href) {
          const userId = parseUserIdFromHref(href);
          if (userId) return { kind: 'user', userId };
        }
      }
    }

    // 4. Hovered image on an artwork page matching the current page's illustId.
    if (pageArtworkId) {
      const candidateImg =
        hovered.closest('img') ??
        hovered.closest('a[href*="i.pximg.net"]')?.querySelector('img') ??
        null;
      if (candidateImg) {
        const rawSrc =
          candidateImg.getAttribute('src') || candidateImg.src || '';
        const parsed = parseImageUrl(rawSrc);
        if (parsed && parsed.illustId === pageArtworkId) {
          return {
            kind: 'image',
            illustId: parsed.illustId,
            page: parsed.page,
            pageless: parsed.pageless,
          };
        }
      }
    }

    // 5. Closest artwork link or ancestor walk for a unique artwork link.
    const closestLink = hovered.closest('a[href]');
    if (closestLink) {
      const href = closestLink.getAttribute('href');
      if (href) {
        const id = parseArtworkIdFromHref(href);
        if (id) return { kind: 'work', illustId: id };
      }
    }

    let cur: Element | null = hovered;
    for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
      cur = cur.parentElement;
      if (!cur) break;

      const ids = new Set<string>();
      const links = cur.querySelectorAll('a[href]');
      for (const link of links) {
        const href = link.getAttribute('href');
        if (!href) continue;
        const id = parseArtworkIdFromHref(href);
        if (id) {
          ids.add(id);
          if (ids.size > 1) break;
        }
      }

      if (ids.size === 1) {
        const [onlyId] = ids;
        if (onlyId) return { kind: 'work', illustId: onlyId };
      }
      if (ids.size > 1) {
        // Container holds multiple artworks (e.g. a grid/list); stop walking.
        break;
      }
    }
  }

  // 6. Current page fallback.
  if (pageArtworkId) return { kind: 'work', illustId: pageArtworkId };

  if (opts.forUser) {
    const pageUserId = parseUserIdFromPath(pathname);
    if (pageUserId) return { kind: 'user', userId: pageUserId };
  }

  return null;
}

export interface HoverTracker {
  getHovered: () => Element | null;
  dispose: () => void;
}

export function createHoverTracker(doc: Document = document): HoverTracker {
  let hovered: Element | null = null;

  const onPointerOver = (ev: PointerEvent) => {
    hovered = ev.target instanceof Element ? ev.target : null;
  };

  doc.addEventListener('pointerover', onPointerOver, true);

  return {
    getHovered: () => hovered,
    dispose: () => {
      doc.removeEventListener('pointerover', onPointerOver, true);
      hovered = null;
    },
  };
}
