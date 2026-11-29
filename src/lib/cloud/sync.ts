// Library sync engine for Google Drive. See docs/SPEC.md section 13.4.

import { parseExportFile } from '../backup/format';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportFile,
} from '../backup/types';
import type { PixStashDB } from '../db';
import { dropUnsortedIfFiled, fileOrphansIntoUnsorted } from '../repo';
import { UNSORTED_FOLDER_ID, type FolderItem } from '../types';
import {
  alignIds,
  contentEquals,
  EMPTY_CONTENT,
  isEmptyContent,
  mergeContent,
  normalizeContent,
  stableStringify,
  type SyncContent,
} from './merge';
import {
  CloudRequestError,
  type CloudEncryption,
  type CloudErrorCode,
  type DriveClient,
  type DriveFileInfo,
  type PartKind,
  type Publication,
  type Subscription,
  type SubscriptionRef,
  type SyncStateRecord,
} from './types';

export type SyncChoice = 'merge' | 'useCloud' | 'useLocal';
export type SyncOutcome =
  | 'upToDate'
  | 'created'
  | 'downloaded'
  | 'uploaded'
  | 'merged';

export type SyncResult =
  | {
      ok: true;
      outcome: SyncOutcome;
      localChanged: boolean;
      changedKeys: string[];
      syncedAt: number;
      pendingSubscriptions: boolean;
    }
  | {
      ok: false;
      error: CloudErrorCode | 'needsChoice';
      message?: string;
    };

export interface SyncDeps {
  db: PixStashDB;
  drive: DriveClient;
  now?: () => number;
}

const SYNC_STATE_ID = 'library' as const;
const MAX_SYNC_ATTEMPTS = 3;

let syncQueue: Promise<unknown> = Promise.resolve();

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupMemberships(rows: readonly FolderItem[]): Map<string, FolderItem[]> {
  const byKey = new Map<string, FolderItem[]>();
  for (const row of rows) {
    let list = byKey.get(row.itemKey);
    if (!list) {
      list = [];
      byKey.set(row.itemKey, list);
    }
    list.push(row);
  }
  for (const list of byKey.values()) {
    list.sort((a, b) => compareStr(a.folderId, b.folderId));
  }
  return byKey;
}

function parseEncryption(raw: unknown): CloudEncryption | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.salt === 'string' &&
    rec.salt.length > 0 &&
    typeof rec.key === 'string' &&
    rec.key.length > 0
  ) {
    return { salt: rec.salt, key: rec.key };
  }
  return undefined;
}

function toSubscriptionRef(sub: Subscription): SubscriptionRef {
  const ref: SubscriptionRef = {
    id: sub.id,
    kind: sub.kind,
    name: sub.name,
    addedAt: sub.addedAt,
    order: sub.order,
  };
  if (sub.resourceKey) {
    ref.resourceKey = sub.resourceKey;
  }
  if (sub.encryption) {
    ref.encryption = { ...sub.encryption };
  }
  return ref;
}

function isPartKind(value: unknown): value is PartKind {
  return value === 'category' || value === 'folder';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parsePublication(raw: unknown): Publication | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.id !== 'string' ||
    rec.id.length === 0 ||
    !isPartKind(rec.kind) ||
    typeof rec.sourceId !== 'string' ||
    typeof rec.name !== 'string' ||
    typeof rec.contentHash !== 'string' ||
    typeof rec.includeNotes !== 'boolean' ||
    !isFiniteNumber(rec.publishedAt) ||
    !isFiniteNumber(rec.updatedAt)
  ) {
    return null;
  }
  if (
    rec.includeRatings !== undefined &&
    typeof rec.includeRatings !== 'boolean'
  ) {
    return null;
  }
  const encryption = parseEncryption(rec.encryption);
  return {
    id: rec.id,
    kind: rec.kind,
    sourceId: rec.sourceId,
    name: rec.name,
    includeNotes: rec.includeNotes,
    ...(rec.includeRatings !== undefined
      ? { includeRatings: rec.includeRatings }
      : {}),
    publishedAt: rec.publishedAt,
    updatedAt: rec.updatedAt,
    contentHash: rec.contentHash,
    ...(encryption ? { encryption } : {}),
  };
}

