import { describe, expect, it } from 'vitest';
import {
  cardRect,
  clampAspectRatio,
  computeLayout,
  indicesInRect,
  itemAspectRatio,
  JUSTIFIED_GAP,
  MAX_ASPECT_RATIO,
  MIN_ASPECT_RATIO,
  SQUARE_GAP,
  visibleRange,
} from '../src/lib/library/grid';
import type { ImageItem, UserItem, WorkItem, WorkSnapshot } from '../src/lib/types';

function makeSnapshot(width: number, height: number): WorkSnapshot {
  return {
    title: 'Test',
    userId: '1',
    userName: 'Author',
    tags: [],
    xRestrict: 0,
    aiType: 0,
    illustType: 0,
    pageCount: 1,
    width,
    height,
    createDate: '2026-01-01T00:00:00Z',
    thumbUrl: '',
    fetchedAt: 0,
  };
}

function makeWork(width: number, height: number): WorkItem {
  return {
    key: 'work:1',
    type: 'work',
    pixivId: '1',
    addedAt: 0,
    snapshot: makeSnapshot(width, height),
  };
}

function makeImage(width: number, height: number): ImageItem {
  return {
    key: 'image:1:0',
    type: 'image',
    pixivId: '1',
    page: 0,
    isUgoira: false,
    addedAt: 0,
    snapshot: makeSnapshot(width, height),
  };
}

function makeUser(): UserItem {
  return {
    key: 'user:1',
    type: 'user',
    pixivId: '1',
    addedAt: 0,
    snapshot: { name: 'Author', avatarUrl: '', fetchedAt: 0 },
  };
}

describe('itemAspectRatio and clampAspectRatio', () => {
  it('computes ratio for works and images and returns 1 for users', () => {
    expect(itemAspectRatio(makeWork(1200, 800))).toBeCloseTo(1.5);
    expect(itemAspectRatio(makeImage(600, 800))).toBeCloseTo(0.75);
    expect(itemAspectRatio(makeUser())).toBe(1);
  });

  it('falls back to 1 when width or height is 0 or invalid', () => {
    expect(itemAspectRatio(makeWork(0, 800))).toBe(1);
    expect(itemAspectRatio(makeWork(800, 0))).toBe(1);
    expect(itemAspectRatio(makeWork(0, 0))).toBe(1);
    expect(clampAspectRatio(0)).toBe(1);
    expect(clampAspectRatio(-2)).toBe(1);
    expect(clampAspectRatio(Number.NaN)).toBe(1);
  });

  it('clamps extreme ratios to 0.4–2.5', () => {
    expect(itemAspectRatio(makeWork(100, 1000))).toBe(MIN_ASPECT_RATIO);
    expect(itemAspectRatio(makeWork(5000, 500))).toBe(MAX_ASPECT_RATIO);
    expect(clampAspectRatio(0.1)).toBe(0.4);
    expect(clampAspectRatio(10)).toBe(2.5);
  });
});

