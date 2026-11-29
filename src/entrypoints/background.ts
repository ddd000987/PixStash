import {
  BOOKMARK_ARCHIVE_LAST_SCAN_KEY,
  BOOKMARK_ARCHIVE_PROGRESS_KEY,
  MIN_SCAN_GAP_MS,
  PIXIV_USER_ID_STORAGE_KEY,
  addFromArchive,
  blobToDataUrl,
  clearArchive,
  deleteArchivedBookmarks,
  getArchiveStats,
  getArchivedBookmarks,
  parseArchiveLastScan,
  parseArchiveScanCheckpoint,
  scanBookmarks,
  type ArchiveLastScan,
  type ArchiveScanCheckpoint,
  type ArchiveScanMode,
  type ArchiveScanResult,
} from '../lib/bookmarkArchive';
import { getAuth, hasSignIn } from '../lib/cloud/auth';
import { createDriveClient } from '../lib/cloud/driveApi';
import { DRIVE_READ_ORIGINS } from '../lib/cloud/permission';
import {
  publishPart,
  unpublish,
  updateChangedPublications,
  updatePublication,
} from '../lib/cloud/publish';
import { clearSyncStatus, setSyncStatus } from '../lib/cloud/status';
import {
  addFromSubscriptions,
  checkSubscriptions,
  subscribe,
  unsubscribe,
} from '../lib/cloud/subscriptions';
import {
  clearSyncState,
  runExclusive,
  syncLibrary,
  type SyncChoice,
  type SyncResult,
} from '../lib/cloud/sync';
import { db, ensureUnsortedFolder } from '../lib/db';
import {
  isRequest,
  type AnyRequest,
  type AnyResponse,
  type ArchiveProgressMessage,
  type ArchiveScanDoneMessage,
  type ArchivedBookmarkWithThumb,
  type DbChangedMessage,
  type FetchJsonInTabMessage,
  type FetchJsonInTabResult,
  type FetchSnapshotInTabMessage,
  type FetchSnapshotInTabResult,
} from '../lib/messages';
import { addItemsToFolder } from '../lib/authorWorks';
import {
  mapUserBody,
  userProfileUrl,
  parseWorkPages,
  workPagesUrl,
  type PixivUserBody,
} from '../lib/pixiv/api';
import { HttpError, pixivAjaxGet, type GetJson } from '../lib/pixiv/ajax';
import { parseUgoiraMeta, ugoiraMetaUrl } from '../lib/pixiv/ugoira';
import {
  AUTHOR_WORKS_MAX_IDS,
  parseUserProfileAll,
  parseUserProfileTop,
  parseUserWorks,
  userProfileAllUrl,
  userProfileTopUrl,
  userWorksUrl,
} from '../lib/pixiv/userWorks';
import { refreshItem, refreshItems } from '../lib/refresh';
import {
  arrangeFolders,
  batchMemberships,
  createCategory,
  createFolder,
  deleteCategory,
  deleteFolder,
  getItemState,
  getStashState,
  listFolders,
  normalizeAllUnsorted,
  removeItems,
  restoreItems,
  renameCategory,
  renameFolder,
  reorderCategories,
  setRating,
  updateMemberships,
  updateNote,
} from '../lib/repo';
import { createRequestQueue } from '../lib/requestQueue';
import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChanged,
  type Settings,
} from '../lib/settings';
import { stashItem } from '../lib/stash';
import { createThumbCache } from '../lib/thumbCache';
import { isRating } from '../lib/types';

const PXIMG_REFERER_RULE_ID = 1;
const PIXIV_REFERER_RULE_ID = 2;
const MIN_REQUEST_GAP_MS = 0;
const MAX_REQUEST_GAP_MS = 10_000;
const TAB_FETCH_TIMEOUT_MS = 15_000;
const SYNC_SOON_ALARM = 'pixstash-sync-soon';
const SYNC_PERIODIC_ALARM = 'pixstash-sync-periodic';
const SYNC_SOON_DELAY_MINUTES = 1;
const SYNC_PERIODIC_MINUTES = 15;
const SUBS_CHECK_ALARM = 'pixstash-subs-check';
const SUBS_CHECK_MINUTES = 30;

function clampGapMs(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.requestGapMs;
  return Math.min(MAX_REQUEST_GAP_MS, Math.max(MIN_REQUEST_GAP_MS, value));
}

