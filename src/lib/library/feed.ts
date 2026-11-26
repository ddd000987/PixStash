import type { FeedWork, NewItem } from '../messages';
import { compareWorkIds } from '../pixiv/feed';
import type { Follow } from '../types';

export const FEED_DRAG_MIME = 'application/x-pixstash-feed';

/**
 * Parses a Pixiv user id from either a numeric id string or a profile URL
 * containing `/users/{id}` (e.g. `https://www.pixiv.net/users/12345`,
 * `pixiv.net/en/users/12345/artworks`). Returns null if invalid.
 */
export function parseUserIdInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^[1-9]\d*$/.test(trimmed)) {
    return trimmed;
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(candidate)) {
    if (
      /^(?:[\w-]+\.)*pixiv\.net\//i.test(candidate) ||
      candidate.startsWith('/users/')
    ) {
      candidate = candidate.startsWith('/')
        ? `https://www.pixiv.net${candidate}`
        : `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const match = /\/users\/([1-9]\d*)(?:\/|$)/.exec(url.pathname);
    return match ? match[1]! : null;
  } catch {
    return null;
  }
}

/**
 * Sorts followed users by new work count descending, then display name
 * ascending (falling back to userId), then userId ascending.
 */
export function sortFollowsForFeed(
  follows: readonly Follow[],
  newCountOf: (userId: string) => number,
): Follow[] {
  return [...follows].sort((a, b) => {
    const ca = newCountOf(a.userId);
    const cb = newCountOf(b.userId);
    if (ca !== cb) return cb - ca;
    const na = (a.snapshot.name || a.userId).toLowerCase();
    const nb = (b.snapshot.name || b.userId).toLowerCase();
    if (na !== nb) return na < nb ? -1 : 1;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });
}

/**
 * Collects new works across all followed users whose `newWorkIds` are
 * non-empty, deduplicated by `illustId`, sorted newest first.
 */
export function mergeAllNewWorks(
  entries: Iterable<{
    newWorkIds: readonly string[];
    works: readonly FeedWork[];
  }>,
): FeedWork[] {
  const byId = new Map<string, FeedWork>();
  for (const entry of entries) {
    if (entry.newWorkIds.length === 0) continue;
    const newSet = new Set(entry.newWorkIds);
    for (const work of entry.works) {
      if (newSet.has(work.illustId) && !byId.has(work.illustId)) {
        byId.set(work.illustId, work);
      }
    }
  }
  const result = [...byId.values()];
  result.sort((a, b) => compareWorkIds(b.illustId, a.illustId));
  return result;
}

/**
 * Parses drag-and-drop JSON payload from `application/x-pixstash-feed`.
 */
export function parseFeedDragData(raw: string): NewItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: NewItem[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof entry.key === 'string' &&
        typeof entry.pixivId === 'string' &&
        (entry.type === 'work' ||
          entry.type === 'image' ||
          entry.type === 'user') &&
        entry.snapshot &&
        typeof entry.snapshot === 'object'
      ) {
        items.push(entry as NewItem);
      }
    }
    return items;
  } catch {
    return [];
  }
}
