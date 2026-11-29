// Pixiv bookmark archive: scan, storage helpers, and copy-to-stash.
// See docs/SPEC.md section 14.

import type { PixStashDB } from './db';
import { HttpError, parseRetryAfter, type GetJson } from './pixiv/ajax';
import { toIllustType, toXRestrict } from './pixiv/api';
import { dropUnsortedIfFiled } from './repo';
import type { RequestQueue } from './requestQueue';
import { resizeThumb } from './thumbCache';
import {
  itemKey,
  type FolderItem,
  type Item,
  type PixivBookmark,
  type PixivBookmarkThumb,
  type Thumb,
  type WorkItem,
  type WorkSnapshot,
} from './types';

export const PIXIV_USER_ID_STORAGE_KEY = 'pixivUserId';
export const BOOKMARK_ARCHIVE_LAST_SCAN_KEY = 'bookmarkArchiveLastScan';
export const BOOKMARK_ARCHIVE_PROGRESS_KEY = 'bookmarkArchiveProgress';

export const SCAN_PAGE_LIMIT = 100;
export const BOOKMARK_PAGE_LIMIT = 48;
export const MIN_SCAN_GAP_MS = 1000;

const RATE_LIMIT_BACKOFF_MS = [30_000, 60_000, 120_000] as const;
const MAX_CONSECUTIVE_THUMB_FAILURES = 10;
const THUMB_CHECKPOINT_INTERVAL = 25;

export type BookmarkRest = 'show' | 'hide';

export interface PixivBookmarkWorkRaw {
  id?: string | number;
  title?: string;
  illustType?: number;
  xRestrict?: number;
  aiType?: number;
  url?: string;
  tags?: unknown;
  userId?: string | number;
  userName?: string;
  width?: number;
  height?: number;
  pageCount?: number;
  bookmarkData?: { id?: string | number; private?: boolean } | null;
  isMasked?: boolean;
  createDate?: string;
}

export interface PixivBookmarkListBody {
  works: PixivBookmarkWorkRaw[];
  total: number;
}

export type ArchiveScanPhase = 'list' | 'thumbs';
export type ArchiveScanMode = 'full' | 'quick';

export interface ArchiveProgress {
  phase: ArchiveScanPhase;
  done: number;
  total: number;
}

export interface ArchiveScanCounts {
  saved: number;
  updated: number;
  newlyDeleted: number;
  deletedBeforeArchived: number;
  removed: number;
  thumbsSaved: number;
  thumbsFailed: number;
}

export interface ArchiveLastScan {
  at: number;
  mode: ArchiveScanMode;
  complete: boolean;
  counts: ArchiveScanCounts;
}

export interface ArchiveScanCheckpoint {
  userId: string;
  mode: ArchiveScanMode;
  startedAt: number;
  phase: ArchiveScanPhase;
  rest: BookmarkRest;
  offset: number;
  counts: ArchiveScanCounts;
  updatedAt: number;
}

export type ArchiveScanErrorCode =
  | 'busy'
  | 'noUserId'
  | 'fetchFailed'
  | 'rateLimited'
  | 'noProgress'
  | 'userMismatch';

export type ArchiveScanResult =
  | {
      ok: true;
      mode: ArchiveScanMode;
      complete: boolean;
      cancelled: boolean;
      counts: ArchiveScanCounts;
      changedOwnKeys: string[];
    }
  | {
      ok: false;
      /** Known codes include 'busy', 'noUserId', 'fetchFailed', 'rateLimited', 'noProgress', 'userMismatch'. */
      error: string;
      message?: string;
      /** Own items whose `goneAt` was already written before the failure. */
      changedOwnKeys?: string[];
    };

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function parseArchiveScanCounts(raw: unknown): ArchiveScanCounts | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<ArchiveScanCounts>;
  if (
    !isFiniteNumber(c.saved) ||
    !isFiniteNumber(c.updated) ||
    !isFiniteNumber(c.newlyDeleted) ||
    !isFiniteNumber(c.deletedBeforeArchived) ||
    !isFiniteNumber(c.removed) ||
    !isFiniteNumber(c.thumbsSaved) ||
    !isFiniteNumber(c.thumbsFailed)
  ) {
    return null;
  }
  return {
    saved: c.saved,
    updated: c.updated,
    newlyDeleted: c.newlyDeleted,
    deletedBeforeArchived: c.deletedBeforeArchived,
    removed: c.removed,
    thumbsSaved: c.thumbsSaved,
    thumbsFailed: c.thumbsFailed,
  };
}

