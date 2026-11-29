import { describe, expect, it } from 'vitest';
import {
  AUTHOR_CARD_GAP,
  AUTHOR_CARD_MARGIN,
  AUTHOR_CARD_WIDTH,
  placeAuthorCard,
} from '../src/lib/library/authorCard';

describe('placeAuthorCard', () => {
  const viewport = { width: 1280, height: 800 };
  const card = { width: AUTHOR_CARD_WIDTH, height: 260 };

  it('places below and horizontally centred on the trigger with an 8 px gap', () => {
    const p = placeAuthorCard({
      anchor: { left: 500, top: 200, width: 100, height: 20 },
      viewport,
      card,
    });
    expect(p.side).toBe('below');
    expect(p.top).toBe(200 + 20 + AUTHOR_CARD_GAP);
    expect(p.left).toBe(550 - AUTHOR_CARD_WIDTH / 2);
    expect(p.width).toBe(AUTHOR_CARD_WIDTH);
  });

  it('flips above when there is not enough room below', () => {
    const p = placeAuthorCard({
      anchor: { left: 500, top: 680, width: 100, height: 20 },
      viewport,
      card,
    });
    expect(p.side).toBe('above');
    expect(p.top).toBe(680 - AUTHOR_CARD_GAP - card.height);
  });

  it('clamps horizontally inside the 12 px viewport margin', () => {
    const nearLeft = placeAuthorCard({
      anchor: { left: 10, top: 200, width: 40, height: 20 },
      viewport,
      card,
    });
    expect(nearLeft.left).toBe(AUTHOR_CARD_MARGIN);

    const nearRight = placeAuthorCard({
      anchor: { left: 1220, top: 200, width: 40, height: 20 },
      viewport,
      card,
    });
    expect(nearRight.left + nearRight.width).toBe(
      viewport.width - AUTHOR_CARD_MARGIN,
    );
  });

  it('clamps vertically inside the viewport when neither side fits fully', () => {
    const p = placeAuthorCard({
      anchor: { left: 400, top: 180, width: 100, height: 20 },
      viewport: { width: 1280, height: 320 },
      card: { width: AUTHOR_CARD_WIDTH, height: 260 },
    });
    expect(p.top).toBeGreaterThanOrEqual(AUTHOR_CARD_MARGIN);
    expect(p.top + 260).toBeLessThanOrEqual(320 - AUTHOR_CARD_MARGIN);
  });

  it('shrinks card width to fit narrow viewports within margins', () => {
    const p = placeAuthorCard({
      anchor: { left: 50, top: 100, width: 80, height: 20 },
      viewport: { width: 300, height: 600 },
      card,
    });
    expect(p.width).toBe(300 - AUTHOR_CARD_MARGIN * 2);
    expect(p.left).toBe(AUTHOR_CARD_MARGIN);
  });
});