function parseSubscriptionRef(raw: unknown): SubscriptionRef | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.id !== 'string' ||
    rec.id.length === 0 ||
    !isPartKind(rec.kind) ||
    typeof rec.name !== 'string' ||
    !isFiniteNumber(rec.addedAt) ||
    !isFiniteNumber(rec.order)
  ) {
    return null;
  }
  if (rec.resourceKey !== undefined && typeof rec.resourceKey !== 'string') {
    return null;
  }
  const ref: SubscriptionRef = {
    id: rec.id,
    kind: rec.kind,
    name: rec.name,
    addedAt: rec.addedAt,
    order: rec.order,
  };
  if (rec.resourceKey) {
    ref.resourceKey = rec.resourceKey;
  }
  const encryption = parseEncryption(rec.encryption);
  if (encryption) {
    ref.encryption = encryption;
  }
  return ref;
}

export async function readLocalContent(db: PixStashDB): Promise<SyncContent> {
  return db.transaction(
    'r',
    [
      db.categories,
      db.folders,
      db.items,
      db.folderItems,
      db.publications,
      db.subscriptions,
    ],
    async () => {
      const [
        categories,
        folders,
        items,
        folderItems,
        publications,
        subscriptions,
      ] = await Promise.all([
        db.categories.toArray(),
        db.folders.toArray(),
        db.items.toArray(),
        db.folderItems.toArray(),
        db.publications.toArray(),
        db.subscriptions.toArray(),
      ]);
      return {
        categories,
        folders,
        items,
        folderItems,
        publications,
        subscriptions: subscriptions.map(toSubscriptionRef),
      };
    },
  );
}

/**
 * Replaces the local library with `content`. When `expected` is given and the
 * local library no longer equals it (a write landed while the sync was waiting
 * on Drive), nothing is written and `null` is returned so the caller can retry.
 */