export function parseArchiveScanCheckpoint(
  raw: unknown,
): ArchiveScanCheckpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<ArchiveScanCheckpoint>;
  if (
    typeof rec.userId !== 'string' ||
    rec.userId.length === 0 ||
    (rec.mode !== 'full' && rec.mode !== 'quick') ||
    !isFiniteNumber(rec.startedAt) ||
    (rec.phase !== 'list' && rec.phase !== 'thumbs') ||
    (rec.rest !== 'show' && rec.rest !== 'hide') ||
    !isFiniteNumber(rec.offset) ||
    rec.offset < 0 ||
    !isFiniteNumber(rec.updatedAt)
  ) {
    return null;
  }
  const counts = parseArchiveScanCounts(rec.counts);
  if (!counts) return null;
  return {
    userId: rec.userId,
    mode: rec.mode,
    startedAt: rec.startedAt,
    phase: rec.phase,
    rest: rec.rest,
    offset: rec.offset,
    counts,
    updatedAt: rec.updatedAt,
  };
}

export function parseArchiveLastScan(raw: unknown): ArchiveLastScan | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<ArchiveLastScan>;
  if (
    typeof rec.at !== 'number' ||
    typeof rec.complete !== 'boolean' ||
    !rec.counts ||
    typeof rec.counts !== 'object'
  ) {
    return null;
  }
  const mode: ArchiveScanMode = rec.mode === 'quick' ? 'quick' : 'full';
  return {
    at: rec.at,
    mode,
    complete: rec.complete,
    counts: rec.counts,
  };
}

export interface ArchiveStats {
  archived: number;
  deleted: number;
  removed: number;
  thumbCount: number;
  thumbBytes: number;
}

export interface ScanBookmarksDeps {
  db: PixStashDB;
  getJson: GetJson;
  queue: RequestQueue;
  mode?: ArchiveScanMode;
  thumbFetch?: typeof fetch;
  resize?: (blob: Blob) => Promise<Blob>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onProgress?: (progress: ArchiveProgress) => void;
  signal?: AbortSignal;
  resumeFrom?: ArchiveScanCheckpoint;
  saveCheckpoint?: (cp: ArchiveScanCheckpoint) => Promise<void>;
}

export function bookmarksListUrl(
  userId: string,
  rest: BookmarkRest,
  offset: number,
  limit = SCAN_PAGE_LIMIT,
  tag = '',
): string {
  return (
    `https://www.pixiv.net/ajax/user/${encodeURIComponent(userId)}/illusts/bookmarks` +
    `?tag=${encodeURIComponent(tag)}&offset=${offset}&limit=${limit}&rest=${rest}&lang=en`
  );
}

export function parseBookmarkWorkSnapshot(
  work: PixivBookmarkWorkRaw,
  now = Date.now(),
): WorkSnapshot {
  const rawTags = Array.isArray(work.tags) ? work.tags : [];
  const tags = rawTags.filter(
    (tag): tag is string => typeof tag === 'string' && tag.length > 0,
  );

  return {
    title: typeof work.title === 'string' ? work.title : '',
    userId: work.userId !== undefined && work.userId !== null ? String(work.userId) : '',
    userName: typeof work.userName === 'string' ? work.userName : '',
    tags,
    xRestrict: toXRestrict(Number(work.xRestrict ?? 0)),
    aiType: Number(work.aiType ?? 0),
    illustType: toIllustType(Number(work.illustType ?? 0)),
    pageCount: Number(work.pageCount ?? 0),
    width: Number(work.width ?? 0),
    height: Number(work.height ?? 0),
    createDate: typeof work.createDate === 'string' ? work.createDate : '',
    thumbUrl: typeof work.url === 'string' ? work.url : '',
    fetchedAt: now,
  };
}

