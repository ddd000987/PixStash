import { liveQuery } from 'dexie';
import type { ExportRequest } from '../../lib/backup/types';
import { getAuth, hasSignIn } from '../../lib/cloud/auth';
import type { SyncChoice } from '../../lib/cloud/sync';
import type {
  CloudAccount,
  PartKind,
  Publication,
  Subscription,
} from '../../lib/cloud/types';
import { db } from '../../lib/db';
import {
  resolveLanguage,
  setLanguage,
  t,
  type Language,
} from '../../lib/i18n';
import {
  bookmarkToWorkItem,
  DEFAULT_ARCHIVE_FILTERS,
  queryArchiveBookmarks,
  type ArchiveFilters,
} from '../../lib/library/archiveQuery';
import {
  buildMembershipIndex,
  collectAuthors,
  collectTags,
  DEFAULT_FILTERS,
  queryItems,
  type Filters,
  type MembershipIndex,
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
  AUTHOR_PAGE_SIZE,
  authorPageCount,
  authorPageIds,
  authorTabIds,
  type AuthorTab,
  type AuthorWorkIds,
} from '../../lib/pixiv/userWorks';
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
  itemKey,
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
  type PixivBookmark,
  type UserItem,
  type UserSnapshot,
  type WorkItem,
} from '../../lib/types';
import { AuthorCardState } from './authorCardState.svelte';
import { PreviewState } from './preview.svelte';

export interface AuthorProfile extends AuthorWorkIds {
  userId: string;
  user: UserSnapshot;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  kind: 'info' | 'error';
  action?: ToastAction;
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

export interface PublishDialogState {
  kind: PartKind;
  sourceId: string;
  name: string;
}

function parseCloudAccount(raw: unknown): CloudAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.email === 'string' &&
    rec.email.length > 0 &&
    typeof rec.name === 'string'
  ) {
    return { email: rec.email, name: rec.name };
  }
  return null;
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
  'sourceDeleted',
  'alreadyPublished',
  'alreadySubscribed',
  'notPart',
]);

const CLOUD_ERROR_CODES = new Set([
  'authRequired',
  'notConfigured',
  'network',
  'rateLimited',
  'forbidden',
]);

const initialLang = resolveLanguage('auto');
setLanguage(initialLang);

export const SETTINGS_CATEGORIES = [
  'general',
  'hotkeys',
  'pixiv',
  'archive',
  'storage',
  'cloud',
] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];

export class LibraryState {
  items = $state.raw<Item[]>([]);
  folderItems = $state.raw<FolderItem[]>([]);
  folders = $state.raw<Folder[]>([]);
  categories = $state.raw<Category[]>([]);
  thumbKeys = $state.raw<string[]>([]);
  publications = $state.raw<Publication[]>([]);
  subscriptions = $state.raw<Subscription[]>([]);
  pixivBookmarks = $state.raw<PixivBookmark[]>([]);
  archiveThumbKeys = $state.raw<string[]>([]);
  cloudAccount = $state<CloudAccount | null>(null);

  settings = $state<Settings>({
    ...DEFAULT_SETTINGS,
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
  });
  activeLang = $state<Language>(initialLang);

  view = $state<View>({ kind: 'all' });
  filters = $state<Filters>({
    ...DEFAULT_FILTERS,
    kinds: [],
    ratings: [],
    tags: [],
  });
  archiveFilters = $state<ArchiveFilters>({ ...DEFAULT_ARCHIVE_FILTERS });
  sort = $state<Sort>('addedDesc');
  settingsOpen = $state<boolean>(false);
  /** Category shown on the settings page. */
  settingsCategory = $state<SettingsCategory>('general');

  /** Author view (SPEC 7.3): profile of the shown author, null while loading. */
  authorProfile = $state.raw<AuthorProfile | null>(null);
  authorTab = $state<AuthorTab>('all');
  authorPage = $state<number>(1);
  /** Fetched works of the shown author, by illust id. */
  authorWorks = $state.raw<ReadonlyMap<string, WorkItem>>(new Map());
  authorLoading = $state<boolean>(false);
  authorError = $state<string | null>(null);
  /** View to go back to from the author view. */
  authorReturnView = $state.raw<View>({ kind: 'all' });
  private authorToken = 0;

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
  publishDialog = $state.raw<PublishDialogState | null>(null);
  subscribeDialog = $state.raw<{ open: true } | null>(null);

