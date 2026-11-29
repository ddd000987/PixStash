import type { PixStashDB } from './db';
import type {
  FetchSnapshotInTabMessage,
  FetchSnapshotInTabResult,
  RefreshItemResult,
  RefreshItemsResult,
} from './messages';
import {
  applyPageInfo,
  fetchUserSnapshot,
  fetchWorkPages,
  fetchWorkSnapshot,
  isPixivNotFoundError,
  type WorkPageInfo,
} from './pixiv/api';
import type { RequestQueue } from './requestQueue';
import type { Item, UserSnapshot, WorkSnapshot } from './types';

const MAX_REFRESH_ITEMS = 200;

export interface FetchFreshSnapshotDeps {
  fetchFn: typeof fetch;
  queue: RequestQueue;
}

export interface RefreshDeps extends FetchFreshSnapshotDeps {
  fetchInTab?: (
    msg: FetchSnapshotInTabMessage,
  ) => Promise<FetchSnapshotInTabResult>;
  onRefreshed?: (item: Item) => void;
  onGone?: (item: Item) => void;
  now?: () => number;
}

export async function fetchFreshSnapshot(
  item: Item,
  deps: FetchFreshSnapshotDeps,
): Promise<WorkSnapshot | UserSnapshot> {
  if (item.type === 'user') {
    return deps.queue.run(() => fetchUserSnapshot(item.pixivId, deps.fetchFn));
  }

  const work = await deps.queue.run(() =>
    fetchWorkSnapshot(item.pixivId, deps.fetchFn),
  );

  if (item.type === 'work' || item.page <= 0) {
    return work;
  }

  let pageInfo: WorkPageInfo | undefined;
  try {
    const pages = await deps.queue.run(() =>
      fetchWorkPages(item.pixivId, deps.fetchFn),
    );
    pageInfo = pages[item.page];
  } catch {
    // Fall back to page-0 size and derived thumbUrl.
  }

  return applyPageInfo(work, item.page, pageInfo);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function markItemGone(
  database: PixStashDB,
  key: string,
  now: number,
): Promise<RefreshItemResult> {
  return database.transaction('rw', database.items, async () => {
    const current = await database.items.get(key);
    if (!current) {
      return { ok: false, error: 'notFound' };
    }
    if (current.type === 'user') {
      return { ok: false, error: 'fetchFailed', message: 'HTTP 404' };
    }
    const updated: Item = {
      ...current,
      goneAt: current.goneAt ?? now,
    };
    await database.items.put(updated);
    return { ok: false, error: 'gone', item: updated };
  });
}

export async function refreshItem(
  database: PixStashDB,
  key: string,
  deps: RefreshDeps,
): Promise<RefreshItemResult> {
  const existing = await database.items.get(key);
  if (!existing) {
    return { ok: false, error: 'notFound' };
  }

  const nowFn = deps.now ?? Date.now;
  let snapshot: WorkSnapshot | UserSnapshot;
  try {
    snapshot = await fetchFreshSnapshot(existing, deps);
  } catch (primaryErr) {
    if (existing.type !== 'user' && isPixivNotFoundError(primaryErr)) {
      return markItemGone(database, key, nowFn());
    }

    if (!deps.fetchInTab) {
      return {
        ok: false,
        error: 'fetchFailed',
        message: errorMessage(primaryErr),
      };
    }

    const msg: FetchSnapshotInTabMessage = {
      type: 'fetchSnapshotInTab',
      kind: existing.type,
      id: existing.pixivId,
      ...(existing.type === 'image' ? { page: existing.page } : {}),
    };

    try {
      const tabResult = await deps.fetchInTab(msg);
      if (!tabResult.ok) {
        if (existing.type !== 'user' && tabResult.error === 'notFound') {
          return markItemGone(database, key, nowFn());
        }
        return {
          ok: false,
          error: 'fetchFailed',
          message: tabResult.message || tabResult.error,
        };
      }
      if (tabResult.item.type !== existing.type) {
        return {
          ok: false,
          error: 'fetchFailed',
          message: 'Mismatched snapshot type from tab',
        };
      }
      snapshot = tabResult.item.snapshot;
    } catch (tabErr) {
      return {
        ok: false,
        error: 'fetchFailed',
        message: errorMessage(tabErr),
      };
    }
  }

  return database.transaction('rw', database.items, async () => {
    const current = await database.items.get(key);
    if (!current) {
      return { ok: false, error: 'notFound' };
    }

    const noteProp = {
      ...(current.note !== undefined ? { note: current.note } : {}),
      ...(current.rating !== undefined ? { rating: current.rating } : {}),
    };
    let updated: Item;

    if (current.type === 'user') {
      updated = {
        key: current.key,
        type: 'user',
        pixivId: current.pixivId,
        addedAt: current.addedAt,
        ...noteProp,
        snapshot: snapshot as UserSnapshot,
      };
    } else if (current.type === 'image') {
      const workSnap = snapshot as WorkSnapshot;
      updated = {
        key: current.key,
        type: 'image',
        pixivId: current.pixivId,
        page: current.page,
        isUgoira: workSnap.illustType === 2,
        addedAt: current.addedAt,
        ...noteProp,
        snapshot: workSnap,
      };
    } else {
      updated = {
        key: current.key,
        type: 'work',
        pixivId: current.pixivId,
        addedAt: current.addedAt,
        ...noteProp,
        snapshot: snapshot as WorkSnapshot,
      };
    }

    await database.items.put(updated);
    return { ok: true, item: updated };
  });
}

export async function refreshItems(
  database: PixStashDB,
  keys: string[],
  deps: RefreshDeps,
): Promise<RefreshItemsResult> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length > MAX_REFRESH_ITEMS) {
    return { ok: false, error: 'tooMany' };
  }

  let refreshed = 0;
  let gone = 0;
  let failed = 0;

  for (const key of uniqueKeys) {
    const result = await refreshItem(database, key, deps);
    if (result.ok) {
      refreshed += 1;
      deps.onRefreshed?.(result.item);
    } else if (result.error === 'gone' && 'item' in result) {
      gone += 1;
      deps.onGone?.(result.item);
    } else {
      failed += 1;
    }
  }

  return { ok: true, refreshed, gone, failed };
}