export function parseBookmarkListBody(body: unknown): PixivBookmarkListBody {
  if (!body || typeof body !== 'object') {
    throw new Error('Invalid Pixiv bookmarks response');
  }
  const rec = body as { works?: unknown; total?: unknown };
  if (!Array.isArray(rec.works)) {
    throw new Error('Invalid Pixiv bookmarks response');
  }
  const total =
    typeof rec.total === 'number' && Number.isFinite(rec.total) ? rec.total : 0;
  return {
    works: rec.works as PixivBookmarkWorkRaw[],
    total,
  };
}

function isPximgUrl(url: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname === 'i.pximg.net';
  } catch {
    return false;
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function scanBookmarks(
  userId: string,
  deps: ScanBookmarksDeps,
): Promise<ArchiveScanResult> {
  const { db, getJson, queue, onProgress, signal, resumeFrom, saveCheckpoint } =
    deps;
  const mode: ArchiveScanMode = resumeFrom
    ? resumeFrom.mode
    : deps.mode === 'quick'
      ? 'quick'
      : 'full';
  const thumbFetch = deps.thumbFetch ?? fetch;
  const resize = deps.resize ?? resizeThumb;
  const nowFn = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;

  const counts: ArchiveScanCounts = resumeFrom
    ? { ...resumeFrom.counts }
    : {
        saved: 0,
        updated: 0,
        newlyDeleted: 0,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 0,
        thumbsFailed: 0,
      };

  const scanStartedAt = resumeFrom ? resumeFrom.startedAt : nowFn();
  const thumbQueue = new Map<string, string>();
  const changedOwnKeys = new Set<string>();
  let listDone = 0;
  let showTotal = 0;
  let hideTotal = 0;

  const cancelledResult = (): ArchiveScanResult => ({
    ok: true,
    mode,
    complete: false,
    cancelled: true,
    counts,
    changedOwnKeys: [...changedOwnKeys],
  });

  const emitCheckpoint = async (
    phase: ArchiveScanPhase,
    rest: BookmarkRest,
    offset: number,
  ): Promise<void> => {
    if (!saveCheckpoint) return;
    await saveCheckpoint({
      userId,
      mode,
      startedAt: scanStartedAt,
      phase,
      rest,
      offset,
      counts: { ...counts },
      updatedAt: nowFn(),
    });
  };

  if (signal?.aborted) {
    return cancelledResult();
  }

  if (!resumeFrom) {
    await emitCheckpoint('list', 'show', 0);
  }

  // Step 1 & 2: Read rest=show then rest=hide page by page (skipped when resuming in thumbs phase).
  if (resumeFrom?.phase !== 'thumbs') {
    const rests: readonly BookmarkRest[] =
      resumeFrom?.rest === 'hide' ? ['hide'] : ['show', 'hide'];

    for (const rest of rests) {
      let offset =
        resumeFrom && resumeFrom.rest === rest
          ? Math.max(0, resumeFrom.offset - SCAN_PAGE_LIMIT)
          : 0;
      if (resumeFrom && resumeFrom.rest === rest) {
        listDone = offset;
      }
      let firstPage = true;

      while (true) {
        if (signal?.aborted) {
          return cancelledResult();
        }

        let body: PixivBookmarkListBody | null = null;
        for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt += 1) {
          if (signal?.aborted) {
            return cancelledResult();
          }
          try {
            const url = bookmarksListUrl(
              userId,
              rest,
              offset,
              SCAN_PAGE_LIMIT,
              '',
            );
            const raw = await queue.run(() => getJson(url));
            body = parseBookmarkListBody(raw);
            break;
          } catch (err) {
            if (signal?.aborted) {
              return cancelledResult();
            }
            if (err instanceof HttpError && isRetryableStatus(err.status)) {
              if (attempt < RATE_LIMIT_BACKOFF_MS.length) {
                const delay =
                  err.retryAfterMs ?? RATE_LIMIT_BACKOFF_MS[attempt]!;
                queue.pauseUntil(nowFn() + delay);
                await sleep(delay, signal);
                if (signal?.aborted) {
                  return cancelledResult();
                }
                continue;
              }
              return {
                ok: false,
                error: 'rateLimited',
                message: err.message,
                changedOwnKeys: [...changedOwnKeys],
              };
            }
            return {
              ok: false,
              error: 'fetchFailed',
              message: err instanceof Error ? err.message : String(err),
              changedOwnKeys: [...changedOwnKeys],
            };
          }
        }

        if (!body || signal?.aborted) {
          return cancelledResult();
        }

        if (firstPage) {
          if (rest === 'show') {
            showTotal = body.total;
          } else {
            hideTotal = body.total;
          }
          firstPage = false;
        }

        const { works, total } = body;
        const now = Math.max(scanStartedAt, nowFn());
        let sawKnownOnPage = false;

        for (const work of works) {
          const illustId =
            work.id !== undefined && work.id !== null ? String(work.id) : '';
          if (!illustId) continue;

          const existing = await db.pixivBookmarks.get(illustId);
          const rawBookmarkId =
            work.bookmarkData?.id !== undefined &&
            work.bookmarkData?.id !== null
              ? String(work.bookmarkData.id)
              : '';
          if (
            existing !== undefined &&
            existing.lastSeenAt < scanStartedAt &&
            rawBookmarkId !== '' &&
            existing.bookmarkId === rawBookmarkId
          ) {
            sawKnownOnPage = true;
          }

          if (work.isMasked) {
            if (existing) {
              const updated: PixivBookmark = {
                illustId: existing.illustId,
                bookmarkId: rawBookmarkId || existing.bookmarkId,
                private: rest === 'hide',
                snapshot: existing.snapshot,
                firstSeenAt: existing.firstSeenAt,
                lastSeenAt: now,
                deletedAt: existing.deletedAt ?? now,
              };
              if (existing.deletedAt === undefined) {
                counts.newlyDeleted += 1;
              }
              await db.pixivBookmarks.put(updated);
            } else {
              counts.deletedBeforeArchived += 1;
            }

            const ownItems = await db.items
              .where('pixivId')
              .equals(illustId)
              .toArray();
            const toMarkGone: Item[] = [];
            for (const own of ownItems) {
              if (own.type !== 'user' && own.goneAt === undefined) {
                toMarkGone.push({ ...own, goneAt: now });
                changedOwnKeys.add(own.key);
              }
            }
            if (toMarkGone.length > 0) {
              await db.items.bulkPut(toMarkGone);
            }
            continue;
          }

          const snapshot = parseBookmarkWorkSnapshot(work, now);
          const bookmarkId = rawBookmarkId || (existing?.bookmarkId ?? '');

          const record: PixivBookmark = {
            illustId,
            bookmarkId,
            private: rest === 'hide',
            snapshot,
            firstSeenAt: existing ? existing.firstSeenAt : now,
            lastSeenAt: now,
          };
          await db.pixivBookmarks.put(record);

          const ownItems = await db.items
            .where('pixivId')
            .equals(illustId)
            .toArray();
          const toClearGone: Item[] = [];
          for (const own of ownItems) {
            if (own.type !== 'user' && own.goneAt !== undefined) {
              const cleared = { ...own };
              delete cleared.goneAt;
              toClearGone.push(cleared);
              changedOwnKeys.add(own.key);
            }
          }
          if (toClearGone.length > 0) {
            await db.items.bulkPut(toClearGone);
          }

          if (existing) {
            counts.updated += 1;
          } else {
            counts.saved += 1;
          }

          if (isPximgUrl(snapshot.thumbUrl)) {
            const thumbUrlChanged =
              existing !== undefined &&
              existing.snapshot.thumbUrl !== snapshot.thumbUrl;
            const hasThumb = thumbUrlChanged
              ? false
              : (await db.pixivBookmarkThumbs.get(illustId)) !== undefined;
            if (!hasThumb) {
              thumbQueue.set(illustId, snapshot.thumbUrl);
            }
          }
        }

        listDone += works.length;
        onProgress?.({
          phase: 'list',
          done: listDone,
          total: Math.max(listDone, showTotal + hideTotal),
        });

        offset += works.length;
        const restDone =
          works.length === 0 ||
          offset >= total ||
          (mode === 'quick' && sawKnownOnPage);

        if (restDone) {
          if (rest === 'show') {
            await emitCheckpoint('list', 'hide', 0);
          } else {
            await emitCheckpoint('list', 'hide', offset);
          }
          break;
        }
        await emitCheckpoint('list', rest, offset);
      }
    }

    // Step 3: Only on a full scan where both lists were read to the end.
    if (mode === 'full') {
      const removedAt = Math.max(scanStartedAt, nowFn());
      const stale = await db.pixivBookmarks
        .where('lastSeenAt')
        .below(scanStartedAt)
        .toArray();
      const toMarkRemoved: PixivBookmark[] = [];
      for (const record of stale) {
        if (record.removedAt === undefined) {
          toMarkRemoved.push({ ...record, removedAt });
        }
      }
      if (toMarkRemoved.length > 0) {
        await db.pixivBookmarks.bulkPut(toMarkRemoved);
        counts.removed = toMarkRemoved.length;
      }
    }
  }

  // Step 4: Download thumbnails through the same request queue.
  await emitCheckpoint('thumbs', 'hide', 0);

  // Union in-memory queue (including changed thumbUrls) with any archived live
  // bookmark that currently has no saved thumbnail in IndexedDB.
  const existingThumbKeys = new Set(
    (await db.pixivBookmarkThumbs.toCollection().primaryKeys()).map(String),
  );
  const allBookmarks = await db.pixivBookmarks.toArray();
  for (const rec of allBookmarks) {
    if (
      rec.deletedAt === undefined &&
      !existingThumbKeys.has(rec.illustId) &&
      !thumbQueue.has(rec.illustId) &&
      isPximgUrl(rec.snapshot.thumbUrl)
    ) {
      thumbQueue.set(rec.illustId, rec.snapshot.thumbUrl);
    }
  }

  const thumbEntries = [...thumbQueue.entries()];
  const thumbsTotal = thumbEntries.length;
  if (thumbsTotal > 0) {
    onProgress?.({ phase: 'thumbs', done: 0, total: thumbsTotal });
  }

  let thumbsDone = 0;
  let consecutiveThumbFailures = 0;
  for (const [illustId, thumbUrl] of thumbEntries) {
    if (signal?.aborted) {
      return cancelledResult();
    }

    let fetched = false;
    for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt += 1) {
      if (signal?.aborted) {
        return cancelledResult();
      }

      let res: Response;
      try {
        res = await queue.run(() =>
          thumbFetch(thumbUrl, { credentials: 'omit' }),
        );
      } catch {
        if (signal?.aborted) {
          return cancelledResult();
        }
        counts.thumbsFailed += 1;
        consecutiveThumbFailures += 1;
        fetched = true;
        break;
      }

      if (signal?.aborted) {
        return cancelledResult();
      }

      if (isRetryableStatus(res.status)) {
        if (attempt < RATE_LIMIT_BACKOFF_MS.length) {
          const retryAfterHeader = res.headers?.get?.('Retry-After') ?? null;
          const retryAfterMs = parseRetryAfter(retryAfterHeader, nowFn());
          const delay = retryAfterMs ?? RATE_LIMIT_BACKOFF_MS[attempt]!;
          queue.pauseUntil(nowFn() + delay);
          await sleep(delay, signal);
          if (signal?.aborted) {
            return cancelledResult();
          }
          continue;
        }
        return {
          ok: false,
          error: 'rateLimited',
          message: `HTTP ${res.status}`,
          changedOwnKeys: [...changedOwnKeys],
        };
      }

      if (!res.ok) {
        counts.thumbsFailed += 1;
        consecutiveThumbFailures += 1;
        fetched = true;
        break;
      }

      try {
        const rawBlob = await res.blob();
        let blob = rawBlob;
        try {
          blob = await resize(rawBlob);
        } catch {
          blob = rawBlob;
        }
        await db.pixivBookmarkThumbs.put({
          illustId,
          blob,
          mime: blob.type || rawBlob.type || 'image/jpeg',
          savedAt: nowFn(),
        });
        counts.thumbsSaved += 1;
        consecutiveThumbFailures = 0;
      } catch {
        counts.thumbsFailed += 1;
        consecutiveThumbFailures += 1;
      }
      fetched = true;
      break;
    }

    if (!fetched && signal?.aborted) {
      return cancelledResult();
    }

    if (consecutiveThumbFailures >= MAX_CONSECUTIVE_THUMB_FAILURES) {
      return {
        ok: false,
        error: 'fetchFailed',
        message: 'Too many thumbnail failures in a row',
        changedOwnKeys: [...changedOwnKeys],
      };
    }

    thumbsDone += 1;
    if (thumbsDone % THUMB_CHECKPOINT_INTERVAL === 0) {
      await emitCheckpoint('thumbs', 'hide', 0);
    }
    onProgress?.({ phase: 'thumbs', done: thumbsDone, total: thumbsTotal });
  }

  return {
    ok: true,
    mode,
    complete: true,
    cancelled: false,
    counts,
    changedOwnKeys: [...changedOwnKeys],
  };
}

