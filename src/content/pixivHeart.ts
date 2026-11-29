import { parseArtworkIdFromHref } from '../lib/pixiv/parse';

const HEART_SELECTOR = '[data-ga4-label="bookmark_button"]';
const ENTITY_ILLUST_RE = /^illust\/(\d+)$/;
const MAX_ANCESTOR_DEPTH = 4;

export interface PixivHeartHit {
  button: HTMLElement;
  illustId: string;
}

function resolveHeartButton(marker: HTMLElement): HTMLElement | null {
  if (marker.tagName.toLowerCase() === 'button') return marker;
  const buttons = marker.querySelectorAll<HTMLElement>('button');
  return buttons.length === 1 ? (buttons[0] ?? null) : null;
}

function collectArtworkIds(container: Element): Set<string> {
  const ids = new Set<string>();
  for (const a of container.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!href) continue;
    const id = parseArtworkIdFromHref(href);
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * Maps an event target element to the Pixiv thumbnail bookmark heart and its
 * artwork id, per SPEC 6.8 "Finding the heart".
 */
export function findPixivHeart(el: Element | null): PixivHeartHit | null {
  const marker = el?.closest<HTMLElement>(HEART_SELECTOR) ?? null;
  if (!marker || marker.closest('[data-pixstash-host]')) return null;

  const button = resolveHeartButton(marker);
  if (!button) return null;

  const entityId = marker.getAttribute('data-ga4-entity-id');
  if (entityId) {
    const match = ENTITY_ILLUST_RE.exec(entityId);
    if (!match?.[1]) return null;
    return { button, illustId: match[1] };
  }

  let anc: Element | null = marker.parentElement;
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH && anc; depth++) {
    const ids = collectArtworkIds(anc);
    if (ids.size === 1) {
      const [illustId] = ids;
      if (illustId) return { button, illustId };
    }
    if (ids.size > 1) return null;
    anc = anc.parentElement;
  }

  return null;
}

function containsHeartFor(container: Element, illustId: string): boolean {
  for (const marker of container.querySelectorAll<HTMLElement>(HEART_SELECTOR)) {
    const hit = findPixivHeart(marker);
    if (hit && hit.illustId === illustId) return true;
  }
  return false;
}

function hasOtherArtworkLink(container: Element, illustId: string): boolean {
  for (const a of container.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!href) continue;
    const id = parseArtworkIdFromHref(href);
    if (id && id !== illustId) return true;
  }
  return false;
}

/**
 * Reports whether the given thumbnail link has a Pixiv bookmark heart for the
 * same work within its thumbnail subtree (used to hide the PixStash button in
 * heart mode).
 */
export function thumbHasHeart(
  link: HTMLAnchorElement,
  illustId: string,
): boolean {
  let anc: Element | null = link;
  for (let depth = 0; depth <= MAX_ANCESTOR_DEPTH && anc; depth++) {
    if (depth > 0 && hasOtherArtworkLink(anc, illustId)) break;
    if (containsHeartFor(anc, illustId)) return true;
    anc = anc.parentElement;
  }
  return false;
}
