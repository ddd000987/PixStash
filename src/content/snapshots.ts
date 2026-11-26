import type { NewItem } from '../lib/messages';
import {
  fetchUserSnapshot,
  fetchWorkPages,
  fetchWorkSnapshot,
  partialUserSnapshot,
  partialWorkSnapshot,
  type WorkPageInfo,
} from '../lib/pixiv/api';
import { pageThumbUrl } from '../lib/pixiv/parse';
import {
  itemKey,
  type UserSnapshot,
  type WorkSnapshot,
} from '../lib/types';

const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry<T> {
  promise: Promise<T>;
  expiresAt: number;
}

const workCache = new Map<string, CacheEntry<WorkSnapshot>>();
const pagesCache = new Map<string, CacheEntry<WorkPageInfo[]>>();
const userCache = new Map<string, CacheEntry<UserSnapshot>>();

function getCachedPromise<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expiresAt > now) {
    return existing.promise;
  }

  const promise = loader().catch((err) => {
    // Do not cache failed fetches.
    if (cache.get(key)?.promise === promise) {
      cache.delete(key);
    }
    throw err;
  });

  cache.set(key, { promise, expiresAt: now + CACHE_TTL_MS });
  return promise;
}

export async function getWorkSnapshot(
  illustId: string,
): Promise<{ snapshot: WorkSnapshot; partial: boolean }> {
  try {
    const snapshot = await getCachedPromise(workCache, illustId, () =>
      fetchWorkSnapshot(illustId),
    );
    return { snapshot, partial: false };
  } catch {
    return { snapshot: partialWorkSnapshot(illustId), partial: true };
  }
}

export async function getImageSnapshot(
  illustId: string,
  page: number,
): Promise<{ snapshot: WorkSnapshot; partial: boolean }> {
  const { snapshot: work, partial } = await getWorkSnapshot(illustId);
  if (page <= 0 || partial) {
    return { snapshot: work, partial };
  }

  try {
    const pages = await getCachedPromise(pagesCache, illustId, () =>
      fetchWorkPages(illustId),
    );
    const pageInfo = pages[page];
    if (pageInfo) {
      return {
        snapshot: {
          ...work,
          width: pageInfo.width || work.width,
          height: pageInfo.height || work.height,
          thumbUrl:
            pageInfo.small ||
            (work.thumbUrl ? pageThumbUrl(work.thumbUrl, page) : ''),
        },
        partial: false,
      };
    }
  } catch {
    // Fall back to page-0 size and derived thumbUrl.
  }

  return {
    snapshot: {
      ...work,
      thumbUrl: work.thumbUrl ? pageThumbUrl(work.thumbUrl, page) : '',
    },
    partial: false,
  };
}

export async function getUserSnapshot(
  userId: string,
): Promise<{ snapshot: UserSnapshot; partial: boolean }> {
  try {
    const snapshot = await getCachedPromise(userCache, userId, () =>
      fetchUserSnapshot(userId),
    );
    return { snapshot, partial: false };
  } catch {
    return { snapshot: partialUserSnapshot(), partial: true };
  }
}

export function buildWorkItem(
  illustId: string,
  snapshot: WorkSnapshot,
  partial: boolean,
): NewItem {
  return {
    key: itemKey.work(illustId),
    type: 'work',
    pixivId: illustId,
    snapshot,
    ...(partial ? { needsRefresh: true } : {}),
  };
}

export function buildImageItem(
  illustId: string,
  page: number,
  pageless: boolean,
  snapshot: WorkSnapshot,
  partial: boolean,
): NewItem {
  return {
    key: itemKey.image(illustId, page),
    type: 'image',
    pixivId: illustId,
    page,
    isUgoira: partial ? pageless : snapshot.illustType === 2,
    snapshot,
    ...(partial ? { needsRefresh: true } : {}),
  };
}

export function buildUserItem(
  userId: string,
  snapshot: UserSnapshot,
  partial: boolean,
): NewItem {
  return {
    key: itemKey.user(userId),
    type: 'user',
    pixivId: userId,
    snapshot,
    ...(partial ? { needsRefresh: true } : {}),
  };
}