export async function getArchiveStats(db: PixStashDB): Promise<ArchiveStats> {
  const [bookmarks, thumbs] = await Promise.all([
    db.pixivBookmarks.toArray(),
    db.pixivBookmarkThumbs.toArray(),
  ]);

  let deleted = 0;
  let removed = 0;
  for (const b of bookmarks) {
    if (b.deletedAt !== undefined) deleted += 1;
    if (b.removedAt !== undefined) removed += 1;
  }

  let thumbBytes = 0;
  for (const thumb of thumbs) {
    thumbBytes += thumb.blob.size;
  }

  return {
    archived: bookmarks.length,
    deleted,
    removed,
    thumbCount: thumbs.length,
    thumbBytes,
  };
}

export async function getArchivedBookmarks(
  db: PixStashDB,
  ids: string[],
): Promise<{
  records: Record<string, PixivBookmark>;
  thumbs: Record<string, PixivBookmarkThumb>;
}> {
  const uniqueIds = [...new Set(ids)].filter((id) => id.length > 0);
  if (uniqueIds.length === 0) {
    return { records: {}, thumbs: {} };
  }

  const [foundRecords, foundThumbs] = await Promise.all([
    db.pixivBookmarks.bulkGet(uniqueIds),
    db.pixivBookmarkThumbs.bulkGet(uniqueIds),
  ]);

  const records: Record<string, PixivBookmark> = {};
  const thumbs: Record<string, PixivBookmarkThumb> = {};
  for (let i = 0; i < uniqueIds.length; i += 1) {
    const id = uniqueIds[i]!;
    const rec = foundRecords[i];
    if (rec) {
      records[id] = rec;
      const thumb = foundThumbs[i];
      if (thumb) {
        thumbs[id] = thumb;
      }
    }
  }
  return { records, thumbs };
}

