import {
  itemKey,
  type Item,
  type PixivBookmark,
  type WorkItem,
} from '../types';
import type { Filters, Sort } from './query';

export type ArchiveStatusFilter = 'all' | 'deleted' | 'removed';
export type ArchiveVisibilityFilter = 'all' | 'public' | 'private';

export interface ArchiveFilters {
  status: ArchiveStatusFilter;
  visibility: ArchiveVisibilityFilter;
}

export const DEFAULT_ARCHIVE_FILTERS: ArchiveFilters = {
  status: 'all',
  visibility: 'all',
};

export function hasActiveArchiveFilters(filters: ArchiveFilters): boolean {
  return filters.status !== 'all' || filters.visibility !== 'all';
}

export function bookmarkToWorkItem(bookmark: PixivBookmark): WorkItem {
  return {
    key: itemKey.work(bookmark.illustId),
    type: 'work',
    pixivId: bookmark.illustId,
    snapshot: bookmark.snapshot,
    addedAt: bookmark.firstSeenAt,
  };
}

function normalizeSearch(str: string): string {
  return str.normalize('NFKC').toLowerCase();
}

function matchesText(item: Item, terms: readonly string[]): boolean {
  if (item.type === 'user') return false;

  const title = item.snapshot.title ? normalizeSearch(item.snapshot.title) : '';
  const userName = item.snapshot.userName
    ? normalizeSearch(item.snapshot.userName)
    : '';
  const note = item.note ? normalizeSearch(item.note) : '';
  const tags = item.snapshot.tags;

  for (let t = 0; t < terms.length; t++) {
    const term = terms[t]!;
    if (title.includes(term) || userName.includes(term) || note.includes(term)) {
      continue;
    }
    let foundInTag = false;
    for (let j = 0; j < tags.length; j++) {
      if (normalizeSearch(tags[j]!).includes(term)) {
        foundInTag = true;
        break;
      }
    }
    if (!foundInTag) return false;
  }
  return true;
}

const DIGITS_RE = /^\d+$/;

/** Compare numeric string IDs ascending; non-numeric/empty IDs sort before numeric IDs. */
export function compareNumericIdAsc(a: string, b: string): number {
  const aNum = DIGITS_RE.test(a);
  const bNum = DIGITS_RE.test(b);
  if (aNum && bNum) {
    const ba = BigInt(a);
    const bb = BigInt(b);
    if (ba < bb) return -1;
    if (ba > bb) return 1;
    return 0;
  }
  if (aNum !== bNum) {
    return aNum ? 1 : -1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function queryArchiveBookmarks(
  bookmarks: readonly PixivBookmark[],
  ownItemByKey: ReadonlyMap<string, Item>,
  filters: Filters,
  archiveFilters: ArchiveFilters,
  sort: Sort = 'addedDesc',
): Item[] {
  // Bitmask for kinds: user=1, work=2, image=4, ugoira=8
  let kindMask = 0;
  for (let i = 0; i < filters.kinds.length; i++) {
    const k = filters.kinds[i];
    if (k === 'user') kindMask |= 1;
    else if (k === 'work') kindMask |= 2;
    else if (k === 'image') kindMask |= 4;
    else if (k === 'ugoira') kindMask |= 8;
  }

  const reqTags = filters.tags;
  const reqTagCount = reqTags.length;
  const authorId = filters.authorId;
  const aiFilter = filters.ai;
  const r18Filter = filters.r18;

  const trimmedText = filters.text.trim();
  const terms =
    trimmedText.length > 0
      ? normalizeSearch(trimmedText).split(/\s+/).filter(Boolean)
      : [];
  const hasTerms = terms.length > 0;

  const matched: { bookmark: PixivBookmark; item: Item }[] = [];

  for (let i = 0; i < bookmarks.length; i++) {
    const bookmark = bookmarks[i]!;

    // Status filter
    if (archiveFilters.status === 'deleted') {
      if (bookmark.deletedAt === undefined) continue;
    } else if (archiveFilters.status === 'removed') {
      if (bookmark.removedAt === undefined) continue;
    }

    // Visibility filter
    if (archiveFilters.visibility === 'public') {
      if (bookmark.private) continue;
    } else if (archiveFilters.visibility === 'private') {
      if (!bookmark.private) continue;
    }

    const key = itemKey.work(bookmark.illustId);
    const item = ownItemByKey.get(key) ?? bookmarkToWorkItem(bookmark);
    if (item.type === 'user') continue;

    // Kind filter
    if (kindMask !== 0) {
      const bit = item.snapshot.illustType === 2 ? 8 : 2;
      if ((kindMask & bit) === 0) continue;
    }

    // Author filter
    if (authorId !== null && item.snapshot.userId !== authorId) {
      continue;
    }

    // AI filter
    if (aiFilter !== 'any') {
      const isAi = item.snapshot.aiType === 2;
      if (aiFilter === 'only' ? !isAi : isAi) continue;
    }

    // R-18 filter
    if (r18Filter !== 'any') {
      const isR18 = item.snapshot.xRestrict > 0;
      if (r18Filter === 'only' ? !isR18 : isR18) continue;
    }

    // Tag filter (all must match)
    if (reqTagCount > 0) {
      const itemTags = item.snapshot.tags;
      if (itemTags.length < reqTagCount) continue;
      let allMatch = true;
      for (let t = 0; t < reqTagCount; t++) {
        if (!itemTags.includes(reqTags[t]!)) {
          allMatch = false;
          break;
        }
      }
      if (!allMatch) continue;
    }

    // Text filter
    if (hasTerms && !matchesText(item, terms)) continue;

    matched.push({ bookmark, item });
  }

  if (sort === 'addedDesc' || sort === 'addedAsc') {
    const dir = sort === 'addedDesc' ? -1 : 1;
    matched.sort((a, b) => {
      const cmp = compareNumericIdAsc(
        a.bookmark.bookmarkId,
        b.bookmark.bookmarkId,
      );
      if (cmp !== 0) return cmp * dir;
      return (
        compareNumericIdAsc(a.bookmark.illustId, b.bookmark.illustId) * dir
      );
    });
  } else {
    const dir = sort === 'createdDesc' ? -1 : 1;
    const createdMap = new Map<string, number>();
    for (let i = 0; i < matched.length; i++) {
      const item = matched[i]!.item;
      if (item.type !== 'user' && item.snapshot.createDate) {
        const ms = Date.parse(item.snapshot.createDate);
        if (!Number.isNaN(ms)) {
          createdMap.set(item.key, ms);
        }
      }
    }
    matched.sort((a, b) => {
      const ca = createdMap.get(a.item.key);
      const cb = createdMap.get(b.item.key);
      if (ca === undefined && cb === undefined) {
        return (
          compareNumericIdAsc(a.bookmark.bookmarkId, b.bookmark.bookmarkId) * -1
        );
      }
      if (ca === undefined) return 1;
      if (cb === undefined) return -1;
      if (ca !== cb) return (ca - cb) * dir;
      return (
        compareNumericIdAsc(a.bookmark.bookmarkId, b.bookmark.bookmarkId) * -1
      );
    });
  }

  return matched.map((entry) => entry.item);
}
