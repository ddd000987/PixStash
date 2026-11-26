// Library sync engine for Google Drive. See docs/SPEC.md section 13.4.

import { parseExportFile } from '../backup/format';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportFileV1,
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
  type CloudErrorCode,
  type DriveClient,
  type DriveFileInfo,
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

export async function readLocalContent(db: PixStashDB): Promise<SyncContent> {
  return db.transaction(
    'r',
    [db.categories, db.folders, db.items, db.folderItems],
    async () => {
      const [categories, folders, items, folderItems] = await Promise.all([
        db.categories.toArray(),
        db.folders.toArray(),
        db.items.toArray(),
        db.folderItems.toArray(),
      ]);
      return { categories, folders, items, folderItems };
    },
  );
}

export async function writeLocalContent(
  db: PixStashDB,
  content: SyncContent,
  now = Date.now(),
): Promise<{ changedKeys: string[] }> {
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

  return db.transaction(
    'rw',
    [db.items, db.categories, db.folders, db.folderItems, db.thumbs],
    async () => {
      const [prevItems, prevFolderItems, prevThumbKeys] = await Promise.all([
        db.items.toArray(),
        db.folderItems.toArray(),
        db.thumbs.toCollection().primaryKeys() as Promise<string[]>,
      ]);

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

      return { changedKeys: [...changed].sort(compareStr) };
    },
  );
}

export function contentToJson(content: SyncContent, now: Date): string {
  const normalized = normalizeContent(content);
  const file: ExportFileV1 = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    scope: { type: 'all' },
    categories: normalized.categories,
    folders: normalized.folders,
    items: normalized.items,
    folderItems: normalized.folderItems,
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

  const { categories, folders, items, folderItems } = parsed.data.file;
  return {
    ok: true,
    content: { categories, folders, items, folderItems },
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
  const allChangedKeys = new Set<string>();

  async function finish(
    result: SyncContent,
    localBefore: SyncContent,
    remoteContent: SyncContent | null,
    remoteInfo: DriveFileInfo | null,
  ): Promise<FinishOutcome> {
    const nowTs = nowFn();
    let localWritten = false;
    if (!contentEquals(result, localBefore)) {
      const { changedKeys } = await writeLocalContent(db, result, nowTs);
      localWritten = true;
      anyLocalChanged = true;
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
        },
      };
    }

    let uploaded = false;
    let finalVersion = remoteInfo.version;
    if (!remoteContent || !contentEquals(localAfter, remoteContent)) {
      const latest = await drive.getFileInfo(remoteInfo.id);
      if (!latest || latest.trashed || latest.version !== remoteInfo.version) {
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
            };
          }

          const base = JSON.parse(state.base) as SyncContent;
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
          outcome = await finish(merged, local, remote, remoteInfo);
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

export function syncLibrary(
  deps: SyncDeps,
  opts?: { choice?: SyncChoice },
): Promise<SyncResult> {
  const run = syncQueue.then(() => runSync(deps, opts));
  syncQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