  readonly hasOpenDialog = $derived(
    Boolean(
      this.confirmDialog ||
        this.exportDialog ||
        this.libraryImportDialog ||
        this.partImportDialog ||
        this.linkImportDialog ||
        this.syncChoiceDialog ||
        this.publishDialog ||
        this.subscribeDialog,
    ),
  );

  thumbVersion = $state<number>(0);
  readonly thumbLoader = createThumbLoader(db, { max: 800 });
  readonly preview = new PreviewState(this);
  readonly authorCard = new AuthorCardState(this);

  private nextToastId = 1;
  private toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private pushedSettingsHash = false;

  readonly membershipIndex = $derived(buildMembershipIndex(this.folderItems));

  readonly ownItemByKey = $derived(new Map(this.items.map((i) => [i.key, i])));

  readonly subscriptionData = $derived.by(() => {
    const itemByKey = new Map<string, Item>();
    const nameByKey = new Map<string, string>();
    const indices = new Map<string, MembershipIndex>();

    for (const sub of this.subscriptions) {
      if (!sub.data) continue;
      indices.set(sub.id, buildMembershipIndex(sub.data.folderItems));
      for (const item of sub.data.items) {
        if (!itemByKey.has(item.key)) {
          itemByKey.set(item.key, item);
          nameByKey.set(item.key, sub.name);
        }
      }
    }

    return { itemByKey, nameByKey, indices };
  });

  readonly archiveData = $derived.by(() => {
    const bookmarkByKey = new Map<string, PixivBookmark>();
    const itemByKey = new Map<string, WorkItem>();
    if (!this.settings.keepPixivBookmarks) {
      return { bookmarkByKey, itemByKey };
    }
    for (const bookmark of this.pixivBookmarks) {
      const key = itemKey.work(bookmark.illustId);
      bookmarkByKey.set(key, bookmark);
      itemByKey.set(key, bookmarkToWorkItem(bookmark));
    }
    return { bookmarkByKey, itemByKey };
  });

  /** The shown author as an item: the own one when stashed. */
  readonly authorUserItem = $derived.by((): UserItem | null => {
    const view = this.view;
    if (view.kind !== 'author') return null;
    const own = this.ownItemByKey.get(itemKey.user(view.userId));
    if (own?.type === 'user') return own;
    const profile = this.authorProfile;
    return {
      key: itemKey.user(view.userId),
      type: 'user',
      pixivId: view.userId,
      snapshot:
        profile?.userId === view.userId
          ? profile.user
          : { name: '', avatarUrl: '', fetchedAt: 0 },
      addedAt: 0,
    };
  });

  /** Ids of the current tab of the author view, newest first. */
  readonly authorTabIds = $derived.by((): string[] => {
    const view = this.view;
    const profile = this.authorProfile;
    if (view.kind !== 'author' || profile?.userId !== view.userId) return [];
    return authorTabIds(profile, this.authorTab);
  });

  readonly authorPageCount = $derived(authorPageCount(this.authorTabIds.length));

  readonly authorPageIds = $derived(
    authorPageIds(this.authorTabIds, this.authorPage),
  );

  readonly itemByKey = $derived.by(() => {
    const map = new Map<string, Item>();
    if (this.view.kind === 'author') {
      for (const item of this.authorWorks.values()) map.set(item.key, item);
      const user = this.authorUserItem;
      if (user) map.set(user.key, user);
    }
    if (this.view.kind === 'pixivBookmarks') {
      for (const [key, item] of this.subscriptionData.itemByKey) {
        map.set(key, item);
      }
      for (const [key, item] of this.archiveData.itemByKey) {
        map.set(key, item);
      }
    } else {
      for (const [key, item] of this.archiveData.itemByKey) {
        map.set(key, item);
      }
      for (const [key, item] of this.subscriptionData.itemByKey) {
        map.set(key, item);
      }
    }
    for (const item of this.items) {
      map.set(item.key, item);
    }
    return map;
  });

  readonly allVisibleItems = $derived.by((): Item[] => {
    if (!this.settings.showSubscriptionsInAll) return this.items;
    const out: Item[] = [...this.items];
    for (const [key, item] of this.subscriptionData.itemByKey) {
      if (!this.ownItemByKey.has(key)) {
        out.push(item);
      }
    }
    return out;
  });

