import { describe, expect, it } from 'vitest';
import {
  cardRect,
  computeLayout,
  indicesInRect,
  visibleRange,
} from '../src/lib/library/grid';

describe('grid math', () => {
  it('computes columns, card dimensions, and total height', () => {
    const layout = computeLayout({
      width: 640,
      minCardWidth: 150,
      gap: 10,
      metaHeight: 50,
      count: 10,
    });
    // (640 + 10) / (150 + 10) = 4.0625 -> 4 columns
    expect(layout.columns).toBe(4);
    // (640 - 30) / 4 = 152.5
    expect(layout.cardWidth).toBeCloseTo(152.5);
    expect(layout.rowHeight).toBeCloseTo(202.5);
    // 10 items / 4 cols = 3 rows -> 3 * 202.5 + 2 * 10 = 627.5
    expect(layout.totalHeight).toBeCloseTo(627.5);
  });

  it('always uses at least 1 column and handles 0 items', () => {
    const narrow = computeLayout({
      width: 80,
      minCardWidth: 180,
      gap: 12,
      metaHeight: 40,
      count: 0,
    });
    expect(narrow.columns).toBe(1);
    expect(narrow.cardWidth).toBe(80);
    expect(narrow.totalHeight).toBe(0);
    expect(visibleRange(narrow, 0, 500, 2)).toEqual({ start: 0, end: 0 });
  });

  it('computes visibleRange with overscan and clamps to count', () => {
    const layout = computeLayout({
      width: 420,
      minCardWidth: 100,
      gap: 10,
      metaHeight: 50,
      count: 22,
    });
    // 4 cols, cardWidth = (420 - 30)/4 = 97.5? Wait: (420+10)/(100+10)=3.9 -> 3 cols
    expect(layout.columns).toBe(3);
    // cardWidth = (420 - 20)/3 = 133.33, rowHeight = 183.33, stride = 193.33
    const stride = layout.rowHeight + layout.gap;

    // Top of list, viewport ~2 rows, overscan 1 -> rows 0..2 -> indices 0..9
    expect(visibleRange(layout, 0, stride * 2, 1)).toEqual({
      start: 0,
      end: 9,
    });

    // Scrolled to row 3, viewport 1 row, overscan 1 -> rows 2..4 -> indices 6..15
    expect(visibleRange(layout, stride * 3, stride, 1)).toEqual({
      start: 6,
      end: 15,
    });

    // Near bottom -> clamped at 22
    expect(visibleRange(layout, stride * 6, stride * 2, 2)).toEqual({
      start: 12,
      end: 22,
    });
  });

  it('computes cardRect in content coordinates', () => {
    const layout = computeLayout({
      width: 320,
      minCardWidth: 100,
      gap: 10,
      metaHeight: 40,
      count: 10,
    });
    // 3 columns, cardWidth = 100, rowHeight = 140
    expect(layout.columns).toBe(3);
    expect(cardRect(layout, 0)).toEqual({ x: 0, y: 0, width: 100, height: 140 });
    expect(cardRect(layout, 1)).toEqual({
      x: 110,
      y: 0,
      width: 100,
      height: 140,
    });
    expect(cardRect(layout, 4)).toEqual({
      x: 110,
      y: 150,
      width: 100,
      height: 140,
    });
  });

  it('finds all intersecting indices for marquee rect including off-screen rows', () => {
    const layout = computeLayout({
      width: 320,
      minCardWidth: 100,
      gap: 10,
      metaHeight: 40,
      count: 10,
    });
    // 3 columns, card 100x140, gap 10
    // Rect covering col 1..2, row 0..2
    expect(
      indicesInRect(layout, 10, { x: 120, y: 10, width: 150, height: 320 }),
    ).toEqual([1, 2, 4, 5, 7, 8]);

    // Rect purely inside horizontal gap (x: 101..109) -> empty
    expect(
      indicesInRect(layout, 10, { x: 101, y: 0, width: 8, height: 500 }),
    ).toEqual([]);

    // Rect purely inside vertical gap (y: 141..149) -> empty
    expect(
      indicesInRect(layout, 10, { x: 0, y: 141, width: 320, height: 8 }),
    ).toEqual([]);

    // Negative width/height (dragged up-left)
    expect(
      indicesInRect(layout, 10, { x: 250, y: 200, width: -130, height: -100 }),
    ).toEqual([1, 2, 4, 5]);
  });
});
