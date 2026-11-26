import { liveQuery } from 'dexie';
import type { ExportRequest } from '../../lib/backup/types';
import type { SyncChoice } from '../../lib/cloud/sync';
import { db } from '../../lib/db';
import {
  resolveLanguage,
  setLanguage,
  t,
  type Language,
} from '../../lib/i18n';
import {
  buildMembershipIndex,
  collectAuthors,
  collectTags,
  DEFAULT_FILTERS,
  queryItems,
  type Filters,
  type Sort,
  type View,
} from '../../lib/library/query';
import {
  clickSelect,
  createSelection,
  marqueeSelect,
  pruneSelection,
  type SelectionState,
} from '../../lib/library/selection';
import { createThumbLoader } from '../../lib/library/thumbs';
import {
  sendRequest,
  type AnyRequest,
  type ErrorResult,
  type RequestMap,
} from '../../lib/messages';
import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChanged,
  setSettings,
  type Settings,
  type SettingsPatch,
} from '../../lib/settings';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
} from '../../lib/types';
import { PreviewState } from './preview.svelte';

export interface ToastItem {
  id: number;
  message: string;
  kind: 'info' | 'error';
}

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
}

export interface ConfirmDialogState extends ConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

export interface ExportDialogState {
  request: ExportRequest;
  label: string;
}

export interface ImportDialogState {
  file: File;
}

export interface SyncChoiceDialogState {
  resolve: (choice: SyncChoice | null) => void;
}

const KNOWN_ERROR_CODES = new Set([
  'emptyName',
  'nameTooLong',
  'duplicateName',
  'unknownCategory',
  'unknownFolder',
  'builtinFolder',
  'invalidOrder',
  'notFound',
  'noteTooLong',
  'tooMany',
  'fetchFailed',
]);

const initialLang = resolveLanguage('auto');
setLanguage(initialLang);

export class LibraryState {
  items = $state.raw<Item[]>([]);
  folderItems = $state.raw<FolderItem[]>([]);
  folders = $state.raw<Folder[]>([]);
  categories = $state.raw<Category[]>([]);
  thumbKeys = $state.raw<string[]>([]);

  settings = $state<Settings>({
    ...DEFAULT_SETTINGS,
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
  });
  activeLang = $state<Language>(initialLang);

  view = $state<View>({ kind: 'all' });
  filters = $state<Filters>({
    ...DEFAULT_FILTERS,
    kinds: [],
    tags: [],
  });
  sort = $state<Sort>('addedDesc');
  settingsOpen = $state<boolean>(false);

  selection = $state<SelectionState>(createSelection());
  focusedKey = $state<string | null>(null);
  /** When on, a plain click on a card toggles its selection. */
  selectMode = $state<boolean>(false);

  toasts = $state<ToastItem[]>([]);
  confirmDialog = $state<ConfirmDialogState | null>(null);
  exportDialog = $state.raw<ExportDialogState | null>(null);
  libraryImportDialog = $state.raw<ImportDialogState | null>(null);
  partImportDialog = $state.raw<ImportDialogState | null>(null);
  linkImportDialog = $state.raw<{ open: true } | null>(null);
  syncChoiceDialog = $state<SyncChoiceDialogState | null>(null);

  thumbVersion = $state<number>(0);
  readonly thumbLoader = createThumbLoader(db, { max: 800 });
  readonly preview = new PreviewState(this);

  private nextToastId = 1;
  private toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private pushedSettingsHash = false;

  readonly membershipIndex = $derived(buildMembershipIndex(this.folderItems));

  readonly filteredItems = $derived(
    queryItems(
      this.items,
      this.membershipIndex,
      this.view,
      this.filters,
      this.sort,
    ),
  );

  readonly orderedKeys = $derived(this.filteredItems.map((i) => i.key));

  readonly itemByKey = $derived(new Map(this.items.map((i) => [i.key, i])));

  readonly allTags = $derived(collectTags(this.items));

  readonly allAuthors = $derived(collectAuthors(this.items));

  /** Number of items of each type, for the sidebar. */
  readonly typeCounts = $derived.by(() => {
    const counts = { user: 0, work: 0, image: 0 };
    for (const item of this.items) counts[item.type] += 1;
    return counts;
  });

  readonly unsortedFolder = $derived(
    this.folders.find((f) => f.id === UNSORTED_FOLDER_ID) ?? null,
  );

  readonly focusedItem = $derived(
    this.focusedKey ? (this.itemByKey.get(this.focusedKey) ?? null) : null,
  );

  /** Heading for the current grid view. */
  readonly viewTitle = $derived.by((): string => {
    const view = this.view;
    switch (view.kind) {
      case 'all':
        return this.tr('sidebar.all');
      case 'users':
        return this.tr('sidebar.users');
      case 'works':
        return this.tr('sidebar.works');
      case 'images':
        return this.tr('sidebar.images');
      case 'folder':
        return this.folderDisplayName(this.folders.find((f) => f.id === view.id));
    }
  });