async function registerRefererRules(): Promise<void> {
  await browser.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [PXIMG_REFERER_RULE_ID, PIXIV_REFERER_RULE_ID],
    addRules: [
      {
        id: PXIMG_REFERER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders' as const,
          requestHeaders: [
            {
              header: 'Referer',
              operation: 'set' as const,
              value: 'https://www.pixiv.net/',
            },
          ],
        },
        condition: {
          requestDomains: ['i.pximg.net'],
          initiatorDomains: [browser.runtime.id],
          resourceTypes: ['image' as const, 'xmlhttprequest' as const],
        },
      },
      {
        id: PIXIV_REFERER_RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders' as const,
          requestHeaders: [
            {
              header: 'Referer',
              operation: 'set' as const,
              value: 'https://www.pixiv.net/',
            },
          ],
        },
        condition: {
          requestDomains: ['www.pixiv.net'],
          initiatorDomains: [browser.runtime.id],
          resourceTypes: ['xmlhttprequest' as const],
        },
      },
    ],
  });
}

async function openOrFocusLibrary(): Promise<void> {
  const libraryUrl = browser.runtime.getURL('/library.html');
  // tabs.query({ url }) silently ignores the filter without the "tabs"
  // permission, so look up our own extension pages with getContexts instead.
  const contexts = await browser.runtime.getContexts({
    contextTypes: [browser.runtime.ContextType.TAB],
    documentUrls: [libraryUrl],
  });
  const existing = contexts.find((c) => c.tabId >= 0);
  if (existing) {
    await browser.tabs.update(existing.tabId, { active: true });
    if (existing.windowId >= 0) {
      await browser.windows.update(existing.windowId, { focused: true });
    }
    return;
  }
  await browser.tabs.create({ url: libraryUrl });
}

async function sendDbChanged(
  keys: string[],
  foldersChanged?: boolean,
  all?: boolean,
): Promise<void> {
  const message: DbChangedMessage = {
    type: 'dbChanged',
    keys,
    ...(foldersChanged ? { foldersChanged: true } : {}),
    ...(all ? { all: true } : {}),
  };
  browser.runtime.sendMessage(message).catch(() => {
    // Ignore when no extension page is listening.
  });
  const tabs = await browser.tabs.query({ url: '*://www.pixiv.net/*' });
  for (const tab of tabs) {
    if (tab.id !== undefined) {
      browser.tabs.sendMessage(tab.id, message).catch(() => {
        // Ignore tabs without an active content script.
      });
    }
  }
}