  readonly filteredItems = $derived.by((): Item[] => {
    const view = this.view;
    if (view.kind === 'author') {
      const out: Item[] = [];
      for (const id of this.authorPageIds) {
        const key = itemKey.work(id);
        const item = this.ownItemByKey.get(key) ?? this.authorWorks.get(id);
        if (item) out.push(item);
      }
      return out;
    }
    if (view.kind === 'pixivBookmarks') {
      if (!this.settings.keepPixivBookmarks) return [];
      return queryArchiveBookmarks(
        this.pixivBookmarks,
        this.ownItemByKey,
        this.filters,
        this.archiveFilters,
        this.sort,
      );
    }
    if (view.kind === 'subscription') {
      const sub = this.subscriptions.find((s) => s.id === view.id);
      if (!sub?.data) return [];
      const subIndex = this.subscriptionData.indices.get(sub.id);
      if (!subIndex) return [];
      const subItems = sub.data.items.map(
        (it) => this.ownItemByKey.get(it.key) ?? it,
      );
      return queryItems(
        subItems,
        subIndex,
        { kind: 'folder', id: view.folderId },
        this.filters,
        this.sort,
      );
    }
    if (view.kind === 'folder') {
      return queryItems(
        this.items,
        this.membershipIndex,
        view,
        this.filters,
        this.sort,
      );
    }
    return queryItems(
      this.allVisibleItems,
      this.membershipIndex,
      view,
      this.filters,
      this.sort,
    );
  });

  readonly orderedKeys = $derived(this.filteredItems.map((i) => i.key));

  readonly filterPoolItems = $derived.by((): readonly Item[] => {
    const view = this.view;
    if (view.kind === 'pixivBookmarks') {
      if (!this.settings.keepPixivBookmarks) return [];
      return this.pixivBookmarks.map(
        (b) =>
          this.ownItemByKey.get(itemKey.work(b.illustId)) ??
          bookmarkToWorkItem(b),
      );
    }
    if (view.kind === 'subscription') {
      const sub = this.subscriptions.find((s) => s.id === view.id);
      if (!sub?.data) return [];
      return sub.data.items.map((it) => this.ownItemByKey.get(it.key) ?? it);
    }
    return this.allVisibleItems;
  });

  readonly allTags = $derived(collectTags(this.filterPoolItems));

  readonly allAuthors = $derived(collectAuthors(this.filterPoolItems));

  /** Number of items of each type, for the sidebar. */
  readonly typeCounts = $derived.by(() => {
    const counts = { user: 0, work: 0, image: 0 };
    for (const item of this.allVisibleItems) counts[item.type] += 1;
    return counts;
  });

