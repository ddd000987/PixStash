import en from '../locales/en.json';
import zhTW from '../locales/zh-TW.json';
import type { LanguageSetting } from './settings';

export type Language = 'en' | 'zh-TW';

const dictionaries: Record<Language, Record<string, string>> = {
  en,
  'zh-TW': zhTW,
};

let currentLanguage: Language = 'en';

export function resolveLanguage(
  setting: LanguageSetting,
  navigatorLanguages: readonly string[] = typeof navigator !== 'undefined'
    ? navigator.languages?.length
      ? navigator.languages
      : [navigator.language]
    : ['en'],
): Language {
  if (setting === 'en' || setting === 'zh-TW') return setting;

  for (const raw of navigatorLanguages) {
    const lang = raw.toLowerCase();
    if (
      lang === 'zh-tw' ||
      lang === 'zh-hk' ||
      lang === 'zh-mo' ||
      lang.startsWith('zh-hant')
    ) {
      return 'zh-TW';
    }
    if (lang === 'en' || lang.startsWith('en-')) {
      return 'en';
    }
  }
  return 'en';
}

export function setLanguage(lang: Language): void {
  currentLanguage = lang;
}

export function getLanguage(): Language {
  return currentLanguage;
}

export function t(
  key: string,
  params?: Record<string, string | number>,
): string {
  const template =
    dictionaries[currentLanguage][key] ?? dictionaries.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : match,
  );
}
