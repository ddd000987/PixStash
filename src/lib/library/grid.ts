import type { GridLayoutSetting } from '../settings';
import type { Item } from '../types';

export type GridLayoutMode = GridLayoutSetting;

export const MIN_ASPECT_RATIO = 0.4;
export const MAX_ASPECT_RATIO = 2.5;
export const JUSTIFIED_GAP = 8;
export const SQUARE_GAP = 12;

export interface LayoutInput {
  mode: GridLayoutMode;
  width: number;
  /** Target row height (justified) or min card width (square). */
  size: number;
  /** Gap between cards and rows in px. Defaults to 8 (justified) or 12 (square). */
  gap?: number;
  /** Extra height below the image for caption (0 when hidden/hover). */
  metaHeight: number;
  /** Aspect ratio (width / height) for each item, in order. */
  ratios: readonly number[];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GridRow {
  /** Top y coordinate in content space. */
  y: number;
  /** Total row height (imageHeight + metaHeight). */
  height: number;
  /** Image height without caption. */
  imageHeight: number;
  /** Inclusive start item index. */
  start: number;
  /** Exclusive end item index. */
  end: number;
}

export interface GridLayout {
  mode: GridLayoutMode;
  rects: readonly Rect[];
  rows: readonly GridRow[];
  totalHeight: number;
  gap: number;
  metaHeight: number;
  count: number;
  /** Column count for square mode (0 when empty or justified). */
  columns: number;
}

export function clampAspectRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  return Math.min(MAX_ASPECT_RATIO, Math.max(MIN_ASPECT_RATIO, ratio));
}

export function itemAspectRatio(item: Item): number {
  if (item.type === 'user') return 1;
  const { width, height } = item.snapshot;
  if (!width || !height || width <= 0 || height <= 0) return 1;
  return clampAspectRatio(width / height);
}

function computeSquareLayout(
  width: number,
  minCardWidth: number,
  gap: number,
  metaHeight: number,
  count: number,
): GridLayout {
  const columns =
    width > 0 ? Math.max(1, Math.floor((width + gap) / (minCardWidth + gap))) : 1;

  const cardWidth =
    width > 0 ? Math.max(1, (width - gap * (columns - 1)) / columns) : minCardWidth;

  const imageHeight = cardWidth;
  const rowHeight = imageHeight + metaHeight;
  const rowCount = count > 0 ? Math.ceil(count / columns) : 0;

  const rects: Rect[] = new Array(count);
  const rows: GridRow[] = new Array(rowCount);

  for (let r = 0; r < rowCount; r++) {
    const y = r * (rowHeight + gap);
    const start = r * columns;
    const end = Math.min(count, start + columns);
    rows[r] = { y, height: rowHeight, imageHeight, start, end };

    for (let i = start; i < end; i++) {
      const col = i - start;
      rects[i] = {
        x: col * (cardWidth + gap),
        y,
        width: cardWidth,
        height: rowHeight,
      };
    }
  }

  const totalHeight =
    rowCount > 0 ? rowCount * rowHeight + (rowCount - 1) * gap : 0;

  return {
    mode: 'square',
    rects,
    rows,
    totalHeight,
    gap,
    metaHeight,
    count,
    columns,
  };
}

function computeJustifiedLayout(
  width: number,
  targetHeight: number,
  gap: number,
  metaHeight: number,
  ratios: readonly number[],
): GridLayout {
  const count = ratios.length;
  if (count === 0) {
    return {
      mode: 'justified',
      rects: [],
      rows: [],
      totalHeight: 0,
      gap,
      metaHeight,
      count: 0,
      columns: 0,
    };
  }

  const effectiveWidth = width > 0 ? width : targetHeight;
  const rects: Rect[] = new Array(count);
  const rows: GridRow[] = [];

  let rowStart = 0;
  let sum = 0;
  let y = 0;

  const flushRow = (start: number, end: number, fullRow: boolean) => {
    const len = end - start;
    const totalGaps = gap * (len - 1);

    let rawImageHeight = targetHeight;
    if (fullRow) {
      const available = Math.max(1, effectiveWidth - totalGaps);
      rawImageHeight = sum > 0 ? targetHeight * (available / sum) : targetHeight;
    }

    const imageHeight = Math.max(1, Math.round(rawImageHeight));
    const rowHeight = imageHeight + metaHeight;

    rows.push({ y, height: rowHeight, imageHeight, start, end });

    let used = 0;
    for (let i = start; i < end; i++) {
      const ratio = clampAspectRatio(ratios[i] ?? 1);
      const isLastInRow = i === end - 1;
      let itemWidth: number;
      if (fullRow && isLastInRow) {
        itemWidth = Math.max(1, effectiveWidth - used - totalGaps);
      } else {
        itemWidth = Math.max(1, Math.floor(rawImageHeight * ratio));
      }

      const x = used + (i - start) * gap;
      rects[i] = {
        x,
        y,
        width: itemWidth,
        height: rowHeight,
      };
      used += itemWidth;
    }

    y += rowHeight + gap;
  };

  for (let i = 0; i < count; i++) {
    const ratio = clampAspectRatio(ratios[i] ?? 1);
    sum += targetHeight * ratio;
    const len = i - rowStart + 1;
    if (sum + gap * (len - 1) >= effectiveWidth) {
      flushRow(rowStart, i + 1, true);
      rowStart = i + 1;
      sum = 0;
    }
  }

  if (rowStart < count) {
    flushRow(rowStart, count, false);
  }

  const totalHeight = rows.length > 0 ? y - gap : 0;

  return {
    mode: 'justified',
    rects,
    rows,
    totalHeight,
    gap,
    metaHeight,
    count,
    columns: 0,
  };
}

