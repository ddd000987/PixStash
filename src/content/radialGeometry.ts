import type { Rating } from '../lib/types';

export const DEAD_ZONE = 30;
export const INNER_OUTER = 95;
export const OUTER_INNER = 99;
export const OUTER_OUTER = 175;
export const RATING_INNER = 179;
export const RATING_OUTER = 235;
export const CELL_DEG = 28;
export const RATING_CELL_DEG = 16;
export const MOVE_THRESHOLD = 8;
export const MAX_CATEGORY_SLICES = 8;
export const MAX_OUTER_CELLS = 10;
export const VIEWPORT_MARGIN = 8;

export interface Point {
  x: number;
  y: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface RadialFolder {
  id: string;
  name: string;
}

export interface RadialCategory {
  id: string;
  name: string;
  folders: RadialFolder[];
}

export type InnerSlice =
  | { kind: 'more'; index: number; angle: number; span: number }
  | { kind: 'remove'; index: number; angle: number; span: number }
  | {
      kind: 'category';
      categoryId: string | null;
      name: string;
      folders: RadialFolder[];
      index: number;
      angle: number;
      span: number;
    };

export type OuterCell =
  | { kind: 'folder'; folderId: string; name: string }
  | { kind: 'new' }
  | { kind: 'more' };

export interface LockedFolderCell {
  sliceIndex: number;
  cellIndex: number;
}

export type RadialHighlight =
  | { kind: 'none' }
  | { kind: 'inner'; sliceIndex: number }
  | { kind: 'outer'; sliceIndex: number; cellIndex: number }
  | { kind: 'rating'; sliceIndex: number; cellIndex: number; rating: Rating };

export interface HitTestState {
  center: Point;
  innerSlices: InnerSlice[];
  expandedSliceIndex: number | null;
  lockedCell: LockedFolderCell | null;
  canRemove: boolean;
}

export interface HitTestResult {
  highlight: RadialHighlight;
  expandedSliceIndex: number | null;
  lockedCell: LockedFolderCell | null;
}

/** Normalizes an angle in degrees to [0, 360). */
export function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Signed shortest angular difference from `a` to `b` in [-180, 180). */
export function angleDiff(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/** Clockwise angle in degrees from 12 o'clock, from `center` to `point`. */
export function pointAngle(center: Point, point: Point): number {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return normalizeAngle((Math.atan2(dx, -dy) * 180) / Math.PI);
}

/**
 * Builds inner-ring slices clockwise starting with More... at 180 deg (bottom),
 * then Remove, then No category, then up to MAX_CATEGORY_SLICES - 1 categories.
 */
export function buildInnerSlices(
  categoriesSortedWithFolders: RadialCategory[],
  noCategoryFolders: RadialFolder[] = [],
): InnerSlice[] {
  const cappedCategories = categoriesSortedWithFolders.slice(
    0,
    MAX_CATEGORY_SLICES - 1,
  );
  const count = 3 + cappedCategories.length;
  const span = 360 / count;
  const angleAt = (i: number) => normalizeAngle(180 + i * span);

  const slices: InnerSlice[] = [
    { kind: 'more', index: 0, angle: angleAt(0), span },
    { kind: 'remove', index: 1, angle: angleAt(1), span },
    {
      kind: 'category',
      categoryId: null,
      name: '',
      folders: noCategoryFolders,
      index: 2,
      angle: angleAt(2),
      span,
    },
  ];

  cappedCategories.forEach((cat, idx) => {
    const index = 3 + idx;
    slices.push({
      kind: 'category',
      categoryId: cat.id,
      name: cat.name,
      folders: cat.folders,
      index,
      angle: angleAt(index),
      span,
    });
  });

  return slices;
}

/**
 * Builds outer-ring cells for a category: folders + new, or when there are
 * more than 9 folders, the first 8 folders + new + more (max 10 cells).
 */
export function buildOuterCells(folders: RadialFolder[]): OuterCell[] {
  const maxWithoutMore = MAX_OUTER_CELLS - 1; // 9
  if (folders.length > maxWithoutMore) {
    const visible = folders.slice(0, MAX_OUTER_CELLS - 2); // 8
    return [
      ...visible.map(
        (f): OuterCell => ({ kind: 'folder', folderId: f.id, name: f.name }),
      ),
      { kind: 'new' },
      { kind: 'more' },
    ];
  }
  return [
    ...folders.map(
      (f): OuterCell => ({ kind: 'folder', folderId: f.id, name: f.name }),
    ),
    { kind: 'new' },
  ];
}

/** Center angles (clockwise from 12 o'clock) for `cellCount` outer cells. */
export function outerCellAngles(
  categoryAngle: number,
  cellCount: number,
): number[] {
  const angles: number[] = [];
  const half = (cellCount - 1) / 2;
  for (let i = 0; i < cellCount; i++) {
    angles.push(normalizeAngle(categoryAngle + (i - half) * CELL_DEG));
  }
  return angles;
}

/** Center angles (clockwise from 12 o'clock, 1★ to 5★) for a folder's rating arc. */
export function ratingCellAngles(folderAngle: number): number[] {
  const angles: number[] = [];
  for (let i = 0; i < 5; i++) {
    angles.push(normalizeAngle(folderAngle + (i - 2) * RATING_CELL_DEG));
  }
  return angles;
}

function findInnerSliceIndex(slices: InnerSlice[], angle: number): number {
  const count = slices.length;
  if (count === 0) return -1;
  const span = 360 / count;
  const offset = normalizeAngle(angle - 180);
  return Math.floor((offset + span / 2) / span) % count;
}

function findOuterCellIndex(
  categoryAngle: number,
  cellCount: number,
  angle: number,
): number {
  const angles = outerCellAngles(categoryAngle, cellCount);
  let bestIndex = -1;
  let bestAbs = CELL_DEG / 2;
  for (let i = 0; i < angles.length; i++) {
    const abs = Math.abs(angleDiff(angles[i]!, angle));
    if (abs <= bestAbs) {
      bestAbs = abs;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function findRatingValue(folderAngle: number, angle: number): Rating | null {
  const angles = ratingCellAngles(folderAngle);
  let bestIndex = -1;
  let bestAbs = RATING_CELL_DEG / 2;
  for (let i = 0; i < angles.length; i++) {
    const abs = Math.abs(angleDiff(angles[i]!, angle));
    if (abs <= bestAbs) {
      bestAbs = abs;
      bestIndex = i;
    }
  }
  return bestIndex >= 0 ? ((bestIndex + 1) as Rating) : null;
}

function hitTestCategoryOuter(
  slice: Extract<InnerSlice, { kind: 'category' }>,
  angle: number,
  beyondOuter: boolean,
): HitTestResult {
  const cells = buildOuterCells(slice.folders);
  const cellIndex = findOuterCellIndex(slice.angle, cells.length, angle);
  if (cellIndex < 0) {
    return {
      highlight: { kind: 'none' },
      expandedSliceIndex: slice.index,
      lockedCell: null,
    };
  }
  const cell = cells[cellIndex]!;
  if (beyondOuter && cell.kind === 'folder') {
    const folderAngle = outerCellAngles(slice.angle, cells.length)[cellIndex]!;
    const rating = findRatingValue(folderAngle, angle);
    const lockedCell: LockedFolderCell = {
      sliceIndex: slice.index,
      cellIndex,
    };
    return {
      highlight:
        rating !== null
          ? {
              kind: 'rating',
              sliceIndex: slice.index,
              cellIndex,
              rating,
            }
          : { kind: 'none' },
      expandedSliceIndex: slice.index,
      lockedCell,
    };
  }
  return {
    highlight: { kind: 'outer', sliceIndex: slice.index, cellIndex },
    expandedSliceIndex: slice.index,
    lockedCell: null,
  };
}

/**
 * Evaluates which entry is highlighted, which category is expanded, and which
 * folder cell (if any) is locked for its rating arc, following the radial menu
 * selection rules.
 */
export function hitTest(state: HitTestState, point: Point): HitTestResult {
  const dist = Math.hypot(
    point.x - state.center.x,
    point.y - state.center.y,
  );
  if (dist < DEAD_ZONE || state.innerSlices.length === 0) {
    return {
      highlight: { kind: 'none' },
      expandedSliceIndex: null,
      lockedCell: null,
    };
  }

  const angle = pointAngle(state.center, point);
  const sliceIndex = findInnerSliceIndex(state.innerSlices, angle);
  const slice = state.innerSlices[sliceIndex];

  if (dist <= INNER_OUTER) {
    if (!slice) {
      return {
        highlight: { kind: 'none' },
        expandedSliceIndex: null,
        lockedCell: null,
      };
    }
    if (slice.kind === 'category') {
      return {
        highlight: { kind: 'inner', sliceIndex },
        expandedSliceIndex: sliceIndex,
        lockedCell: null,
      };
    }
    if (slice.kind === 'remove' && !state.canRemove) {
      return {
        highlight: { kind: 'none' },
        expandedSliceIndex: null,
        lockedCell: null,
      };
    }
    return {
      highlight: { kind: 'inner', sliceIndex },
      expandedSliceIndex: null,
      lockedCell: null,
    };
  }

  const beyondOuter = dist > OUTER_OUTER;

  // Beyond the outer ring: keep the locked folder cell until back within OUTER_OUTER.
  if (beyondOuter && state.lockedCell !== null) {
    const lockedSlice = state.innerSlices[state.lockedCell.sliceIndex];
    if (lockedSlice && lockedSlice.kind === 'category') {
      const cells = buildOuterCells(lockedSlice.folders);
      const cell = cells[state.lockedCell.cellIndex];
      if (cell && cell.kind === 'folder') {
        const folderAngle = outerCellAngles(lockedSlice.angle, cells.length)[
          state.lockedCell.cellIndex
        ]!;
        const rating = findRatingValue(folderAngle, angle);
        return {
          highlight:
            rating !== null
              ? {
                  kind: 'rating',
                  sliceIndex: state.lockedCell.sliceIndex,
                  cellIndex: state.lockedCell.cellIndex,
                  rating,
                }
              : { kind: 'none' },
          expandedSliceIndex: state.lockedCell.sliceIndex,
          lockedCell: state.lockedCell,
        };
      }
    }
  }

  // Beyond the inner ring: keep the expanded category locked if one is open.
  if (state.expandedSliceIndex !== null) {
    const expanded = state.innerSlices[state.expandedSliceIndex];
    if (expanded && expanded.kind === 'category') {
      return hitTestCategoryOuter(expanded, angle, beyondOuter);
    }
  }

  // Flick straight out beyond the inner ring without stopping on it.
  if (!slice) {
    return {
      highlight: { kind: 'none' },
      expandedSliceIndex: null,
      lockedCell: null,
    };
  }
  if (slice.kind === 'category') {
    return hitTestCategoryOuter(slice, angle, beyondOuter);
  }
  if (slice.kind === 'remove' && !state.canRemove) {
    return {
      highlight: { kind: 'none' },
      expandedSliceIndex: null,
      lockedCell: null,
    };
  }
  return {
    highlight: { kind: 'inner', sliceIndex },
    expandedSliceIndex: null,
    lockedCell: null,
  };
}

/**
 * Clamps the radial menu center so the rating ring plus margin fits inside the
 * viewport. If the viewport is smaller than the menu, centers in the viewport.
 */
export function clampCenter(point: Point, viewport: Viewport): Point {
  const pad = RATING_OUTER + VIEWPORT_MARGIN;
  const x =
    viewport.width < pad * 2
      ? viewport.width / 2
      : Math.min(viewport.width - pad, Math.max(pad, point.x));
  const y =
    viewport.height < pad * 2
      ? viewport.height / 2
      : Math.min(viewport.height - pad, Math.max(pad, point.y));
  return { x, y };
}
