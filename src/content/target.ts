import {
  parseArtworkIdFromHref,
  parseArtworkIdFromPath,
  parseImageUrl,
} from '../lib/pixiv/parse';

export type Target = { kind: 'work'; illustId: string };

const PBD_PREVIEW_SELECTOR = '#previewWorkWrap';

const MAX_ANCESTOR_DEPTH = 4;

export function resolveTarget(
  hovered: Element | null,
  pathnameOrLocation: string | Pick<Location, 'pathname'>,
): Target | null {
  // The hovered element may have been removed by Pixiv's SPA navigation.
  if (hovered && !hovered.isConnected) hovered = null;

  if (hovered) {
    // PBD's preview overlay sits on top of the thumbnail and has no artwork
    // link; read the work id from its image instead of walking up to <body>.
    // (Phase 2 replaces this with the full PBD adapter.)
    const pbdWrap = hovered.closest(PBD_PREVIEW_SELECTOR);
    if (pbdWrap) {
      const img = pbdWrap.querySelector('img');
      const parsed = img ? parseImageUrl(img.src) : null;
      return parsed ? { kind: 'work', illustId: parsed.illustId } : null;
    }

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

  const pathname =
    typeof pathnameOrLocation === 'string'
      ? pathnameOrLocation
      : pathnameOrLocation.pathname;
  const pageId = parseArtworkIdFromPath(pathname);
  if (pageId) return { kind: 'work', illustId: pageId };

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