  tr = (key: string, params?: Record<string, string | number>): string => {
    void this.activeLang;
    return t(key, params);
  };

  folderDisplayName = (folder: Folder | null | undefined): string => {
    if (!folder) return '';
    if (folder.id === UNSORTED_FOLDER_ID && !folder.name) {
      return this.tr('folder.unsorted');
    }
    return folder.name;
  };

  itemTitle = (item: Item): string => {
    if (item.type === 'user') {
      return item.snapshot.name || this.tr('unknownUser');
    }
    return item.snapshot.title || this.tr('untitled');
  };

  getThumbUrl = (key: string): string | null | undefined => {
    void this.thumbVersion;
    return this.thumbLoader.get(key);
  };

  init(): () => void {
    const cleanups: (() => void)[] = [];

    // Sync settings
    let alive = true;
    const applySettings = (next: Settings) => {
      this.settings = next;
      const resolved = resolveLanguage(next.language);
      setLanguage(resolved);
      this.activeLang = resolved;
    };
    void getSettings().then((s) => {
      if (alive) applySettings(s);
    });
    cleanups.push(onSettingsChanged(applySettings));

    // Sync URL hash for settings view
    const syncHash = () => {
      this.settingsOpen = window.location.hash === '#settings';
      if (!this.settingsOpen) {
        this.pushedSettingsHash = false;
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    cleanups.push(() => window.removeEventListener('hashchange', syncHash));

    // Subscribe to thumb loader updates
    cleanups.push(
      this.thumbLoader.subscribe(() => {
        this.thumbVersion += 1;
      }),
    );

    // Dexie liveQueries
    const subItems = liveQuery(() => db.items.toArray()).subscribe({
      next: (rows) => {
        this.items = rows;
      },
      error: (err) => console.error('Failed to query items:', err),
    });
    const subFolderItems = liveQuery(() => db.folderItems.toArray()).subscribe({
      next: (rows) => {
        this.folderItems = rows;
      },
      error: (err) => console.error('Failed to query folderItems:', err),
    });
    const subFolders = liveQuery(() =>
      db.folders.orderBy('order').toArray(),
    ).subscribe({
      next: (rows) => {
        this.folders = rows;
        // If currently viewing a deleted folder, return to All
        const currentView = this.view;
        if (
          currentView.kind === 'folder' &&
          !rows.some((f) => f.id === currentView.id)
        ) {
          this.setView({ kind: 'all' });
        }
      },
      error: (err) => console.error('Failed to query folders:', err),
    });
    const subCategories = liveQuery(() =>
      db.categories.orderBy('order').toArray(),
    ).subscribe({
      next: (rows) => {
        this.categories = rows;
      },
      error: (err) => console.error('Failed to query categories:', err),
    });
    const subThumbs = liveQuery(() =>
      db.thumbs.toCollection().primaryKeys(),
    ).subscribe({
      next: (keys) => {
        this.thumbKeys = keys as string[];
        this.thumbLoader.invalidateMissing();
      },
      error: (err) => console.error('Failed to query thumbs:', err),
    });

    cleanups.push(
      () => subItems.unsubscribe(),
      () => subFolderItems.unsubscribe(),
      () => subFolders.unsubscribe(),
      () => subCategories.unsubscribe(),
      () => subThumbs.unsubscribe(),
      () => {
        alive = false;
        this.preview.dispose();
        this.thumbLoader.dispose();
        for (const timer of this.toastTimers.values()) {
          clearTimeout(timer);
        }
        this.toastTimers.clear();
      },
    );

    return () => {
      for (const fn of cleanups) fn();
    };
  }

  async updateSettings(patch: SettingsPatch): Promise<void> {
    const next = await setSettings(patch);
    this.settings = next;
    const resolved = resolveLanguage(next.language);
    setLanguage(resolved);
    this.activeLang = resolved;
  }

  openSettings(): void {
    if (window.location.hash !== '#settings') {
      this.pushedSettingsHash = true;
      window.location.hash = '#settings';
    }
    this.settingsOpen = true;
  }

  closeSettings(): void {
    if (window.location.hash === '#settings') {
      if (this.pushedSettingsHash) {
        this.pushedSettingsHash = false;
        window.history.back();
      } else {
        window.location.hash = '';
      }
    }
    this.settingsOpen = false;
  }

  setView(next: View): void {
    this.view = next;
    this.clearSelection();
    this.focusedKey = null;
    if (this.settingsOpen) {
      this.closeSettings();
    }
  }

  clearFilters(): void {
    this.filters = {
      ...DEFAULT_FILTERS,
      kinds: [],
      tags: [],
    };
  }

  addTagFilter(tag: string): void {
    if (!this.filters.tags.includes(tag)) {
      this.filters = {
        ...this.filters,
        tags: [...this.filters.tags, tag],
      };
    }
  }

  removeTagFilter(tag: string): void {
    this.filters = {
      ...this.filters,
      tags: this.filters.tags.filter((tItem) => tItem !== tag),
    };
  }

  /**
   * Card click. Plain click shows the item in the detail panel. Selection
   * only changes with Ctrl/Cmd, Shift, or while select mode is on.
   */
  clickCard(key: string, opts: { shift?: boolean; toggle?: boolean }): void {
    const shift = opts.shift === true;
    const toggle = opts.toggle === true;
    if (!shift && !toggle && !this.selectMode) {
      this.focusedKey = key;
      return;
    }
    this.selection = clickSelect(this.selection, this.orderedKeys, key, {
      shift,
      // In select mode clicks add to the selection instead of replacing it.
      toggle: toggle || this.selectMode,
    });
  }

  setSelectMode(on: boolean): void {
    this.selectMode = on;
    if (!on) {
      this.selection = createSelection();
    }
  }

  selectAllVisible(): void {
    const keys = this.orderedKeys;
    this.selection = {
      selected: new Set(keys),
      anchor: keys[0] ?? null,
    };
  }

  applyMarquee(
    base: SelectionState,
    keysInRect: readonly string[],
    additive: boolean,
  ): void {
    this.selection = marqueeSelect(base, keysInRect, additive);
  }

  clearSelection(): void {
    this.selection = createSelection();
  }

  closeDetail(): void {
    this.focusedKey = null;
  }

  pruneSelectionToVisible(): void {
    const visible = new Set(this.orderedKeys);
    let needsPrune = false;
    for (const k of this.selection.selected) {
      if (!visible.has(k)) {
        needsPrune = true;
        break;
      }
    }
    if (
      !needsPrune &&
      this.selection.anchor !== null &&
      !visible.has(this.selection.anchor)
    ) {
      needsPrune = true;
    }
    if (needsPrune) {
      this.selection = pruneSelection(this.selection, visible);
    }
    if (this.focusedKey && !this.itemByKey.has(this.focusedKey)) {
      this.focusedKey = null;
    }
  }

  pushToast(
    message: string,
    kind: 'info' | 'error' = 'info',
    durationMs = 4000,
  ): number {
    const id = this.nextToastId++;
    this.toasts = [...this.toasts, { id, message, kind }];
    if (durationMs > 0) {
      const timer = setTimeout(() => {
        this.dismissToast(id);
      }, durationMs);
      this.toastTimers.set(id, timer);
    }
    return id;
  }

  dismissToast(id: number): void {
    const timer = this.toastTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.toastTimers.delete(id);
    }
    this.toasts = this.toasts.filter((toast) => toast.id !== id);
  }

  confirm(opts: ConfirmOptions): Promise<boolean> {
    if (this.confirmDialog) {
      this.confirmDialog.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      this.confirmDialog = {
        ...opts,
        resolve: (ok) => {
          this.confirmDialog = null;
          resolve(ok);
        },
      };
    });
  }