describe('square layout', () => {
  it('computes columns, card dimensions, default gap, and total height', () => {
    const layout = computeLayout({
      mode: 'square',
      width: 640,
      size: 150,
      gap: 10,
      metaHeight: 50,
      ratios: new Array(10).fill(1),
    });
    // (640 + 10) / (150 + 10) = 4.0625 -> 4 columns
    expect(layout.columns).toBe(4);
    // (640 - 30) / 4 = 152.5
    expect(cardRect(layout, 0).width).toBeCloseTo(152.5);
    expect(cardRect(layout, 0).height).toBeCloseTo(202.5);
    // 10 items / 4 cols = 3 rows -> 3 * 202.5 + 2 * 10 = 627.5
    expect(layout.totalHeight).toBeCloseTo(627.5);
  });

  it('uses 12px default gap and respects metaHeight = 0 vs > 0', () => {
    const noMeta = computeLayout({
      mode: 'square',
      width: 500,
      size: 200,
      metaHeight: 0,
      ratios: [1, 1, 1],
    });
    expect(noMeta.gap).toBe(SQUARE_GAP);
    expect(noMeta.columns).toBe(2);
    expect(cardRect(noMeta, 0).height).toBeCloseTo(cardRect(noMeta, 0).width);

    const withMeta = computeLayout({
      mode: 'square',
      width: 500,
      size: 200,
      metaHeight: 56,
      ratios: [1, 1, 1],
    });
    expect(cardRect(withMeta, 0).height).toBeCloseTo(
      cardRect(withMeta, 0).width + 56,
    );
  });

  it('handles empty input in square mode', () => {
    const empty = computeLayout({
      mode: 'square',
      width: 600,
      size: 180,
      metaHeight: 40,
      ratios: [],
    });
    expect(empty.count).toBe(0);
    expect(empty.rects).toEqual([]);
    expect(empty.rows).toEqual([]);
    expect(empty.totalHeight).toBe(0);
    expect(visibleRange(empty, 0, 500, 2)).toEqual({ start: 0, end: 0 });
    expect(indicesInRect(empty, { x: 0, y: 0, width: 500, height: 500 })).toEqual([]);
  });

  it('computes cardRect in content coordinates', () => {
    const layout = computeLayout({
      mode: 'square',
      width: 320,
      size: 100,
      gap: 10,
      metaHeight: 40,
      ratios: new Array(10).fill(1),
    });
    expect(layout.columns).toBe(3);
    expect(cardRect(layout, 0)).toEqual({ x: 0, y: 0, width: 100, height: 140 });
    expect(cardRect(layout, 1)).toEqual({ x: 110, y: 0, width: 100, height: 140 });
    expect(cardRect(layout, 4)).toEqual({ x: 110, y: 150, width: 100, height: 140 });
  });

  it('finds intersecting indices for marquee rect including negative dimensions', () => {
    const layout = computeLayout({
      mode: 'square',
      width: 320,
      size: 100,
      gap: 10,
      metaHeight: 40,
      ratios: new Array(10).fill(1),
    });
    expect(
      indicesInRect(layout, { x: 120, y: 10, width: 150, height: 320 }),
    ).toEqual([1, 2, 4, 5, 7, 8]);
    // Purely inside horizontal gap (x: 101..109)
    expect(
      indicesInRect(layout, { x: 101, y: 0, width: 8, height: 500 }),
    ).toEqual([]);
    // Purely inside vertical gap (y: 141..149)
    expect(
      indicesInRect(layout, { x: 0, y: 141, width: 320, height: 8 }),
    ).toEqual([]);
    // Negative width/height (dragged up-left)
    expect(
      indicesInRect(layout, { x: 250, y: 200, width: -130, height: -100 }),
    ).toEqual([1, 2, 4, 5]);
  });
});