function sendTabMessageWithTimeout<T>(
  tabId: number,
  msg: unknown,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Tab fetch timed out'));
    }, timeoutMs);
    browser.tabs.sendMessage(tabId, msg).then(
      (res) => {
        clearTimeout(timer);
        resolve(res as T);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function fetchSnapshotInTab(
  msg: FetchSnapshotInTabMessage,
): Promise<FetchSnapshotInTabResult> {
  const tabs = await browser.tabs.query({ url: '*://www.pixiv.net/*' });
  let lastError: string | undefined;
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const res = await sendTabMessageWithTimeout<FetchSnapshotInTabResult>(
        tab.id,
        msg,
        TAB_FETCH_TIMEOUT_MS,
      );
      if (res && typeof res === 'object' && res.ok) {
        return res;
      }
      if (res && typeof res === 'object' && !res.ok) {
        if (res.error === 'notFound') {
          return res;
        }
        lastError = res.message || res.error;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError || 'No Pixiv tab could fetch the snapshot');
}

async function fetchJsonInTab(url: string): Promise<unknown> {
  const tabs = await browser.tabs.query({ url: '*://www.pixiv.net/*' });
  const msg: FetchJsonInTabMessage = { type: 'fetchJsonInTab', url };
  let lastError: string | undefined;
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const res = await sendTabMessageWithTimeout<FetchJsonInTabResult>(
        tab.id,
        msg,
        TAB_FETCH_TIMEOUT_MS,
      );
      if (res && typeof res === 'object' && res.ok) {
        return res.body;
      }
      if (res && typeof res === 'object' && !res.ok) {
        lastError = res.message || res.error;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError || 'No Pixiv tab could fetch the data');
}

const getJson: GetJson = async (url) => {
  try {
    return await pixivAjaxGet(url, fetch);
  } catch (err) {
    if (err instanceof HttpError && (err.status === 429 || err.status === 503)) {
      throw err;
    }
    try {
      return await fetchJsonInTab(url);
    } catch {
      throw err;
    }
  }
};

export default defineBackground(() => {
  let settings: Settings = {
    ...DEFAULT_SETTINGS,
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys },
  };
  const settingsReady = getSettings().then((loaded) => {
    settings = loaded;
    return loaded;
  });

  let archiveScanController: AbortController | null = null;
  const requestQueue = createRequestQueue(() => {
    const clamped = clampGapMs(settings.requestGapMs);
    return archiveScanController !== null
      ? Math.max(MIN_SCAN_GAP_MS, clamped)
      : clamped;
  });
  const thumbCache = createThumbCache({
    db,
    fetchFn: fetch,
    isEnabled: async () => {
      await settingsReady;
      return settings.cacheThumbnails;
    },
  });

  const auth = getAuth();
  const drive = createDriveClient(auth.getAccessToken);

  async function isAutoSyncEnabled(): Promise<boolean> {
    if (!hasSignIn()) return false;
    await settingsReady;
    if (!settings.autoSync) return false;
    return (await auth.getAccount()) !== null;
  }

  async function scheduleSoonSync(): Promise<void> {
    if (!(await isAutoSyncEnabled())) return;
    await browser.alarms.create(SYNC_SOON_ALARM, {
      delayInMinutes: SYNC_SOON_DELAY_MINUTES,
    });
  }

  async function clearSyncAlarms(): Promise<void> {
    await Promise.all([
      browser.alarms.clear(SYNC_SOON_ALARM),
      browser.alarms.clear(SYNC_PERIODIC_ALARM),
    ]);
  }

  async function updatePeriodicAlarm(): Promise<void> {
    if (await isAutoSyncEnabled()) {
      const existing = await browser.alarms.get(SYNC_PERIODIC_ALARM);
      if (!existing) {
        await browser.alarms.create(SYNC_PERIODIC_ALARM, {
          periodInMinutes: SYNC_PERIODIC_MINUTES,
        });
      }
    } else {
      await clearSyncAlarms();
    }
  }

  async function broadcastDbChanged(
    keys: string[],
    foldersChanged?: boolean,
    all?: boolean,
    opts?: { fromSync?: boolean },
  ): Promise<void> {
    if (!opts?.fromSync) {
      void scheduleSoonSync();
    }
    await sendDbChanged(keys, foldersChanged, all);
  }

  async function hasDriveReadPermission(): Promise<boolean> {
    try {
      return await browser.permissions.contains({
        origins: [...DRIVE_READ_ORIGINS],
      });
    } catch {
      return false;
    }
  }

  async function updateSubsAlarm(): Promise<void> {
    const count = await db.subscriptions.count();
    if (count > 0) {
      const existing = await browser.alarms.get(SUBS_CHECK_ALARM);
      if (!existing) {
        await browser.alarms.create(SUBS_CHECK_ALARM, {
          periodInMinutes: SUBS_CHECK_MINUTES,
        });
      }
    } else {
      await browser.alarms.clear(SUBS_CHECK_ALARM);
    }
  }

  async function checkSignedInForCloud(): Promise<
    { ok: true } | { ok: false; error: 'notConfigured' | 'authRequired' }
  > {
    if (!hasSignIn()) {
      return { ok: false, error: 'notConfigured' };
    }
    const account = await auth.getAccount();
    if (!account) {
      return { ok: false, error: 'authRequired' };
    }
    return { ok: true };
  }

  let activeSyncs = 0;

  async function runSync(choice?: SyncChoice): Promise<SyncResult> {
    const authCheck = await checkSignedInForCloud();
    if (!authCheck.ok) {
      return authCheck;
    }

    activeSyncs += 1;
    await setSyncStatus({ running: true });
    let statusUpdated = false;
    // Overlapping calls (an alarm during a manual sync) each count here, so
    // the status shows running until the last one has finished.
    let counted = true;
    const stillRunning = (): boolean => {
      if (counted) {
        counted = false;
        activeSyncs = Math.max(0, activeSyncs - 1);
      }
      return activeSyncs > 0;
    };
    try {
      const result = await syncLibrary(
        { db, drive },
        choice ? { choice } : undefined,
      );
      const now = Date.now();
      if (result.ok) {
        await setSyncStatus({
          running: stillRunning(),
          lastAt: now,
          lastSuccessAt: result.syncedAt,
          lastError: undefined,
          lastMessage: undefined,
        });
        statusUpdated = true;
        if (result.localChanged) {
          void broadcastDbChanged(result.changedKeys, true, true, {
            fromSync: true,
          });
          await settingsReady;
          if (settings.cacheThumbnails) {
            void thumbCache.enqueueMissing();
          }
        }
        const pubRes = await runExclusive(() =>
          updateChangedPublications({ db, drive }),
        );
        await setSyncStatus({
          publishError:
            pubRes.failed > 0 ? (pubRes.lastError ?? 'network') : undefined,
        });
        if (pubRes.updated > 0) {
          void scheduleSoonSync();
        }
        void updateSubsAlarm();
        if (result.pendingSubscriptions) {
          void hasDriveReadPermission()
            .then((granted) => {
              if (granted) return checkSubscriptions({ db });
            })
            .catch(() => {});
        }
      } else {
        await setSyncStatus({
          running: stillRunning(),
          lastAt: now,
          lastError: result.error,
          lastMessage: result.message,
        });
        statusUpdated = true;
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await setSyncStatus({
        running: stillRunning(),
        lastAt: Date.now(),
        lastError: 'network',
        lastMessage: message,
      }).catch(() => {});
      statusUpdated = true;
      return { ok: false, error: 'network', message };
    } finally {
      if (!statusUpdated) {
        await setSyncStatus({ running: stillRunning() }).catch(() => {});
      }
    }
  }

  onSettingsChanged((next) => {
    const wasEnabled = settings.cacheThumbnails;
    const wasAutoSync = settings.autoSync;
    settings = next;
    if (!wasEnabled && next.cacheThumbnails) {
      void thumbCache.enqueueMissing();
    }
    if (wasAutoSync !== next.autoSync) {
      void updatePeriodicAlarm();
    }
  });

  void ensureUnsortedFolder(db)
    .then(() => normalizeAllUnsorted(db))
    .then((keys) => {
      if (keys.length > 0) {
        return broadcastDbChanged(keys, true);
      }
    })
    .catch((err) => {
      console.warn('[PixStash] startup normalize failed:', err);
    });
  void registerRefererRules();
  // A sync cut off by a worker restart must not leave the status stuck at running.
  void setSyncStatus({ running: false }).catch(() => {});
  void updatePeriodicAlarm();
  void updateSubsAlarm().catch(() => {});

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SUBS_CHECK_ALARM) {
      void hasDriveReadPermission()
        .then((granted) => {
          if (granted) return checkSubscriptions({ db });
        })
        .catch(() => {});
      return;
    }
    if (
      alarm.name !== SYNC_SOON_ALARM &&
      alarm.name !== SYNC_PERIODIC_ALARM
    ) {
      return;
    }
    void isAutoSyncEnabled().then((enabled) => {
      if (enabled) return runSync();
    });
  });

  browser.runtime.onStartup.addListener(() => {
    void isAutoSyncEnabled().then((enabled) => {
      if (enabled) return runSync();
    });
  });

  browser.action.onClicked.addListener(() => {
    void openOrFocusLibrary();
  });

  async function handleRequest(msg: AnyRequest): Promise<AnyResponse> {
    try {
      switch (msg.type) {
        case 'stash': {
          await ensureUnsortedFolder(db);
          const result = await stashItem(db, msg.item, msg.folderIds);
          if (result.ok) {
            thumbCache.enqueue([result.key]);
            void broadcastDbChanged([result.key]);
          }
          return result;
        }
        case 'getStashState':
          return await getStashState(db, msg.illustIds);
        case 'getItemState':
          return await getItemState(db, msg.key);
        case 'listFolders':
          await ensureUnsortedFolder(db);
          return await listFolders(db);
        case 'createFolder': {
          await ensureUnsortedFolder(db);
          const result = await createFolder(db, msg.name, msg.categoryId);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'updateMemberships': {
          const result = await updateMemberships(
            db,
            msg.key,
            msg.add,
            msg.remove,
          );
          if (
            result.ok &&
            (result.added.length > 0 || result.removed.length > 0)
          ) {
            void broadcastDbChanged([msg.key]);
          }
          return result;
        }
        case 'removeItems': {
          const result = await removeItems(db, msg.keys);
          if (result.ok && result.removed > 0) {
            void broadcastDbChanged(msg.keys);
          }
          return result;
        }
        case 'restoreItems': {
          await ensureUnsortedFolder(db);
          const items = Array.isArray(msg.items) ? msg.items : [];
          const memberships = Array.isArray(msg.memberships)
            ? msg.memberships
            : [];
          const { restoredKeys } = await restoreItems(db, items, memberships);
          if (restoredKeys.length === 0) return { ok: true, restored: 0 };

          const thumbUrls = msg.thumbs ?? {};
          const thumbKeys = new Set<string>();
          for (const key of restoredKeys) {
            const dataUrl = thumbUrls[key];
            if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
              continue;
            }
            try {
              const blob = await (await fetch(dataUrl)).blob();
              await db.thumbs.put({
                itemKey: key,
                blob,
                mime: blob.type || 'image/jpeg',
                savedAt: Date.now(),
              });
              thumbKeys.add(key);
            } catch {
              // Falls back to the thumbnail queue below.
            }
          }
          thumbCache.enqueue(restoredKeys.filter((k) => !thumbKeys.has(k)));
          void broadcastDbChanged(restoredKeys);
          return { ok: true, restored: restoredKeys.length };
        }
        case 'createCategory': {
          const result = await createCategory(db, msg.name);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'renameCategory': {
          const result = await renameCategory(db, msg.id, msg.name);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'deleteCategory': {
          const result = await deleteCategory(db, msg.id);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'reorderCategories': {
          const result = await reorderCategories(db, msg.ids);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'renameFolder': {
          const result = await renameFolder(db, msg.id, msg.name);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'deleteFolder': {
          const result = await deleteFolder(db, msg.id);
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'arrangeFolders': {
          await ensureUnsortedFolder(db);
          const result = await arrangeFolders(
            db,
            msg.categoryId,
            msg.folderIds,
          );
          if (result.ok) {
            void broadcastDbChanged([], true);
          }
          return result;
        }
        case 'batchMemberships': {
          const result = await batchMemberships(
            db,
            msg.keys,
            msg.add,
            msg.remove,
            msg.removeOthers ?? false,
          );
          if (result.ok && (result.added > 0 || result.removed > 0)) {
            void broadcastDbChanged(msg.keys);
          }
          return result;
        }
        case 'updateNote': {
          const result = await updateNote(db, msg.key, msg.note);
          if (result.ok) {
            void broadcastDbChanged([msg.key]);
          }
          return result;
        }
        case 'setRating': {
          if (msg.rating !== null && !isRating(msg.rating)) {
            return { ok: false, error: 'invalidRating' };
          }
          const result = await setRating(db, msg.keys, msg.rating);
          if (result.changed > 0) {
            void broadcastDbChanged(msg.keys);
          }
          return { ok: true, changed: result.changed };
        }
        case 'refreshItem': {
          await settingsReady;
          const result = await refreshItem(db, msg.key, {
            fetchFn: fetch,
            queue: requestQueue,
            fetchInTab: fetchSnapshotInTab,
          });
          if (result.ok) {
            thumbCache.enqueue([msg.key], { force: true });
            void broadcastDbChanged([msg.key]);
          } else if (result.error === 'gone') {
            void broadcastDbChanged([msg.key]);
          }
          return result;
        }
        case 'refreshItems': {
          await settingsReady;
          const changedKeys: string[] = [];
          const result = await refreshItems(db, msg.keys, {
            fetchFn: fetch,
            queue: requestQueue,
            fetchInTab: fetchSnapshotInTab,
            onRefreshed: (item) => {
              changedKeys.push(item.key);
              thumbCache.enqueue([item.key], { force: true });
            },
            onGone: (item) => {
              changedKeys.push(item.key);
            },
          });
          if (changedKeys.length > 0) {
            void broadcastDbChanged(changedKeys);
          }
          return result;
        }
        case 'cacheMissingThumbs': {
          const queued = await thumbCache.enqueueMissing();
          return { ok: true, queued };
        }
        case 'clearThumbCache': {
          const { removed, kept } = await thumbCache.clear();
          return { ok: true, removed, kept };
        }
        case 'getThumbQueueStatus':
          return { ok: true, pending: thumbCache.pending() };
        case 'importApplied': {
          void broadcastDbChanged(
            msg.replaced ? [] : msg.keys,
            true,
            msg.replaced === true,
          );
          await settingsReady;
          if (settings.cacheThumbnails) void thumbCache.enqueueMissing();
          return { ok: true };
        }
        case 'openLibrary': {
          await openOrFocusLibrary();
          return { ok: true };
        }
        case 'cloudSync': {
          return await runSync(msg.choice);
        }
        case 'cloudSignedIn': {
          await updatePeriodicAlarm();
          return { ok: true };
        }
        case 'cloudSignOut': {
          await auth.signOut();
          await clearSyncState(db);
          await clearSyncStatus();
          await clearSyncAlarms();
          return { ok: true };
        }
        case 'cloudPublish': {
          const authCheck = await checkSignedInForCloud();
          if (!authCheck.ok) return authCheck;
          const result = await runExclusive(() =>
            publishPart(
              { db, drive },
              {
                kind: msg.kind,
                sourceId: msg.sourceId,
                includeNotes: msg.includeNotes,
                includeRatings: msg.includeRatings,
                ...(msg.password !== undefined
                  ? { password: msg.password }
                  : {}),
              },
            ),
          );
          if (result.ok) {
            void scheduleSoonSync();
          }
          return result;
        }
        case 'cloudUpdatePublication': {
          const authCheck = await checkSignedInForCloud();
          if (!authCheck.ok) return authCheck;
          const result = await runExclusive(() =>
            updatePublication({ db, drive }, msg.id),
          );
          if (result.ok) {
            void scheduleSoonSync();
          }
          return result;
        }
        case 'cloudUnpublish': {
          const authCheck = await checkSignedInForCloud();
          if (!authCheck.ok) return authCheck;
          const result = await runExclusive(() =>
            unpublish({ db, drive }, msg.id),
          );
          if (result.ok) {
            void scheduleSoonSync();
          }
          return result;
        }
        case 'subscribe': {
          const result = await subscribe({ db }, msg.link, msg.password);
          if (result.ok) {
            void updateSubsAlarm();
            void scheduleSoonSync();
          }
          return result;
        }
        case 'unsubscribe': {
          const result = await unsubscribe({ db }, msg.id);
          if (result.ok) {
            void updateSubsAlarm();
            void scheduleSoonSync();
          }
          return result;
        }
        case 'checkSubscriptions': {
          if (!(await hasDriveReadPermission())) {
            return { ok: true, checked: 0, updated: 0, failed: 0 };
          }
          const result = await checkSubscriptions({ db }, msg.ids);
          void scheduleSoonSync();
          return { ok: true, ...result };
        }
        case 'addFromSubscriptions': {
          const result = await addFromSubscriptions(
            db,
            msg.keys,
            msg.folderId,
          );
          if (!result.ok) return result;
          if (result.addedKeys.length > 0) {
            thumbCache.enqueue(result.addedKeys);
          }
          void broadcastDbChanged(msg.keys, false);
          return {
            ok: true,
            added: result.added,
            existing: result.existing,
          };
        }
        case 'getWorkPages': {
          if (!/^\d+$/.test(msg.illustId)) {
            return {
              ok: false,
              error: 'fetchFailed',
              message: 'Invalid work id',
            };
          }
          await settingsReady;
          try {
            const body = await requestQueue.run(() =>
              getJson(workPagesUrl(msg.illustId)),
            );
            return { ok: true, pages: parseWorkPages(body) };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false, error: 'fetchFailed', message };
          }
        }
        case 'getAuthorProfile': {
          if (!/^\d+$/.test(msg.userId)) {
            return { ok: false, error: 'fetchFailed', message: 'Invalid user id' };
          }
          await settingsReady;
          try {
            const userBody = await requestQueue.run(() =>
              getJson(userProfileUrl(msg.userId)),
            );
            const allBody = await requestQueue.run(() =>
              getJson(userProfileAllUrl(msg.userId)),
            );
            return {
              ok: true,
              user: mapUserBody(userBody as PixivUserBody),
              ...parseUserProfileAll(allBody),
            };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false, error: 'fetchFailed', message };
          }
        }
        case 'getAuthorWorks': {
          const ids = Array.isArray(msg.ids)
            ? msg.ids.filter((id) => typeof id === 'string' && /^\d+$/.test(id))
            : [];
          if (!/^\d+$/.test(msg.userId)) {
            return { ok: false, error: 'fetchFailed', message: 'Invalid user id' };
          }
          if (ids.length > AUTHOR_WORKS_MAX_IDS) {
            return { ok: false, error: 'tooMany' };
          }
          if (ids.length === 0) return { ok: true, works: {} };
          await settingsReady;
          try {
            const body = await requestQueue.run(() =>
              getJson(userWorksUrl(msg.userId, ids)),
            );
            return { ok: true, works: parseUserWorks(body) };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false, error: 'fetchFailed', message };
          }
        }
        case 'getAuthorCardProfile': {
          if (!/^\d+$/.test(msg.userId)) {
            return { ok: false, error: 'fetchFailed', message: 'Invalid user id' };
          }
          await settingsReady;
          try {
            const body = await requestQueue.runNow(() =>
              getJson(userProfileUrl(msg.userId)),
            );
            return { ok: true, user: mapUserBody(body as PixivUserBody) };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false, error: 'fetchFailed', message };
          }
        }
        case 'getAuthorCardWorks': {
          if (!/^\d+$/.test(msg.userId)) {
            return { ok: false, error: 'fetchFailed', message: 'Invalid user id' };
          }
          const limit = Math.min(12, Math.max(1, Math.floor(Number(msg.limit) || 0)));
          await settingsReady;
          try {
            const body = await requestQueue.runNow(() =>
              getJson(userProfileTopUrl(msg.userId)),
            );
            return { ok: true, works: parseUserProfileTop(body, limit) };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false, error: 'fetchFailed', message };
          }
        }
        case 'addItems': {
          await ensureUnsortedFolder(db);
          const result = await addItemsToFolder(
            db,
            msg.folderId,
            Array.isArray(msg.items) ? msg.items : [],
          );
          if (!result.ok) return result;
          if (result.addedKeys.length > 0) {
            thumbCache.enqueue(result.addedKeys);
          }
          if (result.targetKeys.length > 0) {
            void broadcastDbChanged(result.targetKeys, false);
          }
          return { ok: true, added: result.added, existing: result.existing };
        }
        case 'getUgoiraMeta': {
          if (!/^\d+$/.test(msg.illustId)) {
            return {
              ok: false,
              error: 'fetchFailed',
              message: 'Invalid work id',
            };
          }
          await settingsReady;
          try {
            const body = await requestQueue.run(() =>
              getJson(ugoiraMetaUrl(msg.illustId)),
            );
            const meta = parseUgoiraMeta(body);
            return { ok: true, meta };
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { ok: false, error: 'fetchFailed', message };
          }
        }
        case 'archiveScan': {
          if (archiveScanController !== null) {
            return { ok: false, error: 'busy' };
          }
          // Claimed before the first await so a second request is refused.
          const controller = new AbortController();
          archiveScanController = controller;
          let started = false;
          try {
            const stored = await browser.storage.local.get([
              PIXIV_USER_ID_STORAGE_KEY,
              BOOKMARK_ARCHIVE_PROGRESS_KEY,
            ]);
            const rawUserId = stored[PIXIV_USER_ID_STORAGE_KEY];
            const userId =
              typeof rawUserId === 'string' && /^\d+$/.test(rawUserId)
                ? rawUserId
                : null;
            if (!userId) {
              return { ok: false, error: 'noUserId' };
            }

            let mode: ArchiveScanMode;
            let resumeFrom: ArchiveScanCheckpoint | undefined;
            if (msg.resume) {
              const checkpoint = parseArchiveScanCheckpoint(
                stored[BOOKMARK_ARCHIVE_PROGRESS_KEY],
              );
              if (!checkpoint) {
                return { ok: false, error: 'noProgress' };
              }
              if (checkpoint.userId !== userId) {
                return { ok: false, error: 'userMismatch' };
              }
              mode = checkpoint.mode;
              resumeFrom = checkpoint;
            } else {
              await browser.storage.local.remove(BOOKMARK_ARCHIVE_PROGRESS_KEY);
              mode = msg.mode === 'quick' ? 'quick' : 'full';
            }

            await settingsReady;
            started = true;

            const keepAlive = setInterval(() => {
              void browser.runtime.getPlatformInfo();
            }, 20_000);

            void (async () => {
              let result: ArchiveScanResult;
              try {
                try {
                  result = await scanBookmarks(userId, {
                    db,
                    getJson,
                    queue: requestQueue,
                    mode,
                    resumeFrom,
                    saveCheckpoint: async (cp) => {
                      await browser.storage.local.set({
                        [BOOKMARK_ARCHIVE_PROGRESS_KEY]: cp,
                      });
                    },
                    thumbFetch: fetch,
                    signal: controller.signal,
                    onProgress: (progress) => {
                      const progressMsg: ArchiveProgressMessage = {
                        type: 'archiveProgress',
                        phase: progress.phase,
                        done: progress.done,
                        total: progress.total,
                      };
                      browser.runtime.sendMessage(progressMsg).catch(() => {
                        // Ignore when no library page is listening.
                      });
                    },
                  });
                } catch (err) {
                  result = {
                    ok: false,
                    error: 'fetchFailed',
                    message: err instanceof Error ? err.message : String(err),
                  };
                }

                if (result.ok) {
                  if (result.complete) {
                    await browser.storage.local.remove(
                      BOOKMARK_ARCHIVE_PROGRESS_KEY,
                    );
                  }
                  const lastScan: ArchiveLastScan = {
                    at: Date.now(),
                    mode: result.mode,
                    complete: result.complete,
                    counts: result.counts,
                  };
                  await browser.storage.local.set({
                    [BOOKMARK_ARCHIVE_LAST_SCAN_KEY]: lastScan,
                  });
                }
                // Also after a failed scan: pages written before it stay written.
                const changedOwnKeys = result.changedOwnKeys ?? [];
                if (changedOwnKeys.length > 0) {
                  void broadcastDbChanged(changedOwnKeys);
                }
              } finally {
                clearInterval(keepAlive);
                if (archiveScanController === controller) {
                  archiveScanController = null;
                }
              }

              const doneMsg: ArchiveScanDoneMessage = {
                type: 'archiveScanDone',
                result,
              };
              browser.runtime.sendMessage(doneMsg).catch(() => {
                // Ignore when no library page is listening.
              });
            })();

            return { ok: true, started: true };
          } finally {
            if (!started && archiveScanController === controller) {
              archiveScanController = null;
            }
          }
        }
        case 'archiveCancel': {
          archiveScanController?.abort();
          return { ok: true };
        }
        case 'archiveStats': {
          const [stats, stored] = await Promise.all([
            getArchiveStats(db),
            browser.storage.local.get([
              BOOKMARK_ARCHIVE_LAST_SCAN_KEY,
              BOOKMARK_ARCHIVE_PROGRESS_KEY,
            ]),
          ]);
          const rawLast = stored[BOOKMARK_ARCHIVE_LAST_SCAN_KEY];
          const lastScan = parseArchiveLastScan(rawLast);
          const checkpoint = parseArchiveScanCheckpoint(
            stored[BOOKMARK_ARCHIVE_PROGRESS_KEY],
          );
          const scanning = archiveScanController !== null;
          const unfinished =
            !scanning && checkpoint
              ? {
                  mode: checkpoint.mode,
                  startedAt: checkpoint.startedAt,
                  phase: checkpoint.phase,
                  updatedAt: checkpoint.updatedAt,
                }
              : null;
          return {
            ok: true,
            ...stats,
            scanning,
            lastScan,
            unfinished,
          };
        }
        case 'getArchivedBookmarks': {
          const { records, thumbs } = await getArchivedBookmarks(db, msg.ids);
          const bookmarks: Record<string, ArchivedBookmarkWithThumb> = {};
          await Promise.all(
            Object.entries(records).map(async ([id, record]) => {
              const thumb = thumbs[id];
              const thumbDataUrl = thumb
                ? await blobToDataUrl(thumb.blob, thumb.mime)
                : undefined;
              bookmarks[id] = thumbDataUrl
                ? { record, thumbDataUrl }
                : { record };
            }),
          );
          return { ok: true, bookmarks };
        }
        case 'archiveDelete': {
          const { removed } = await deleteArchivedBookmarks(db, msg.ids);
          return { ok: true, removed };
        }
        case 'archiveClear': {
          await clearArchive(db);
          await browser.storage.local.remove([
            BOOKMARK_ARCHIVE_LAST_SCAN_KEY,
            BOOKMARK_ARCHIVE_PROGRESS_KEY,
          ]);
          return { ok: true };
        }
        case 'addFromArchive': {
          await ensureUnsortedFolder(db);
          const result = await addFromArchive(db, msg.folderId, msg.illustIds);
          if (!result.ok) return result;
          if (result.missingThumbKeys.length > 0) {
            thumbCache.enqueue(result.missingThumbKeys);
          }
          if (result.targetKeys.length > 0) {
            void broadcastDbChanged(result.targetKeys, false);
          }
          return {
            ok: true,
            added: result.added,
            existing: result.existing,
          };
        }
      }
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  // Use sendResponse + `return true`: returning a Promise from the listener is
  // not supported by every Chromium version we target.
  browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!isRequest(msg)) return undefined;

    void handleRequest(msg).then(sendResponse);
    return true;
  });
});