  askSyncChoice(): Promise<SyncChoice | null> {
    if (this.syncChoiceDialog) {
      this.syncChoiceDialog.resolve(null);
    }
    return new Promise<SyncChoice | null>((resolve) => {
      this.syncChoiceDialog = {
        resolve: (choice) => {
          this.syncChoiceDialog = null;
          resolve(choice);
        },
      };
    });
  }

  openExport(request: ExportRequest, label: string): void {
    this.exportDialog = { request, label };
  }

  closeExport(): void {
    this.exportDialog = null;
  }

  openLibraryImport(file: File): void {
    this.libraryImportDialog = { file };
  }

  closeLibraryImport(): void {
    this.libraryImportDialog = null;
  }

  openPartImport(file: File): void {
    this.partImportDialog = { file };
  }

  closePartImport(): void {
    this.partImportDialog = null;
  }

  openLinkImport(): void {
    this.linkImportDialog = { open: true };
  }

  closeLinkImport(): void {
    this.linkImportDialog = null;
  }

  formatError(err: ErrorResult | null | undefined): string {
    if (!err) return this.tr('error.generic');
    if (err.error === 'fetchFailed') {
      return err.message
        ? this.tr('error.fetchFailedDetail', { message: err.message })
        : this.tr('error.fetchFailed');
    }
    if (KNOWN_ERROR_CODES.has(err.error)) {
      return this.tr(`error.${err.error}`);
    }
    if (err.message) {
      return this.tr('error.genericDetail', { message: err.message });
    }
    return this.tr('error.generic');
  }

  async runRequest<R extends AnyRequest>(
    request: R,
  ): Promise<Extract<RequestMap[R['type']]['response'], { ok: true }> | null> {
    try {
      const res = await sendRequest(request);
      if (!res || !res.ok) {
        this.pushToast(this.formatError(res as ErrorResult | undefined), 'error');
        return null;
      }
      return res as Extract<RequestMap[R['type']]['response'], { ok: true }>;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.pushToast(
        this.tr('error.genericDetail', { message }),
        'error',
      );
      return null;
    }
  }
}