export async function writeLocalContent(
  db: PixStashDB,
  content: SyncContent,
  now = Date.now(),
  expected?: SyncContent,
): Promise<{ changedKeys: string[]; pendingSubscriptions: boolean } | null> {
  const categories = content.categories.map((c) => ({ ...c }));
  const folders = content.folders.map((f) => ({ ...f }));
  if (!folders.some((f) => f.id === UNSORTED_FOLDER_ID)) {
    folders.push({
      id: UNSORTED_FOLDER_ID,
      name: '',
      categoryId: null,
      order: 0,
      createdAt: now,
    });
  }
  const items = content.items.map((i) => ({ ...i }));
  const folderItems = content.folderItems.map((fi) => ({ ...fi }));
  const publications = (content.publications ?? []).map((p) =>
    p.encryption ? { ...p, encryption: { ...p.encryption } } : { ...p },
  );
  const subscriptionRefs = content.subscriptions ?? [];

  return db.transaction(
    'rw',
    [
      db.items,
      db.categories,
      db.folders,
      db.folderItems,
      db.thumbs,
      db.publications,
      db.subscriptions,
    ],
    async () => {
      const [prevItems, prevFolderItems, prevThumbKeys, prevSubscriptions] =
        await Promise.all([
          db.items.toArray(),
          db.folderItems.toArray(),
          db.thumbs.toCollection().primaryKeys() as Promise<string[]>,
          db.subscriptions.toArray(),
        ]);

      if (expected) {
        const [prevCategories, prevFolders, prevPublications] =
          await Promise.all([
            db.categories.toArray(),
            db.folders.toArray(),
            db.publications.toArray(),
          ]);
        const current: SyncContent = {
          categories: prevCategories,
          folders: prevFolders,
          items: prevItems,
          folderItems: prevFolderItems,
          publications: prevPublications,
          subscriptions: prevSubscriptions.map(toSubscriptionRef),
        };
        if (!contentEquals(current, expected)) {
          return null;
        }
      }

      const nextItemKeys = new Set(items.map((i) => i.key));
      const staleThumbKeys = prevThumbKeys.filter((k) => !nextItemKeys.has(k));
      if (staleThumbKeys.length > 0) {
        await db.thumbs.bulkDelete(staleThumbKeys);
      }

      await Promise.all([
        db.items.clear(),
        db.categories.clear(),
        db.folders.clear(),
        db.folderItems.clear(),
        db.publications.clear(),
      ]);

      if (categories.length > 0) {
        await db.categories.bulkAdd(categories);
      }
      if (folders.length > 0) {
        await db.folders.bulkAdd(folders);
      }
      if (items.length > 0) {
        await db.items.bulkAdd(items);
      }
      if (folderItems.length > 0) {
        await db.folderItems.bulkAdd(folderItems);
      }
      if (publications.length > 0) {
        await db.publications.bulkAdd(publications);
      }

      const prevSubsById = new Map(prevSubscriptions.map((s) => [s.id, s]));
      const nextSubIds = new Set(subscriptionRefs.map((s) => s.id));
      const removedSubIds = prevSubscriptions
        .filter((s) => !nextSubIds.has(s.id))
        .map((s) => s.id);
      if (removedSubIds.length > 0) {
        await db.subscriptions.bulkDelete(removedSubIds);
      }

      const subsToPut: Subscription[] = [];
      let pendingSubscriptions = false;
      for (const ref of subscriptionRefs) {
        const existing = prevSubsById.get(ref.id);
        if (existing) {
          const updated: Subscription = {
            ...existing,
            kind: ref.kind,
            order: ref.order,
            name: ref.name,
          };
          if (ref.resourceKey) {
            updated.resourceKey = ref.resourceKey;
          } else {
            delete updated.resourceKey;
          }
          if (ref.encryption) {
            updated.encryption = { ...ref.encryption };
          } else {
            delete updated.encryption;
          }
          subsToPut.push(updated);
        } else {
          const inserted: Subscription = {
            id: ref.id,
            kind: ref.kind,
            name: ref.name,
            addedAt: ref.addedAt,
            order: ref.order,
            data: null,
            contentHash: '',
            checkedAt: 0,
            updatedAt: 0,
            status: 'pending',
          };
          if (ref.resourceKey) {
            inserted.resourceKey = ref.resourceKey;
          }
          if (ref.encryption) {
            inserted.encryption = { ...ref.encryption };
          }
          subsToPut.push(inserted);
          pendingSubscriptions = true;
        }
      }
      if (subsToPut.length > 0) {
        await db.subscriptions.bulkPut(subsToPut);
      }

      const allItemKeys = items.map((i) => i.key);
      await dropUnsortedIfFiled(db, allItemKeys);
      await fileOrphansIntoUnsorted(db, allItemKeys, now);

      const nextFolderItems = await db.folderItems.toArray();

      const changed = new Set<string>();
      const prevItemsByKey = new Map(prevItems.map((i) => [i.key, i]));
      const nextItemsByKey = new Map(items.map((i) => [i.key, i]));
      for (const key of new Set([
        ...prevItemsByKey.keys(),
        ...nextItemsByKey.keys(),
      ])) {
        const prev = prevItemsByKey.get(key);
        const next = nextItemsByKey.get(key);
        if (!prev || !next || stableStringify(prev) !== stableStringify(next)) {
          changed.add(key);
        }
      }

      const prevMemberships = groupMemberships(prevFolderItems);
      const nextMemberships = groupMemberships(nextFolderItems);
      for (const key of new Set([
        ...prevMemberships.keys(),
        ...nextMemberships.keys(),
      ])) {
        const prev = prevMemberships.get(key) ?? [];
        const next = nextMemberships.get(key) ?? [];
        if (stableStringify(prev) !== stableStringify(next)) {
          changed.add(key);
        }
      }

      return {
        changedKeys: [...changed].sort(compareStr),
        pendingSubscriptions,
      };
    },
  );
}

export function contentToJson(content: SyncContent, now: Date): string {
  const normalized = normalizeContent(content);
  const file: ExportFile & {
    cloud: {
      publications: Publication[];
      subscriptions: SubscriptionRef[];
    };
  } = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    scope: { type: 'all' },
    categories: normalized.categories,
    folders: normalized.folders,
    items: normalized.items,
    folderItems: normalized.folderItems,
    cloud: {
      publications: normalized.publications,
      subscriptions: normalized.subscriptions,
    },
  };
  return JSON.stringify(file);
}

