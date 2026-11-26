import { beforeEach, describe, expect, it } from 'vitest';
import { resolveLanguage, setLanguage, t } from '../src/lib/i18n';
import en from '../src/locales/en.json';
import zhTW from '../src/locales/zh-TW.json';

describe('resolveLanguage', () => {
  it('respects explicit settings', () => {
    expect(resolveLanguage('en', ['zh-TW'])).toBe('en');
    expect(resolveLanguage('zh-TW', ['en-US'])).toBe('zh-TW');
  });

  it('resolves Traditional Chinese locales for auto', () => {
    expect(resolveLanguage('auto', ['zh-TW'])).toBe('zh-TW');
    expect(resolveLanguage('auto', ['zh-HK'])).toBe('zh-TW');
    expect(resolveLanguage('auto', ['zh-MO'])).toBe('zh-TW');
    expect(resolveLanguage('auto', ['zh-Hant-TW'])).toBe('zh-TW');
    expect(resolveLanguage('auto', ['ja', 'zh-TW'])).toBe('zh-TW');
  });

  it('falls back to en for other locales', () => {
    expect(resolveLanguage('auto', ['en-US', 'zh-TW'])).toBe('en');
    expect(resolveLanguage('auto', ['zh-CN'])).toBe('en');
    expect(resolveLanguage('auto', ['ja-JP'])).toBe('en');
    expect(resolveLanguage('auto', [])).toBe('en');
  });
});

describe('t', () => {
  beforeEach(() => {
    setLanguage('en');
  });

  it('substitutes placeholders', () => {
    const enLabel = t('label.work', { title: 'Sky' });
    expect(t('toast.saved', { label: enLabel, folder: 'Unsorted' })).toBe(
      'Saved Sky to Unsorted',
    );
    setLanguage('zh-TW');
    const zhLabel = t('label.work', { title: 'Sky' });
    expect(t('toast.saved', { label: zhLabel, folder: '未整理' })).toBe(
      '已將「Sky」存到「未整理」',
    );
  });

  it('returns the key itself when missing in all locales', () => {
    setLanguage('zh-TW');
    expect(t('nonexistent.key')).toBe('nonexistent.key');
  });

  it('keeps en.json and zh-TW.json key sets identical', () => {
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zhTW).sort();
    expect(zhKeys).toEqual(enKeys);
  });
});
