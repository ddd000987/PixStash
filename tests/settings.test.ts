import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  clampHeartHoldMs,
  DEFAULT_SETTINGS,
  getSettings,
  HEART_HOLD_MS_MAX,
  HEART_HOLD_MS_MIN,
  normalizeThumbButtonStyle,
  setSettings,
} from '../src/lib/settings';

describe('heart mode settings', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('has expected defaults', async () => {
    expect(DEFAULT_SETTINGS.thumbButtonStyle).toBe('pixstash');
    expect(DEFAULT_SETTINGS.heartHoldMs).toBe(350);

    const s = await getSettings();
    expect(s.thumbButtonStyle).toBe('pixstash');
    expect(s.heartHoldMs).toBe(350);
  });

  it('clamps heartHoldMs to 200-1000 and handles invalid values', () => {
    expect(clampHeartHoldMs(50)).toBe(HEART_HOLD_MS_MIN);
    expect(clampHeartHoldMs(2000)).toBe(HEART_HOLD_MS_MAX);
    expect(clampHeartHoldMs(349.6)).toBe(350);
    expect(clampHeartHoldMs(Number.NaN)).toBe(350);
    expect(clampHeartHoldMs('350')).toBe(350);
    expect(clampHeartHoldMs(undefined, 500)).toBe(500);
  });

  it('falls back to pixstash for invalid stored thumbButtonStyle', async () => {
    expect(normalizeThumbButtonStyle('heart')).toBe('heart');
    expect(normalizeThumbButtonStyle('pixstash')).toBe('pixstash');
    expect(normalizeThumbButtonStyle('other')).toBe('pixstash');
    expect(normalizeThumbButtonStyle(123)).toBe('pixstash');

    await fakeBrowser.storage.local.set({
      settings: { thumbButtonStyle: 'invalid', heartHoldMs: 50 },
    });
    const loaded = await getSettings();
    expect(loaded.thumbButtonStyle).toBe('pixstash');
    expect(loaded.heartHoldMs).toBe(HEART_HOLD_MS_MIN);
  });

  it('sanitizes thumbButtonStyle and heartHoldMs on setSettings', async () => {
    const saved = await setSettings({
      thumbButtonStyle: 'heart',
      heartHoldMs: 1500,
    });
    expect(saved.thumbButtonStyle).toBe('heart');
    expect(saved.heartHoldMs).toBe(HEART_HOLD_MS_MAX);

    const bad = await setSettings({
      thumbButtonStyle: 'bogus' as unknown as 'pixstash',
      heartHoldMs: 100,
    });
    expect(bad.thumbButtonStyle).toBe('heart');
    expect(bad.heartHoldMs).toBe(HEART_HOLD_MS_MIN);
  });
});

describe('showCardActionButton setting', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('defaults to false and parses booleans safely', async () => {
    expect(DEFAULT_SETTINGS.showCardActionButton).toBe(false);
    expect((await getSettings()).showCardActionButton).toBe(false);

    await fakeBrowser.storage.local.set({
      settings: { showCardActionButton: 'yes' },
    });
    expect((await getSettings()).showCardActionButton).toBe(false);

    const saved = await setSettings({ showCardActionButton: true });
    expect(saved.showCardActionButton).toBe(true);
    expect((await getSettings()).showCardActionButton).toBe(true);

    const invalid = await setSettings({
      showCardActionButton: 'no' as unknown as boolean,
    });
    expect(invalid.showCardActionButton).toBe(true);
  });
});

describe('authorPreviewOnHover setting', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('defaults to true and sanitizes non-boolean values', async () => {
    expect(DEFAULT_SETTINGS.authorPreviewOnHover).toBe(true);
    expect((await getSettings()).authorPreviewOnHover).toBe(true);

    await fakeBrowser.storage.local.set({
      settings: { authorPreviewOnHover: 'no' },
    });
    expect((await getSettings()).authorPreviewOnHover).toBe(true);

    const saved = await setSettings({ authorPreviewOnHover: false });
    expect(saved.authorPreviewOnHover).toBe(false);
    expect((await getSettings()).authorPreviewOnHover).toBe(false);

    const invalid = await setSettings({
      authorPreviewOnHover: 'yes' as unknown as boolean,
    });
    expect(invalid.authorPreviewOnHover).toBe(false);
  });
});