export async function blobToDataUrl(
  blob: Blob,
  fallbackMime = 'image/jpeg',
): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const mime = blob.type || fallbackMime;
  return `data:${mime};base64,${btoa(binary)}`;
}

export async function deleteArchivedBookmarks(
  db: PixStashDB,
  illustIds: string[],
): Promise<{ removed: number }> {
  const uniqueIds = [...new Set(illustIds)].filter((id) => id.length > 0);
  if (uniqueIds.length === 0) {
    return { removed: 0 };
  }

  return db.transaction(
    'rw',
    [db.pixivBookmarks, db.pixivBookmarkThumbs],
    async () => {
      const existing = await db.pixivBookmarks.bulkGet(uniqueIds);
      const existingIds = uniqueIds.filter((_, i) => existing[i] !== undefined);
      if (existingIds.length > 0) {
        await db.pixivBookmarks.bulkDelete(existingIds);
      }
      await db.pixivBookmarkThumbs.bulkDelete(uniqueIds);
      return { removed: existingIds.length };
    },
  );
}

export async function clearArchive(db: PixStashDB): Promise<void> {
  await db.transaction(
    'rw',
    [db.pixivBookmarks, db.pixivBookmarkThumbs],
    async () => {
      await db.pixivBookmarks.clear();
      await db.pixivBookmarkThumbs.clear();
    },
  );
}

