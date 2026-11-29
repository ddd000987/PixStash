// Pure helpers for the library author hover card (docs/SPEC.md section 7).

import type { WorkSnapshot } from '../types';
import type { Box, Size } from './preview';

export const AUTHOR_CARD_WIDTH = 320;
export const AUTHOR_CARD_GAP = 8;
export const AUTHOR_CARD_MARGIN = 12;
export const AUTHOR_CARD_WORKS_LIMIT = 3;

export type AuthorCardSide = 'below' | 'above';

export interface AuthorCardPlacement {
  side: AuthorCardSide;
  left: number;
  top: number;
  width: number;
}

export interface PlaceAuthorCardOptions {
  /** The hovered trigger element, in viewport pixels. */
  anchor: Box;
  viewport: Size;
  /** Rendered (or estimated) card size. */
  card: Size;
  /** Vertical gap between trigger and card (default 8 px). */
  gap?: number;
  /** Distance kept from the viewport edges (default 12 px). */
  margin?: number;
}

export interface AuthorCardWork {
  id: string;
  snapshot: WorkSnapshot;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Places the author card below the trigger, horizontally centred on it with an
 * 8 px gap. Flips above when there is not enough room below, and keeps the card
 * at least `margin` px inside the viewport.
 */
export function placeAuthorCard(
  opts: PlaceAuthorCardOptions,
): AuthorCardPlacement {
  const gap = opts.gap ?? AUTHOR_CARD_GAP;
  const margin = opts.margin ?? AUTHOR_CARD_MARGIN;
  const { anchor, viewport, card } = opts;

  const width = Math.min(card.width, Math.max(1, viewport.width - margin * 2));
  const height = Math.max(1, card.height);

  const rawLeft = anchor.left + anchor.width / 2 - width / 2;
  const left = clamp(rawLeft, margin, viewport.width - margin - width);

  const belowTop = anchor.top + anchor.height + gap;
  const roomBelow = viewport.height - margin - belowTop;
  const aboveTop = anchor.top - gap - height;
  const roomAbove = anchor.top - gap - margin;

  let side: AuthorCardSide;
  let top: number;
  if (roomBelow >= height) {
    side = 'below';
    top = belowTop;
  } else if (roomAbove >= height || roomAbove > roomBelow) {
    side = 'above';
    top = clamp(aboveTop, margin, viewport.height - margin - height);
  } else {
    side = 'below';
    top = clamp(belowTop, margin, viewport.height - margin - height);
  }

  return {
    side,
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
  };
}