export function parseRemote(
  json: string,
):
  | { ok: true; content: SyncContent }
  | { ok: false; error: 'invalidRemote' | 'newerVersion'; message?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    return {
      ok: false,
      error: 'invalidRemote',
      message: err instanceof Error ? err.message : 'Invalid JSON',
    };
  }

  const parsed = parseExportFile(raw);
  if (!parsed.ok) {
    if (parsed.error === 'newerVersion') {
      return { ok: false, error: 'newerVersion', message: parsed.message };
    }
    return { ok: false, error: 'invalidRemote', message: parsed.message };
  }

  if (parsed.data.file.scope.type !== 'all') {
    return {
      ok: false,
      error: 'invalidRemote',
      message: 'Remote library file must have scope "all"',
    };
  }

  const publications: Publication[] = [];
  const subscriptions: SubscriptionRef[] = [];
  if (raw && typeof raw === 'object') {
    const cloud = (raw as Record<string, unknown>).cloud;
    if (cloud && typeof cloud === 'object') {
      const cloudRec = cloud as Record<string, unknown>;
      if (Array.isArray(cloudRec.publications)) {
        for (const item of cloudRec.publications) {
          const pub = parsePublication(item);
          if (pub) publications.push(pub);
        }
      }
      if (Array.isArray(cloudRec.subscriptions)) {
        for (const item of cloudRec.subscriptions) {
          const ref = parseSubscriptionRef(item);
          if (ref) subscriptions.push(ref);
        }
      }
    }
  }

  const { categories, folders, items, folderItems } = parsed.data.file;
  return {
    ok: true,
    content: {
      categories,
      folders,
      items,
      folderItems,
      publications,
      subscriptions,
    },
  };
}

export async function getSyncState(
  db: PixStashDB,
): Promise<SyncStateRecord | undefined> {
  return db.syncState.get(SYNC_STATE_ID);
}

export async function clearSyncState(db: PixStashDB): Promise<void> {
  await db.syncState.delete(SYNC_STATE_ID);
}

type FinishOutcome =
  | { kind: 'done'; result: SyncResult }
  | { kind: 'retry' };