export async function addFromArchive(
  db: PixStashDB,
  folderId: string,
  illustIds: string[],
  now = Date.now(),
): Promise<
  | {
      ok: true;
      added: number;
      existing: number;
      addedKeys: string[];
      missingThumbKeys: string[];
      targetKeys: string[];
    }
  | { ok: false; error: 'unknownFolder' }
> {
  const uniqueIds = [...new Set(illustIds)].filter((id) => id.length > 0);

  return db.transaction(
    'rw',
    [
      db.items,
      db.folderItems,
      db.folders,
      db.thumbs,
      db.pixivBookmarks,
      db.pixivBookmarkThumbs,
    ],
    async () => {
      const folder = await db.folders.get(folderId);
      if (!folder) {
        return { ok: false, error: 'unknownFolder' };
      }

      if (uniqueIds.length === 0) {
        return {
          ok: true,
          added: 0,
          existing: 0,
          addedKeys: [],
          missingThumbKeys: [],
          targetKeys: [],
        };
      }

      const workKeys = uniqueIds.map((id) => itemKey.work(id));
      const existingItems = await db.items.bulkGet(workKeys);

      const ownKeys: string[] = [];
      const missingIds: string[] = [];
      for (let i = 0; i < uniqueIds.length; i += 1) {
        if (existingItems[i] !== undefined) {
          ownKeys.push(workKeys[i]!);
        } else {
          missingIds.push(uniqueIds[i]!);
        }
      }

      const addedItems: WorkItem[] = [];
      const addedKeys: string[] = [];
      const copiedThumbs: Thumb[] = [];
      const missingThumbKeys: string[] = [];

      if (missingIds.length > 0) {
        const [bookmarks, archiveThumbs] = await Promise.all([
          db.pixivBookmarks.bulkGet(missingIds),
          db.pixivBookmarkThumbs.bulkGet(missingIds),
        ]);

        for (let i = 0; i < missingIds.length; i += 1) {
          const id = missingIds[i]!;
          const bookmark = bookmarks[i];
          if (!bookmark) continue;

          const key = itemKey.work(id);
          addedItems.push({
            key,
            type: 'work',
            pixivId: id,
            addedAt: now,
            snapshot: { ...bookmark.snapshot, tags: [...bookmark.snapshot.tags] },
            ...(bookmark.deletedAt !== undefined
              ? { goneAt: bookmark.deletedAt }
              : {}),
          });
          addedKeys.push(key);

          const archiveThumb = archiveThumbs[i];
          if (archiveThumb) {
            copiedThumbs.push({
              itemKey: key,
              blob: archiveThumb.blob,
              mime: archiveThumb.mime,
              savedAt: now,
            });
          } else if (bookmark.deletedAt === undefined) {
            missingThumbKeys.push(key);
          }
        }

        if (addedItems.length > 0) {
          await db.items.bulkAdd(addedItems);
        }
        if (copiedThumbs.length > 0) {
          await db.thumbs.bulkPut(copiedThumbs);
        }
      }

      const targetKeys = [...ownKeys, ...addedKeys];
      if (targetKeys.length > 0) {
        const existingMemberships = await db.folderItems.bulkGet(
          targetKeys.map((k): [string, string] => [folderId, k]),
        );
        const toAdd: FolderItem[] = [];
        for (let i = 0; i < targetKeys.length; i += 1) {
          if (existingMemberships[i] === undefined) {
            toAdd.push({
              folderId,
              itemKey: targetKeys[i]!,
              addedAt: now,
            });
          }
        }
        if (toAdd.length > 0) {
          await db.folderItems.bulkAdd(toAdd);
        }

        await dropUnsortedIfFiled(db, targetKeys);
      }

      return {
        ok: true,
        added: addedKeys.length,
        existing: ownKeys.length,
        addedKeys,
        missingThumbKeys,
        targetKeys,
      };
    },
  );
}