  readonly publicationBySource = $derived(
    new Map(this.publications.map((p) => [p.sourceId, p])),
  );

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
      case 'subscription': {
        const sub = this.subscriptions.find((s) => s.id === view.id);
        if (!sub) return '';
        const folder = sub.data?.folders.find((f) => f.id === view.folderId);
        const folderName = folder?.name ?? '';
        if (sub.kind === 'category') {
          return folderName ? `${sub.name} / ${folderName}` : sub.name;
        }
        return folderName || sub.name;
      }
      case 'pixivBookmarks':
        return this.tr('sidebar.pixivBookmarks');
      case 'author':
        return this.authorUserItem?.snapshot.name || view.userId;
    }
  });

  isOwnItem = (key: string): boolean => this.ownItemByKey.has(key);

  archiveOfItem = (key: string): PixivBookmark | null =>
    this.archiveData.bookmarkByKey.get(key) ?? null;

  isArchiveItem = (key: string): boolean =>
    this.archiveData.bookmarkByKey.has(key);

  subscriptionOfItem = (key: string): string | null =>
    this.subscriptionData.nameByKey.get(key) ?? null;

  subscriptionFolderCount = (subId: string, folderId: string): number =>
    this.subscriptionData.indices.get(subId)?.byFolder.get(folderId)?.size ?? 0;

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
      if (!next.keepPixivBookmarks && this.view.kind === 'pixivBookmarks') {
        this.view = { kind: 'all' };
        this.clearSelection();
        this.focusedKey = null;
      }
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
        // If currently viewing a deleted folder, return to All without closing Settings
        const currentView = this.view;
        if (
          currentView.kind === 'folder' &&
          !rows.some((f) => f.id === currentView.id)
        ) {
          this.view = { kind: 'all' };
          this.clearSelection();
          this.focusedKey = null;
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
    const subPublications = liveQuery(() => db.publications.toArray()).subscribe(
      {
        next: (rows) => {
          this.publications = rows;
        },
        error: (err) => console.error('Failed to query publications:', err),
      },
    );
    const subSubscriptions = liveQuery(() =>
      db.subscriptions.orderBy('order').toArray(),
    ).subscribe({
      next: (rows) => {
        this.subscriptions = rows;
        const currentView = this.view;
        if (currentView.kind === 'subscription') {
          const sub = rows.find((s) => s.id === currentView.id);
          const hasFolder = Boolean(
            sub?.data?.folders.some((f) => f.id === currentView.folderId),
          );
          if (!sub || !hasFolder) {
            this.view = { kind: 'all' };
            this.clearSelection();
            this.focusedKey = null;
          }
        }
      },
      error: (err) => console.error('Failed to query subscriptions:', err),
    });
    const subPixivBookmarks = liveQuery(() =>
      db.pixivBookmarks.toArray(),
    ).subscribe({
      next: (rows) => {
        this.pixivBookmarks = rows;
      },
      error: (err) => console.error('Failed to query pixivBookmarks:', err),
    });
    const subArchiveThumbs = liveQuery(() =>
      db.pixivBookmarkThumbs.toCollection().primaryKeys(),
    ).subscribe({
      next: (keys) => {
        this.archiveThumbKeys = keys as string[];
        this.thumbLoader.invalidateMissing();
      },
      error: (err) =>
        console.error('Failed to query pixivBookmarkThumbs:', err),
    });

    // Track signed-in Google account
    if (hasSignIn()) {
      void getAuth()
        .getAccount()
        .then((acc) => {
          if (alive) this.cloudAccount = acc;
        });
      const onAccountChange = (
        changes: Record<string, { newValue?: unknown }>,
        areaName: string,
      ) => {
        if (areaName !== 'local') return;
        if (!('cloudAccount' in changes)) return;
        this.cloudAccount = parseCloudAccount(changes.cloudAccount?.newValue);
      };
      browser.storage.onChanged.addListener(onAccountChange);
      cleanups.push(() =>
        browser.storage.onChanged.removeListener(onAccountChange),
      );
    }

    // Check subscriptions on open (fire and forget)
    void db.subscriptions
      .count()
      .then((count) => {
        if (alive && count > 0) {
          void sendRequest({ type: 'checkSubscriptions' }).catch(() => {});
        }
      })
      .catch(() => {});

    cleanups.push(
      () => subItems.unsubscribe(),
      () => subFolderItems.unsubscribe(),
      () => subFolders.unsubscribe(),
      () => subCategories.unsubscribe(),
      () => subThumbs.unsubscribe(),
      () => subPublications.unsubscribe(),
      () => subSubscriptions.unsubscribe(),
      () => subPixivBookmarks.unsubscribe(),
      () => subArchiveThumbs.unsubscribe(),
      () => {
        alive = false;
        this.preview.dispose();
        this.authorCard.dispose();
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
    if (!next.keepPixivBookmarks && this.view.kind === 'pixivBookmarks') {
      this.view = { kind: 'all' };
      this.clearSelection();
      this.focusedKey = null;
    }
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
    if (next.kind === 'author') {
      this.openAuthor(next.userId);
      return;
    }
    this.authorToken += 1;
    this.authorLoading = false;
    this.view = next;
    this.clearSelection();
    this.focusedKey = null;
    if (this.settingsOpen) {
      this.closeSettings();
    }
  }

  /**
   * Shows the author's works from Pixiv in the grid and the author in the
   * detail panel (SPEC 7.3).
   */
  openAuthor(userId: string): void {
    if (!/^\d+$/.test(userId)) return;
    const userKey = itemKey.user(userId);
    if (this.settingsOpen) this.closeSettings();
    if (this.view.kind === 'author' && this.view.userId === userId) {
      this.focusedKey = userKey;
      return;
    }
    if (this.view.kind !== 'author') this.authorReturnView = this.view;
    this.view = { kind: 'author', userId };
    this.clearSelection();
    this.focusedKey = userKey;
    this.authorTab = 'all';
    this.authorPage = 1;
    this.authorWorks = new Map();
    if (this.authorProfile?.userId !== userId) this.authorProfile = null;
    void this.loadAuthor();
  }

  closeAuthor(): void {
    if (this.view.kind !== 'author') return;
    const back = this.authorReturnView;
    const gone =
      (back.kind === 'folder' && !this.folders.some((f) => f.id === back.id)) ||
      (back.kind === 'subscription' &&
        !this.subscriptions.some((s) => s.id === back.id));
    this.setView(gone ? { kind: 'all' } : back);
  }

  setAuthorTab(tab: AuthorTab): void {
    if (this.view.kind !== 'author' || this.authorTab === tab) return;
    this.authorTab = tab;
    this.authorPage = 1;
    this.clearSelection();
    void this.loadAuthor();
  }

  setAuthorPage(page: number): void {
    if (this.view.kind !== 'author') return;
    const next = Math.min(Math.max(1, Math.floor(page)), this.authorPageCount);
    if (next === this.authorPage) return;
    this.authorPage = next;
    this.clearSelection();
    void this.loadAuthor();
  }

  /** Loads the profile when missing, then the works of the current page. */
  async loadAuthor(): Promise<void> {
    const view = this.view;
    if (view.kind !== 'author') return;
    const userId = view.userId;
    const token = ++this.authorToken;
    const stale = () => token !== this.authorToken;
    this.authorLoading = true;
    this.authorError = null;
    try {
      if (this.authorProfile?.userId !== userId) {
        const res = await sendRequest({ type: 'getAuthorProfile', userId });
        if (stale()) return;
        if (!res || !res.ok) {
          this.authorError = this.formatError(res as ErrorResult | undefined);
          return;
        }
        this.authorProfile = {
          userId,
          user: res.user,
          illustIds: res.illustIds,
          mangaIds: res.mangaIds,
        };
      }
      const missing = this.authorPageIds.filter(
        (id) => !this.authorWorks.has(id),
      );
      if (missing.length === 0) return;
      const res = await sendRequest({
        type: 'getAuthorWorks',
        userId,
        ids: missing.slice(0, AUTHOR_PAGE_SIZE),
      });
      if (stale()) return;
      if (!res || !res.ok) {
        this.authorError = this.formatError(res as ErrorResult | undefined);
        return;
      }
      const next = new Map(this.authorWorks);
      for (const [id, snapshot] of Object.entries(res.works)) {
        next.set(id, {
          key: itemKey.work(id),
          type: 'work',
          pixivId: id,
          snapshot,
          addedAt: 0,
        });
      }
      this.authorWorks = next;
    } catch (err) {
      if (stale()) return;
      const message = err instanceof Error ? err.message : String(err);
      this.authorError = this.tr('error.genericDetail', { message });
    } finally {
      if (!stale()) this.authorLoading = false;
    }
  }

  /** Adds items shown in the author view to an own folder. */
  async addAuthorItemsToFolder(
    keys: readonly string[],
    folder: Folder,
  ): Promise<void> {
    const items: Item[] = [];
    for (const key of keys) {
      const item = this.itemByKey.get(key);
      if (item) items.push($state.snapshot(item) as Item);
    }
    if (items.length === 0) return;
    const res = await this.runRequest({
      type: 'addItems',
      folderId: folder.id,
      items,
    });
    if (res) {
      this.pushToast(
        this.tr('sidebar.toastAddedToFolder', {
          count: res.added + res.existing,
          folder: this.folderDisplayName(folder),
        }),
      );
    }
  }

  clearFilters(): void {
    this.filters = {
      ...DEFAULT_FILTERS,
      kinds: [],
      ratings: [],
      tags: [],
    };
    this.archiveFilters = { ...DEFAULT_ARCHIVE_FILTERS };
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
      const item = this.itemByKey.get(key);
      if (item?.type === 'user') {
        this.openAuthor(item.pixivId);
        return;
      }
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
    action?: ToastAction,
  ): number {
    const id = this.nextToastId++;
    this.toasts = [...this.toasts, { id, message, kind, action }];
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

  openPublish(kind: PartKind, sourceId: string, name: string): void {
    this.publishDialog = { kind, sourceId, name };
  }

  closePublish(): void {
    this.publishDialog = null;
  }

  openSubscribe(): void {
    this.subscribeDialog = { open: true };
  }

  closeSubscribe(): void {
    this.subscribeDialog = null;
  }

  copyAsOwn(sub: Subscription): void {
    if (!sub.data) return;
    const safeName = (sub.name || 'subscription').trim() || 'subscription';
    this.openPartImport(
      new File([JSON.stringify(sub.data)], `${safeName}.json`, {
        type: 'application/json',
      }),
    );
  }

  formatError(err: ErrorResult | null | undefined): string {
    if (!err) return this.tr('error.generic');
    if (err.error === 'fetchFailed') {
      return err.message
        ? this.tr('error.fetchFailedDetail', { message: err.message })
        : this.tr('error.fetchFailed');
    }
    if (CLOUD_ERROR_CODES.has(err.error)) {
      return this.tr(`publish.error.${err.error}`);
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
