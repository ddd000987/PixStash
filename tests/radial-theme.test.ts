import { describe, expect, it } from 'vitest';
import { OVERLAY_THEME_CSS } from '../src/lib/radial/theme';

describe('overlay theme palette', () => {
  it('applies dark variables for the system theme and the forced dark theme', () => {
    expect(OVERLAY_THEME_CSS).toContain('@media (prefers-color-scheme: dark)');
    expect(OVERLAY_THEME_CSS).toContain(":host(:not([data-theme='light']))");
    expect(OVERLAY_THEME_CSS).toContain(":host([data-theme='dark'])");
  });
});