async function runSync(
  deps: SyncDeps,
  opts?: { choice?: SyncChoice },
): Promise<SyncResult> {
  const { db, drive } = deps;
  const nowFn = deps.now ?? Date.now;

  let anyLocalChanged = false;
  let anyPendingSubscriptions = false;
  const allChangedKeys = new Set<string>();

  async function finish(
    result: SyncContent,
    localBefore: SyncContent,
    remoteContent: SyncContent | null,
    remoteInfo: DriveFileInfo | null,
    // The remote content `result` was merged against, when it is a valid
    // common ancestor for the next attempt (three-way syncs only).
    mergedRemote: SyncContent | null = null,
  ): Promise<FinishOutcome> {
    const nowTs = nowFn();
    let localWritten = false;
    if (!contentEquals(result, localBefore)) {
      const written = await writeLocalContent(db, result, nowTs, localBefore);
      if (!written) {
        // A local write landed while waiting on Drive: merge again from it.
        return { kind: 'retry' };
      }
      const { changedKeys, pendingSubscriptions } = written;
      localWritten = true;
      anyLocalChanged = true;
      if (pendingSubscriptions) {
        anyPendingSubscriptions = true;
      }
      for (const key of changedKeys) {
        allChangedKeys.add(key);
      }
    }

    const localAfter = await readLocalContent(db);

    if (!remoteInfo) {
      const created = await drive.createLibraryFile(
        contentToJson(localAfter, new Date(nowTs)),
      );
      await db.syncState.put({
        id: SYNC_STATE_ID,
        fileId: created.id,
        remoteVersion: created.version,
        base: stableStringify(normalizeContent(localAfter)),
        syncedAt: nowTs,
      });
      return {
        kind: 'done',
        result: {
          ok: true,
          outcome: 'created',
          localChanged: anyLocalChanged,
          changedKeys: [...allChangedKeys].sort(compareStr),
          syncedAt: nowTs,
          pendingSubscriptions: anyPendingSubscriptions,
        },
      };
    }

    let uploaded = false;
    let finalVersion = remoteInfo.version;
    if (!remoteContent || !contentEquals(localAfter, remoteContent)) {
      const latest = await drive.getFileInfo(remoteInfo.id);
      if (!latest || latest.trashed || latest.version !== remoteInfo.version) {
        if (localWritten && mergedRemote) {
          // The local library now contains `mergedRemote`, so it is the
          // common ancestor for the retry. Keeping the old base would replay
          // that remote content as local edits over the newer remote.
          await db.syncState.put({
            id: SYNC_STATE_ID,
            fileId: remoteInfo.id,
            remoteVersion: remoteInfo.version,
            base: stableStringify(normalizeContent(mergedRemote)),
            syncedAt: nowTs,
          });
        }
        return { kind: 'retry' };
      }
      const updated = await drive.updateFile(
        remoteInfo.id,
        contentToJson(localAfter, new Date(nowTs)),
      );
      finalVersion = updated.version;
      uploaded = true;
    }

    await db.syncState.put({
      id: SYNC_STATE_ID,
      fileId: remoteInfo.id,
      remoteVersion: finalVersion,
      base: stableStringify(normalizeContent(localAfter)),
      syncedAt: nowTs,
    });

    const changedLocally = localWritten || anyLocalChanged;
    let outcome: SyncOutcome;
    if (changedLocally && uploaded) {
      outcome = 'merged';
    } else if (changedLocally) {
      outcome = 'downloaded';
    } else if (uploaded) {
      outcome = 'uploaded';
    } else {
      outcome = 'upToDate';
    }

    return {
      kind: 'done',
      result: {
        ok: true,
        outcome,
        localChanged: changedLocally,
        changedKeys: [...allChangedKeys].sort(compareStr),
        syncedAt: nowTs,
        pendingSubscriptions: anyPendingSubscriptions,
      },
    };
  }

  try {
    for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt += 1) {
      const [state, local] = await Promise.all([
        getSyncState(db),
        readLocalContent(db),
      ]);

      let outcome: FinishOutcome;

      if (!state) {
        // First sync on this device.
        const remoteInfo = await drive.findLibraryFile();
        if (!remoteInfo) {
          outcome = await finish(local, local, null, null);
        } else {
          const json = await drive.download(remoteInfo.id);
          const parsed = parseRemote(json);
          if (!parsed.ok) {
            return {
              ok: false,
              error: parsed.error,
              message: parsed.message,
            };
          }
          const remote = parsed.content;
          if (isEmptyContent(local)) {
            outcome = await finish(remote, local, remote, remoteInfo);
          } else {
            const choice = opts?.choice;
            if (!choice) {
              return { ok: false, error: 'needsChoice' };
            }
            if (choice === 'useCloud') {
              outcome = await finish(remote, local, remote, remoteInfo);
            } else if (choice === 'useLocal') {
              outcome = await finish(local, local, remote, remoteInfo);
            } else {
              const merged = mergeContent(
                EMPTY_CONTENT,
                local,
                alignIds(local, remote),
              );
              outcome = await finish(merged, local, remote, remoteInfo);
            }
          }
        }
      } else {
        // Subsequent sync with an existing base.
        let remoteInfo = await drive.getFileInfo(state.fileId);
        if (!remoteInfo || remoteInfo.trashed) {
          remoteInfo = await drive.findLibraryFile();
        }

        if (!remoteInfo) {
          outcome = await finish(local, local, null, null);
        } else {
          const sameRemoteVersion =
            remoteInfo.id === state.fileId &&
            remoteInfo.version === state.remoteVersion;
          const localSerialized = stableStringify(normalizeContent(local));

          if (sameRemoteVersion && localSerialized === state.base) {
            const nowTs = nowFn();
            await db.syncState.put({ ...state, syncedAt: nowTs });
            return {
              ok: true,
              outcome: anyLocalChanged ? 'downloaded' : 'upToDate',
              localChanged: anyLocalChanged,
              changedKeys: [...allChangedKeys].sort(compareStr),
              syncedAt: nowTs,
              pendingSubscriptions: anyPendingSubscriptions,
            };
          }

          const base = normalizeContent(JSON.parse(state.base) as SyncContent);
          let remote: SyncContent;
          if (sameRemoteVersion) {
            remote = base;
          } else {
            const json = await drive.download(remoteInfo.id);
            const parsed = parseRemote(json);
            if (!parsed.ok) {
              return {
                ok: false,
                error: parsed.error,
                message: parsed.message,
              };
            }
            remote = parsed.content;
          }

          const merged = mergeContent(base, local, remote);
          outcome = await finish(merged, local, remote, remoteInfo, remote);
        }
      }

      if (outcome.kind === 'done') {
        return outcome.result;
      }
    }

    return {
      ok: false,
      error: 'network',
      message: 'Remote library kept changing',
    };
  } catch (err) {
    if (err instanceof CloudRequestError) {
      return { ok: false, error: err.code, message: err.message };
    }
    return {
      ok: false,
      error: 'network',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = syncQueue.then(fn);
  syncQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function syncLibrary(
  deps: SyncDeps,
  opts?: { choice?: SyncChoice },
): Promise<SyncResult> {
  return runExclusive(() => runSync(deps, opts));
}
