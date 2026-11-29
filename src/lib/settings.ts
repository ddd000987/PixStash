export type LanguageSetting = 'auto' | 'en' | 'zh-TW';
export type ThumbButtonStyle = 'pixstash' | 'heart';
export type ThemeSetting = 'auto' | 'light' | 'dark';
export type GridLayoutSetting = 'justified' | 'square';
export type CardInfoSetting = 'always' | 'hover' | 'hidden';
/** What choosing a folder in the radial menu does with the other folders. */
export type RadialFolderAction = 'copy' | 'move';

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
  radialFolderAction: RadialFolderAction;
  blurR18: boolean;
  previewOnHover: boolean;
  authorPreviewOnHover: boolean;
  showCardActionButton: boolean;
  autoSync: boolean;
  /** Include subscription items in All, Users, Works, Images and search (13.6). */
  showSubscriptionsInAll: boolean;
  /** Keep Pixiv bookmark info for deleted works (14). */
  keepPixivBookmarks: boolean;
  /** Library page color theme. */
  theme: ThemeSetting;
  /** Library grid: justified rows keep aspect ratios; square crops. */
  gridLayout: GridLayoutSetting;
  /** Library grid size in px: row height (justified) or min card width (square). */
  gridSize: number;
  /** When card titles and authors show on library cards. */
  cardInfo: CardInfoSetting;
  sidebarCollapsed: boolean;
  /** Detail panel docks beside the grid instead of floating over it. */
  detailPinned: boolean;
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
  radialFolderAction: 'copy',
  blurR18: false,
  previewOnHover: true,
  authorPreviewOnHover: true,
  showCardActionButton: false,
  autoSync: false,
  showSubscriptionsInAll: false,
  keepPixivBookmarks: false,
  theme: 'auto',
  gridLayout: 'justified',
  gridSize: 200,
  cardInfo: 'hover',
  sidebarCollapsed: false,
  detailPinned: false,
};

const STORAGE_KEY = 'settings';

const HOTKEY_KEYS: (keyof HotkeySettings)[] = [
  'stash',
  'stashWithPicker',
  'stashWork',
  'stashUser',
];

function mergeHotkeys(base: HotkeySettings, patch: unknown): HotkeySettings {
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

export const GRID_SIZE_MIN = 120;
export const GRID_SIZE_MAX = 360;

export function clampGridSize(
  value: unknown,
  fallback: number = DEFAULT_SETTINGS.gridSize,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(GRID_SIZE_MAX, Math.max(GRID_SIZE_MIN, Math.round(value)));
}

function oneOf<T extends string>(
  value: unknown,
  options: readonly T[],
  fallback: T,
): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

const THEMES = ['auto', 'light', 'dark'] as const;
const GRID_LAYOUTS = ['justified', 'square'] as const;
const CARD_INFOS = ['always', 'hover', 'hidden'] as const;
export const RADIAL_FOLDER_ACTIONS = ['copy', 'move'] as const;

/** Re-validates the layout and theme fields after a merge. */
function normalizeDisplay(next: Settings, fallback: Settings): Settings {
  return {
    ...next,
    theme: oneOf(next.theme, THEMES, fallback.theme),
    gridLayout: oneOf(next.gridLayout, GRID_LAYOUTS, fallback.gridLayout),
    gridSize: clampGridSize(next.gridSize, fallback.gridSize),
    cardInfo: oneOf(next.cardInfo, CARD_INFOS, fallback.cardInfo),
    radialFolderAction: oneOf(
      next.radialFolderAction,
      RADIAL_FOLDER_ACTIONS,
      fallback.radialFolderAction,
    ),
    sidebarCollapsed:
      typeof next.sidebarCollapsed === 'boolean'
        ? next.sidebarCollapsed
        : fallback.sidebarCollapsed,
    detailPinned:
      typeof next.detailPinned === 'boolean'
        ? next.detailPinned
        : fallback.detailPinned,
  };
}

function mergeSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_SETTINGS,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
    };
  }
  const obj = raw as SettingsPatch;
  return normalizeDisplay(
    {
      ...DEFAULT_SETTINGS,
      ...obj,
      authorPreviewOnHover:
        typeof obj.authorPreviewOnHover === 'boolean'
          ? obj.authorPreviewOnHover
          : DEFAULT_SETTINGS.authorPreviewOnHover,
      showCardActionButton:
        typeof obj.showCardActionButton === 'boolean'
          ? obj.showCardActionButton
          : DEFAULT_SETTINGS.showCardActionButton,
      thumbButtonStyle: normalizeThumbButtonStyle(obj.thumbButtonStyle),
      heartHoldMs: clampHeartHoldMs(obj.heartHoldMs),
      radialHoldMs: clampRadialHoldMs(obj.radialHoldMs),
      hotkeys: mergeHotkeys(DEFAULT_SETTINGS.hotkeys, obj.hotkeys),
    },
    DEFAULT_SETTINGS,
  );
}

export async function getSettings(): Promise<Settings> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  return mergeSettings(result[STORAGE_KEY]);
}

export async function setSettings(patch: SettingsPatch): Promise<Settings> {
  const current = await getSettings();
  const next: Settings = normalizeDisplay(
    {
      ...current,
      ...patch,
      authorPreviewOnHover:
        typeof patch.authorPreviewOnHover === 'boolean'
          ? patch.authorPreviewOnHover
          : current.authorPreviewOnHover,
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
    },
    current,
  );
  await browser.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

export function onSettingsChanged(
  cb: (settings: Settings) => void,
): () => void {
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