describe('justified layout', () => {
  it('fills full rows exactly to container width with default 8px gap', () => {
    const width = 600;
    const layout = computeLayout({
      mode: 'justified',
      width,
      size: 200,
      metaHeight: 0,
      ratios: [1.5, 1.0, 1.0, 0.75, 1.25, 1.5, 0.8],
    });
    expect(layout.gap).toBe(JUSTIFIED_GAP);
    expect(layout.rows.length).toBeGreaterThanOrEqual(2);

    // Every row except the last must exactly fill `width`
    for (let r = 0; r < layout.rows.length - 1; r++) {
      const row = layout.rows[r]!;
      const first = cardRect(layout, row.start);
      const last = cardRect(layout, row.end - 1);
      expect(first.x).toBe(0);
      expect(last.x + last.width).toBeCloseTo(width, 5);

      // All items in the same row share identical y and height, separated by gap
      for (let i = row.start; i < row.end; i++) {
        const rect = cardRect(layout, i);
        expect(rect.y).toBe(row.y);
        expect(rect.height).toBe(row.height);
        if (i > row.start) {
          const prev = cardRect(layout, i - 1);
          expect(rect.x - (prev.x + prev.width)).toBeCloseTo(JUSTIFIED_GAP, 5);
        }
      }
    }
  });

  it('keeps the last incomplete row at target height without stretching', () => {
    const layout = computeLayout({
      mode: 'justified',
      width: 800,
      size: 200,
      metaHeight: 0,
      // Row 0: 1.5 (300) + 1.5 (300) + 1.5 (300) = 900 + 16 >= 800 -> full row
      // Row 1 (last): 1.0 (200) -> stays at height 200, width 200 (not stretched to 800)
      ratios: [1.5, 1.5, 1.5, 1.0],
    });
    expect(layout.rows).toHaveLength(2);
    const lastRow = layout.rows[1]!;
    expect(lastRow.start).toBe(3);
    expect(lastRow.end).toBe(4);
    expect(lastRow.imageHeight).toBe(200);

    const lastCard = cardRect(layout, 3);
    expect(lastCard.x).toBe(0);
    expect(lastCard.width).toBe(200);
    expect(lastCard.height).toBe(200);
  });

  it('scales a very wide item down to fit container width', () => {
    const width = 300;
    const layout = computeLayout({
      mode: 'justified',
      width,
      size: 200,
      metaHeight: 0,
      // Ratio 2.5 at height 200 wants 500px > 300px -> fills single row at width 300, height 120
      ratios: [2.5, 1.0],
    });
    expect(layout.rows).toHaveLength(2);
    const wide = cardRect(layout, 0);
    expect(wide.x).toBe(0);
    expect(wide.width).toBe(width);
    expect(wide.height).toBe(120);

    // Second item starts on the next row at target height
    const second = cardRect(layout, 1);
    expect(second.y).toBe(120 + JUSTIFIED_GAP);
    expect(second.height).toBe(200);
    expect(second.width).toBe(200);
  });

  it('adds metaHeight below each row when cardInfo is always', () => {
    const layout = computeLayout({
      mode: 'justified',
      width: 600,
      size: 200,
      metaHeight: 56,
      ratios: [1.5, 1.5, 1.0],
    });
    expect(layout.rows).toHaveLength(2);
    const row0 = layout.rows[0]!;
    const row1 = layout.rows[1]!;
    expect(row0.height).toBe(row0.imageHeight + 56);
    expect(row1.height).toBe(200 + 56);
    expect(row1.y).toBe(row0.height + JUSTIFIED_GAP);
    expect(layout.totalHeight).toBe(row0.height + JUSTIFIED_GAP + row1.height);
  });

  it('handles empty input', () => {
    const empty = computeLayout({
      mode: 'justified',
      width: 800,
      size: 200,
      metaHeight: 56,
      ratios: [],
    });
    expect(empty.count).toBe(0);
    expect(empty.rects).toEqual([]);
    expect(empty.rows).toEqual([]);
    expect(empty.totalHeight).toBe(0);
    expect(visibleRange(empty, 0, 600, 2)).toEqual({ start: 0, end: 0 });
    expect(indicesInRect(empty, { x: 0, y: 0, width: 800, height: 600 })).toEqual([]);
  });

  it('computes visibleRange accurately via binary search over variable-height rows', () => {
    // Construct many rows with mixed aspect ratios so row heights vary
    const ratios: number[] = [];
    const pattern = [0.6, 1.8, 1.0, 2.2, 0.75, 1.4, 0.5, 1.2];
    for (let i = 0; i < 40; i++) {
      ratios.push(pattern[i % pattern.length]!);
    }
    const layout = computeLayout({
      mode: 'justified',
      width: 600,
      size: 160,
      metaHeight: 0,
      ratios,
    });
    expect(layout.rows.length).toBeGreaterThan(6);

    // Viewport exactly covering row 3..4 with overscan 0
    const r3 = layout.rows[3]!;
    const r4 = layout.rows[4]!;
    const range0 = visibleRange(
      layout,
      r3.y,
      r4.y + r4.height - r3.y,
      0,
    );
    expect(range0).toEqual({ start: r3.start, end: r4.end });

    // Same viewport with overscan 1 -> covers rows 2..5
    const r2 = layout.rows[2]!;
    const r5 = layout.rows[5]!;
    const range1 = visibleRange(
      layout,
      r3.y,
      r4.y + r4.height - r3.y,
      1,
    );
    expect(range1).toEqual({ start: r2.start, end: r5.end });

    // Scrolled past the bottom with overscan 0 -> empty
    expect(visibleRange(layout, layout.totalHeight + 100, 400, 0)).toEqual({
      start: 0,
      end: 0,
    });
  });

  it('hit-tests variable-width rects in indicesInRect', () => {
    const layout = computeLayout({
      mode: 'justified',
      width: 600,
      size: 200,
      metaHeight: 0,
      // Row 0: [2.0, 1.5] -> wide + medium
      // Row 1: [0.5, 0.5, 2.5] -> two narrow + wide
      ratios: [2.0, 1.5, 0.5, 0.5, 2.5],
    });
    expect(layout.rows).toHaveLength(2);

    const r0Item0 = cardRect(layout, 0);
    const r0Item1 = cardRect(layout, 1);
    const r1Item1 = cardRect(layout, 3);
    const r1Item2 = cardRect(layout, 4);

    // Hit only the second item of row 0
    expect(
      indicesInRect(layout, {
        x: r0Item1.x + 5,
        y: r0Item1.y + 5,
        width: 10,
        height: 10,
      }),
    ).toEqual([1]);

    // Drag across bottom of row 0 item 0 into row 1 items 1 and 2
    expect(
      indicesInRect(layout, {
        x: r1Item1.x + 2,
        y: r0Item0.y + r0Item0.height - 5,
        width: r1Item2.x + 10 - (r1Item1.x + 2),
        height: 30,
      }),
    ).toEqual([0, 3, 4]);

    // Hit strictly in the vertical gap between row 0 and row 1
    expect(
      indicesInRect(layout, {
        x: 0,
        y: layout.rows[0]!.height + 1,
        width: 600,
        height: JUSTIFIED_GAP - 2,
      }),
    ).toEqual([]);
  });
});