export function computeLayout({
  mode,
  width,
  size,
  gap,
  metaHeight,
  ratios,
}: LayoutInput): GridLayout {
  const safeWidth = Math.max(0, width);
  const safeSize = Math.max(1, size);
  const safeMeta = Math.max(0, metaHeight);
  const safeGap = Math.max(
    0,
    gap ?? (mode === 'justified' ? JUSTIFIED_GAP : SQUARE_GAP),
  );

  if (mode === 'square') {
    return computeSquareLayout(
      safeWidth,
      safeSize,
      safeGap,
      safeMeta,
      ratios.length,
    );
  }

  return computeJustifiedLayout(
    safeWidth,
    safeSize,
    safeGap,
    safeMeta,
    ratios,
  );
}

/** First row index whose bottom (`y + height`) is strictly greater than `y`. */
function firstRowEndingAfter(rows: readonly GridRow[], y: number): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    if (row && row.y + row.height <= y) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/** Last row index whose top (`y`) is strictly less than `y`. */
function lastRowStartingBefore(rows: readonly GridRow[], y: number): number {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const row = rows[mid];
    if (row && row.y < y) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo - 1;
}

export function visibleRange(
  layout: GridLayout,
  scrollTop: number,
  viewportHeight: number,
  overscanRows: number,
): { start: number; end: number } {
  if (layout.count <= 0 || layout.rows.length === 0 || viewportHeight <= 0) {
    return { start: 0, end: 0 };
  }

  const clampedTop = Math.max(0, scrollTop);
  const viewBottom = clampedTop + viewportHeight;

  const firstVisibleRow = firstRowEndingAfter(layout.rows, clampedTop);
  const lastVisibleRow = lastRowStartingBefore(layout.rows, viewBottom);

  const overscan = Math.max(0, Math.floor(overscanRows));
  const startRow = Math.max(0, firstVisibleRow - overscan);
  const endRow = Math.min(layout.rows.length - 1, lastVisibleRow + overscan);

  if (startRow > endRow || startRow >= layout.rows.length) {
    return { start: 0, end: 0 };
  }

  const first = layout.rows[startRow];
  const last = layout.rows[endRow];
  if (!first || !last) return { start: 0, end: 0 };

  return {
    start: first.start,
    end: last.end,
  };
}

export function cardRect(layout: GridLayout, index: number): Rect {
  return layout.rects[index] ?? { x: 0, y: 0, width: 0, height: 0 };
}

export function indicesInRect(layout: GridLayout, rect: Rect): number[] {
  if (layout.count === 0 || layout.rows.length === 0) return [];

  const left = Math.min(rect.x, rect.x + rect.width);
  const right = Math.max(rect.x, rect.x + rect.width);
  const top = Math.min(rect.y, rect.y + rect.height);
  const bottom = Math.max(rect.y, rect.y + rect.height);

  if (right <= left || bottom <= top) return [];

  const firstRow = firstRowEndingAfter(layout.rows, top);
  const lastRow = lastRowStartingBefore(layout.rows, bottom);
  if (firstRow > lastRow) return [];

  const indices: number[] = [];
  for (let r = firstRow; r <= lastRow; r++) {
    const row = layout.rows[r];
    if (!row) continue;
    for (let i = row.start; i < row.end; i++) {
      const c = layout.rects[i];
      if (!c) continue;
      if (c.x >= right) break;
      if (c.x + c.width <= left) continue;
      indices.push(i);
    }
  }

  return indices;
}
