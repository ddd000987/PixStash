import { describe, expect, it } from 'vitest';
import {
  fitSize,
  placePreview,
  regularPageUrl,
  stepPage,
} from '../src/lib/library/preview';

const DATE = '2024/05/06/07/08/09';

describe('regularPageUrl', () => {
  it('builds the regular URL from the small thumbnail', () => {
    expect(
      regularPageUrl(
        `https://i.pximg.net/c/540x540_70/img-master/img/${DATE}/123_p0_master1200.jpg`,
        3,
      ),
    ).toBe(`https://i.pximg.net/img-master/img/${DATE}/123_p3_master1200.jpg`);
  });

  it('accepts square and custom crops', () => {
    const want = `https://i.pximg.net/img-master/img/${DATE}/123_p0_master1200.jpg`;
    expect(
      regularPageUrl(
        `https://i.pximg.net/c/250x250_80_a2/img-master/img/${DATE}/123_p0_square1200.jpg`,
        0,
      ),
    ).toBe(want);
    expect(
      regularPageUrl(
        `https://i.pximg.net/c/250x250_80_a2/custom-thumb/img/${DATE}/123_p0_custom1200.jpg`,
        0,
      ),
    ).toBe(want);
  });

  it('rejects other hosts and unknown shapes', () => {
    expect(regularPageUrl('', 0)).toBeNull();
    expect(regularPageUrl('not a url', 0)).toBeNull();
    expect(
      regularPageUrl(`https://example.com/img-master/img/${DATE}/123_p0_master1200.jpg`, 0),
    ).toBeNull();
    expect(
      regularPageUrl('https://i.pximg.net/user-profile/img/2024/01/01/00/00/00/1_170.jpg', 0),
    ).toBeNull();
  });
});

describe('fitSize', () => {
  it('scales down and keeps the ratio', () => {
    expect(fitSize({ width: 2000, height: 1000 }, { width: 500, height: 500 })).toEqual({
      width: 500,
      height: 250,
    });
  });

  it('never scales up', () => {
    expect(fitSize({ width: 300, height: 200 }, { width: 1000, height: 1000 })).toEqual({
      width: 300,
      height: 200,
    });
  });

  it('treats an unknown size as a square', () => {
    expect(fitSize({ width: 0, height: 0 }, { width: 400, height: 300 })).toEqual({
      width: 1,
      height: 1,
    });
  });
});

describe('stepPage', () => {
  it('wraps both ways', () => {
    expect(stepPage(0, -1, 4)).toBe(3);
    expect(stepPage(3, 1, 4)).toBe(0);
    expect(stepPage(1, 1, 4)).toBe(2);
    expect(stepPage(0, 1, 1)).toBe(0);
  });
});

describe('placePreview', () => {
  const viewport = { width: 1600, height: 900 };

  it('opens on the roomier side, centred on the card', () => {
    const p = placePreview({
      anchor: { left: 200, top: 400, width: 200, height: 200 },
      viewport,
      natural: { width: 600, height: 600 },
      footer: 32,
    });
    expect(p.side).toBe('right');
    expect(p.box.left).toBe(412);
    expect(p.image).toEqual({ width: 600, height: 600 });
    expect(p.box.top).toBe(Math.round(500 - 632 / 2));
  });

  it('goes left when the card is near the right edge', () => {
    const p = placePreview({
      anchor: { left: 1300, top: 100, width: 200, height: 200 },
      viewport,
      natural: { width: 800, height: 400 },
      footer: 0,
    });
    expect(p.side).toBe('left');
    expect(p.box.left + p.box.width).toBe(1300 - 12);
  });

  it('stays inside the viewport vertically', () => {
    const p = placePreview({
      anchor: { left: 100, top: 820, width: 150, height: 150 },
      viewport,
      natural: { width: 1000, height: 3000 },
      footer: 32,
    });
    expect(p.box.top).toBeGreaterThanOrEqual(16);
    expect(p.box.top + p.box.height).toBeLessThanOrEqual(900 - 16);
    expect(p.image.height).toBe(900 - 32 - 32);
  });

  it('covers the viewport centre when no side has room', () => {
    const p = placePreview({
      anchor: { left: 100, top: 100, width: 300, height: 300 },
      viewport: { width: 500, height: 600 },
      natural: { width: 400, height: 400 },
      footer: 0,
    });
    expect(p.side).toBe('over');
    expect(p.box.left).toBe(Math.round((500 - p.box.width) / 2));
  });

  it('uses a non-zero square fallback when natural size is unknown', () => {
    const p = placePreview({
      anchor: { left: 200, top: 400, width: 200, height: 200 },
      viewport,
      natural: { width: 0, height: 0 },
      footer: 0,
    });
    expect(p.image).toEqual({ width: 480, height: 480 });
    expect(p.box.width).toBe(480);
    expect(p.box.height).toBe(480);
  });
});
