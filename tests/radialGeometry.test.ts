import { describe, expect, it } from 'vitest';
import {
  buildInnerSlices,
  buildOuterCells,
  CELL_DEG,
  clampCenter,
  DEAD_ZONE,
  hitTest,
  INNER_OUTER,
  MAX_CATEGORY_SLICES,
  OUTER_OUTER,
  outerCellAngles,
  VIEWPORT_MARGIN,
  type Point,
  type RadialCategory,
  type RadialFolder,
} from '../src/content/radialGeometry';

function makeFolders(count: number, prefix = 'f'): RadialFolder[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i + 1}`,
    name: `Folder ${i + 1}`,
  }));
}

function makeCategories(count: number): RadialCategory[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `c-${i + 1}`,
    name: `Cat ${i + 1}`,
    folders: makeFolders(2, `c${i + 1}`),
  }));
}

function pointAt(center: Point, dist: number, deg: number): Point {
  const rad = ((deg - 90) * Math.PI) / 180;
  return {
    x: center.x + dist * Math.cos(rad),
    y: center.y + dist * Math.sin(rad),
  };
}

describe('buildInnerSlices', () => {
  it('places More at 180 deg, then Remove, No category, and categories clockwise', () => {
    const slices = buildInnerSlices(makeCategories(1), makeFolders(1, 'u'));
    expect(slices).toHaveLength(4);
    expect(slices.map((s) => s.kind)).toEqual([
      'more',
      'remove',
      'category',
      'category',
    ]);
    expect(slices.map((s) => s.angle)).toEqual([180, 270, 0, 90]);
    expect(slices[2]?.kind === 'category' && slices[2].categoryId).toBeNull();
    expect(slices[3]?.kind === 'category' && slices[3].categoryId).toBe('c-1');
  });

  it('caps category slices at MAX_CATEGORY_SLICES including No category', () => {
    const slices = buildInnerSlices(makeCategories(12));
    const categorySlices = slices.filter((s) => s.kind === 'category');
    expect(categorySlices).toHaveLength(MAX_CATEGORY_SLICES);
    expect(slices).toHaveLength(2 + MAX_CATEGORY_SLICES);
    expect(slices[0]?.angle).toBe(180);
    expect(slices[1]?.angle).toBe(216);
  });
});

describe('buildOuterCells', () => {
  it('returns folders + new when there are 9 or fewer folders (no More)', () => {
    const cells = buildOuterCells(makeFolders(9));
    expect(cells).toHaveLength(10);
    expect(cells.slice(0, 9).every((c) => c.kind === 'folder')).toBe(true);
    expect(cells[9]).toEqual({ kind: 'new' });
  });

  it('caps at 8 folders + new + more when there are more than 9 folders', () => {
    const cells = buildOuterCells(makeFolders(10));
    expect(cells).toHaveLength(10);
    expect(cells.slice(0, 8).map((c) => (c.kind === 'folder' ? c.folderId : ''))).toEqual([
      'f-1',
      'f-2',
      'f-3',
      'f-4',
      'f-5',
      'f-6',
      'f-7',
      'f-8',
    ]);
    expect(cells[8]).toEqual({ kind: 'new' });
    expect(cells[9]).toEqual({ kind: 'more' });
  });
});

describe('outerCellAngles', () => {
  it('centers cells of CELL_DEG around the category direction', () => {
    expect(outerCellAngles(90, 1)).toEqual([90]);
    expect(outerCellAngles(90, 2)).toEqual([90 - CELL_DEG / 2, 90 + CELL_DEG / 2]);
    expect(outerCellAngles(0, 3)).toEqual([360 - CELL_DEG, 0, CELL_DEG]);
  });
});

describe('hitTest', () => {
  const center: Point = { x: 400, y: 400 };
  // 4 slices: 0=More(180°), 1=Remove(270°), 2=NoCategory(0°), 3=Cat1(90°)
  const slices = buildInnerSlices(
    [{ id: 'c1', name: 'Cat 1', folders: makeFolders(2, 'c1') }],
    makeFolders(2, 'u'),
  );

  it('returns none in the dead zone', () => {
    const res = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: 2, canRemove: true },
      pointAt(center, DEAD_ZONE - 1, 0),
    );
    expect(res).toEqual({ highlight: { kind: 'none' }, expandedSliceIndex: null });
  });

  it('highlights an inner category slice and expands it', () => {
    const res = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: null, canRemove: true },
      pointAt(center, 60, 0),
    );
    expect(res).toEqual({
      highlight: { kind: 'inner', sliceIndex: 2 },
      expandedSliceIndex: 2,
    });
  });

  it('highlights an outer cell when moving past the inner ring', () => {
    // NoCategory at 0° has 3 outer cells (2 folders + new): angles [332, 0, 28]
    const res = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: 2, canRemove: true },
      pointAt(center, 140, 0),
    );
    expect(res).toEqual({
      highlight: { kind: 'outer', sliceIndex: 2, cellIndex: 1 },
      expandedSliceIndex: 2,
    });
  });

  it('counts distance past the outer ring', () => {
    const res = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: 2, canRemove: true },
      pointAt(center, OUTER_OUTER + 200, CELL_DEG),
    );
    expect(res).toEqual({
      highlight: { kind: 'outer', sliceIndex: 2, cellIndex: 2 },
      expandedSliceIndex: 2,
    });
  });

  it('keeps the expanded category locked while beyond the inner ring', () => {
    // Pointer moved toward Cat 1 (90°) while staying beyond INNER_OUTER:
    // NoCategory (index 2) must stay expanded, not switch to Cat 1 (index 3).
    const res = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: 2, canRemove: true },
      pointAt(center, INNER_OUTER + 40, 90),
    );
    expect(res).toEqual({
      highlight: { kind: 'none' },
      expandedSliceIndex: 2,
    });
  });

  it('expands a category and picks its outer cell on a straight flick beyond the inner ring', () => {
    const res = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: null, canRemove: true },
      pointAt(center, 220, 90),
    );
    expect(res).toEqual({
      highlight: { kind: 'outer', sliceIndex: 3, cellIndex: 1 },
      expandedSliceIndex: 3,
    });
  });

  it('selects More or Remove on a flick beyond the inner ring', () => {
    const moreRes = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: null, canRemove: true },
      pointAt(center, 220, 180),
    );
    expect(moreRes).toEqual({
      highlight: { kind: 'inner', sliceIndex: 0 },
      expandedSliceIndex: null,
    });

    const removeRes = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: null, canRemove: true },
      pointAt(center, 220, 270),
    );
    expect(removeRes).toEqual({
      highlight: { kind: 'inner', sliceIndex: 1 },
      expandedSliceIndex: null,
    });
  });

  it('returns none when Remove is disabled', () => {
    const innerRes = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: null, canRemove: false },
      pointAt(center, 60, 270),
    );
    expect(innerRes).toEqual({
      highlight: { kind: 'none' },
      expandedSliceIndex: null,
    });

    const flickRes = hitTest(
      { center, innerSlices: slices, expandedSliceIndex: null, canRemove: false },
      pointAt(center, 220, 270),
    );
    expect(flickRes).toEqual({
      highlight: { kind: 'none' },
      expandedSliceIndex: null,
    });
  });
});

describe('clampCenter', () => {
  const pad = OUTER_OUTER + VIEWPORT_MARGIN;

  it('keeps the full outer radius + margin inside the viewport', () => {
    expect(clampCenter({ x: 10, y: 15 }, { width: 1000, height: 800 })).toEqual({
      x: pad,
      y: pad,
    });
    expect(
      clampCenter({ x: 990, y: 790 }, { width: 1000, height: 800 }),
    ).toEqual({
      x: 1000 - pad,
      y: 800 - pad,
    });
    expect(
      clampCenter({ x: 500, y: 400 }, { width: 1000, height: 800 }),
    ).toEqual({
      x: 500,
      y: 400,
    });
  });

  it('centers in the viewport when the viewport is too small', () => {
    expect(clampCenter({ x: 50, y: 50 }, { width: 300, height: 260 })).toEqual({
      x: 150,
      y: 130,
    });
  });
});
