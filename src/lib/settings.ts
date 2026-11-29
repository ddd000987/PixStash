export type LanguageSetting = 'auto' | 'en' | 'zh-TW';
export type ThumbButtonStyle = 'pixstash' | 'heart';

export interface HotkeySettings {
  stash: string;
  stashWithPicker: string;
  stashWork: string;
  stashUser: string;
}

export interface Settings {
  language: LanguageSetting;
  hotkeys: HotkeySettings;
  cacheThumbnails: boolean;
  requestGapMs: number;
  showStashedMarkers: boolean;
  showPbdBadge: boolean;
  showLibraryButton: boolean;
  showImageStashButtons: boolean;
  showThumbStashButton: boolean;
  thumbButtonStyle: ThumbButtonStyle;
  heartHoldMs: number;
  showAuthorStashButton: boolean;
  radialHoldMs: number;
  blurR18: boolean;
  previewOnHover: boolean;
  showCardActionButton: boolean;
  autoSync: boolean;
  /** Include subscription items in All, Users, Works, Images and search (13.6). */
  showSubscriptionsInAll: boolean;
  /** Keep Pixiv bookmark info for deleted works (14). */
  keepPixivBookmarks: boolean;
}

export type SettingsPatch = Partial<Omit<Settings, 'hotkeys'>> & {
  hotkeys?: Partial<HotkeySettings>;
};

export const DEFAULT_SETTINGS: Settings = {
  language: 'auto',
  hotkeys: {
    stash: 'S',
    stashWithPicker: 'Shift+S',
    stashWork: 'Shift+W',
    stashUser: 'Shift+A',
  },
  cacheThumbnails: true,
  requestGapMs: 1000,
  showStashedMarkers: true,
  showPbdBadge: true,
  showLibraryButton: true,
  showImageStashButtons: true,
  showThumbStashButton: true,
  thumbButtonStyle: 'pixstash',
  heartHoldMs: 350,
  showAuthorStashButton: true,
  radialHoldMs: 150,
  blurR18: false,
  previewOnHover: true,
  showCardActionButton: false,
  autoSync: false,
  showSubscriptionsInAll: false,
  keepPixivBookmarks: false,
};

const STORAGE_KEY = 'settings';

const HOTKEY_KEYS: (keyof HotkeySettings)[] = [
  'stash',
  'stashWithPicker',
  'stashWork',
  'stashUser',
];

function mergeHotkeys(
  base: HotkeySettings,
  patch: unknown,
): HotkeySettings {
  const next: HotkeySettings = { ...base };
  if (patch && typeof patch === 'object') {
    const rec = patch as Record<string, unknown>;
    for (const key of HOTKEY_KEYS) {
      if (typeof rec[key] === 'string') {
        next[key] = rec[key];
      }
    }
  }
  return next;
}

export const RADIAL_HOLD_MS_MIN = 80;
export const RADIAL_HOLD_MS_MAX = 500;

export function clampRadialHoldMs(
  value: unknown,
  fallback: number = DEFAULT_SETTINGS.radialHoldMs,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(
    RADIAL_HOLD_MS_MAX,
    Math.max(RADIAL_HOLD_MS_MIN, Math.round(value)),
  );
}

export const HEART_HOLD_MS_MIN = 200;
export const HEART_HOLD_MS_MAX = 1000;

export function clampHeartHoldMs(
  value: unknown,
  fallback: number = DEFAULT_SETTINGS.heartHoldMs,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(
    HEART_HOLD_MS_MAX,
    Math.max(HEART_HOLD_MS_MIN, Math.round(value)),
  );
}

export function normalizeThumbButtonStyle(
  value: unknown,
  fallback: ThumbButtonStyle = DEFAULT_SETTINGS.thumbButtonStyle,
): ThumbButtonStyle {
  return value === 'pixstash' || value === 'heart' ? value : fallback;
}

function mergeSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_SETTINGS,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
    };
  }
  const obj = raw as SettingsPatch;
  return {
    ...DEFAULT_SETTINGS,
    ...obj,
    showCardActionButton:
      typeof obj.showCardActionButton === 'boolean'
        ? obj.showCardActionButton
        : DEFAULT_SETTINGS.showCardActionButton,
    thumbButtonStyle: normalizeThumbButtonStyle(obj.thumbButtonStyle),
    heartHoldMs: clampHeartHoldMs(obj.heartHoldMs),
    radialHoldMs: clampRadialHoldMs(obj.radialHoldMs),
    hotkeys: mergeHotkeys(DEFAULT_SETTINGS.hotkeys, obj.hotkeys),
  };
}

export async function getSettings(): Promise<Settings> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  return mergeSettings(result[STORAGE_KEY]);
}

export async function setSettings(patch: SettingsPatch): Promise<Settings> {
  const current = await getSettings();
  const next: Settings = {
    ...current,
    ...patch,
    showCardActionButton:
      typeof patch.showCardActionButton === 'boolean'
        ? patch.showCardActionButton
        : current.showCardActionButton,
    thumbButtonStyle: normalizeThumbButtonStyle(
      patch.thumbButtonStyle ?? current.thumbButtonStyle,
      current.thumbButtonStyle,
    ),
    heartHoldMs: clampHeartHoldMs(
      patch.heartHoldMs ?? current.heartHoldMs,
      current.heartHoldMs,
    ),
    radialHoldMs: clampRadialHoldMs(
      patch.radialHoldMs ?? current.radialHoldMs,
      current.radialHoldMs,
    ),
    hotkeys: mergeHotkeys(current.hotkeys, patch.hotkeys),
  };
  await browser.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

export function onSettingsChanged(cb: (settings: Settings) => void): () => void {
  const listener = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'local') return;
    const change = changes[STORAGE_KEY];
    if (!change) return;
    cb(mergeSettings(change.newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    browser.storage.onChanged.removeListener(listener);
  };
}
