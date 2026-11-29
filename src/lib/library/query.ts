import type { FolderItem, Item } from '../types';

export type ItemKind = 'user' | 'work' | 'image' | 'ugoira';

export function itemKind(item: Item): ItemKind {
  if (item.type === 'user') return 'user';
  if (item.type === 'work') {
    return item.snapshot.illustType === 2 ? 'ugoira' : 'work';
  }
  return item.isUgoira ? 'ugoira' : 'image';
}

export type View =
  | { kind: 'all' }
  | { kind: 'users' }
  | { kind: 'works' }
  | { kind: 'images' }
  | { kind: 'folder'; id: string }
  | { kind: 'subscription'; id: string; folderId: string }
  | { kind: 'pixivBookmarks' }
  | { kind: 'author'; userId: string };

export type TriFilter = 'any' | 'only' | 'exclude';
export type DeletedFilter = 'any' | 'only' | 'hide';
/** 0 = not rated, 1–5 = star rating. */
export type RatingFilter = 0 | 1 | 2 | 3 | 4 | 5;

export interface Filters {
  /** Empty means all kinds. */
  kinds: ItemKind[];
  /** Empty means all ratings. 0 = not rated. */
  ratings: RatingFilter[];
  /** All selected tags must match. */
  tags: string[];
  authorId: string | null;
  ai: TriFilter;
  r18: TriFilter;
  deleted: DeletedFilter;
  text: string;
}

export const DEFAULT_FILTERS: Filters = {
  kinds: [],
  ratings: [],
  tags: [],
  authorId: null,
  ai: 'any',
  r18: 'any',
  deleted: 'any',
  text: '',
};

export type Sort = 'addedDesc' | 'addedAsc' | 'createdDesc' | 'createdAsc';

export interface MembershipIndex {
  byFolder: Map<string, Map<string, number>>;
  byItem: Map<string, string[]>;
}

export function buildMembershipIndex(
  folderItems: readonly FolderItem[],
): MembershipIndex {
  const byFolder = new Map<string, Map<string, number>>();
  const byItem = new Map<string, string[]>();

  for (let i = 0; i < folderItems.length; i++) {
    const fi = folderItems[i]!;
    let folderMap = byFolder.get(fi.folderId);
    if (!folderMap) {
      folderMap = new Map<string, number>();
      byFolder.set(fi.folderId, folderMap);
    }
    folderMap.set(fi.itemKey, fi.addedAt);

    let itemFolders = byItem.get(fi.itemKey);
    if (!itemFolders) {
      itemFolders = [];
      byItem.set(fi.itemKey, itemFolders);
    }
    itemFolders.push(fi.folderId);
  }

  return { byFolder, byItem };
}

function normalizeSearch(str: string): string {
  return str.normalize('NFKC').toLowerCase();
}

function matchesText(item: Item, terms: readonly string[]): boolean {
  if (item.type === 'user') {
    const name = item.snapshot.name ? normalizeSearch(item.snapshot.name) : '';
    const comment = item.snapshot.comment
      ? normalizeSearch(item.snapshot.comment)
      : '';
    const note = item.note ? normalizeSearch(item.note) : '';
    for (let t = 0; t < terms.length; t++) {
      const term = terms[t]!;
      if (
        !name.includes(term) &&
        !comment.includes(term) &&
        !note.includes(term)
      ) {
        return false;
      }
    }
    return true;
  }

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

export function queryItems(
  items: readonly Item[],
  index: MembershipIndex,
  view: View,
  filters: Filters,
  sort: Sort,
): Item[] {
  const folderMap =
    view.kind === 'folder'
      ? index.byFolder.get(view.id)
      : view.kind === 'subscription'
        ? index.byFolder.get(view.folderId)
        : undefined;
  if ((view.kind === 'folder' || view.kind === 'subscription') && !folderMap) {
    return [];
  }

  // Bitmask for kinds: user=1, work=2, image=4, ugoira=8
  let kindMask = 0;
  for (let i = 0; i < filters.kinds.length; i++) {
    const k = filters.kinds[i];
    if (k === 'user') kindMask |= 1;
    else if (k === 'work') kindMask |= 2;
    else if (k === 'image') kindMask |= 4;
    else if (k === 'ugoira') kindMask |= 8;
  }

  // Bitmask for ratings: bit r for rating r (0 = not rated, 1..5 = stars)
  let ratingMask = 0;
  const reqRatings = filters.ratings;
  if (reqRatings) {
    for (let i = 0; i < reqRatings.length; i++) {
      ratingMask |= 1 << reqRatings[i]!;
    }
  }

  const reqTags = filters.tags;
  const reqTagCount = reqTags.length;
  const authorId = filters.authorId;
  const aiFilter = filters.ai;
  const r18Filter = filters.r18;
  const deletedFilter = filters.deleted;

  const trimmedText = filters.text.trim();
  const terms =
    trimmedText.length > 0
      ? normalizeSearch(trimmedText).split(/\s+/).filter(Boolean)
      : [];
  const hasTerms = terms.length > 0;

  const matched: Item[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;

    // View filter
    if (view.kind === 'users') {
      if (item.type !== 'user') continue;
    } else if (view.kind === 'works') {
      if (item.type !== 'work') continue;
    } else if (view.kind === 'images') {
      if (item.type !== 'image') continue;
    } else if (folderMap) {
      if (!folderMap.has(item.key)) continue;
    }

    // Kind filter
    if (kindMask !== 0) {
      let bit: number;
      if (item.type === 'user') bit = 1;
      else if (item.type === 'work') {
        bit = item.snapshot.illustType === 2 ? 8 : 2;
      } else {
        bit = item.isUgoira ? 8 : 4;
      }
      if ((kindMask & bit) === 0) continue;
    }

    // Author filter
    if (authorId !== null) {
      const itemAuthor =
        item.type === 'user' ? item.pixivId : item.snapshot.userId;
      if (itemAuthor !== authorId) continue;
    }

    // AI filter
    if (aiFilter !== 'any') {
      if (item.type === 'user') {
        if (aiFilter === 'only') continue;
      } else {
        const isAi = item.snapshot.aiType === 2;
        if (aiFilter === 'only' ? !isAi : isAi) continue;
      }
    }

    // R-18 filter
    if (r18Filter !== 'any') {
      if (item.type === 'user') {
        if (r18Filter === 'only') continue;
      } else {
        const isR18 = item.snapshot.xRestrict > 0;
        if (r18Filter === 'only' ? !isR18 : isR18) continue;
      }
    }

    // Deleted filter
    if (deletedFilter !== 'any') {
      if (item.type === 'user') {
        if (deletedFilter === 'only') continue;
      } else {
        const isGone = item.goneAt !== undefined;
        if (deletedFilter === 'only' ? !isGone : isGone) continue;
      }
    }

    // Rating filter
    if (ratingMask !== 0) {
      const r = item.rating ?? 0;
      if ((ratingMask & (1 << r)) === 0) continue;
    }

    // Tag filter (all must match)
    if (reqTagCount > 0) {
      if (item.type === 'user') continue;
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

    matched.push(item);
  }

  if (sort === 'addedDesc' || sort === 'addedAsc') {
    const dir = sort === 'addedDesc' ? -1 : 1;
    if (folderMap) {
      matched.sort((a, b) => {
        const ta = folderMap.get(a.key) ?? a.addedAt;
        const tb = folderMap.get(b.key) ?? b.addedAt;
        if (ta !== tb) return (ta - tb) * dir;
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
      });
    } else {
      matched.sort((a, b) => {
        if (a.addedAt !== b.addedAt) return (a.addedAt - b.addedAt) * dir;
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
      });
    }
  } else {
    const dir = sort === 'createdDesc' ? -1 : 1;
    const createdMap = new Map<string, number>();
    for (let i = 0; i < matched.length; i++) {
      const item = matched[i]!;
      if (item.type !== 'user' && item.snapshot.createDate) {
        const ms = Date.parse(item.snapshot.createDate);
        if (!Number.isNaN(ms)) {
          createdMap.set(item.key, ms);
        }
      }
    }
    matched.sort((a, b) => {
      const ca = createdMap.get(a.key);
      const cb = createdMap.get(b.key);
      if (ca === undefined && cb === undefined) {
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
      }
      if (ca === undefined) return 1;
      if (cb === undefined) return -1;
      if (ca !== cb) return (ca - cb) * dir;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
  }

  return matched;
}

export interface TagCount {
  tag: string;
  count: number;
}

export function collectTags(items: readonly Item[]): TagCount[] {
  const counts = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.type === 'user') continue;
    const tags = item.snapshot.tags;
    for (let j = 0; j < tags.length; j++) {
      const tag = tags[j]!;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const result: TagCount[] = [];
  for (const [tag, count] of counts) {
    result.push({ tag, count });
  }
  result.sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    return a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0;
  });
  return result;
}

export interface AuthorCount {
  userId: string;
  name: string;
  count: number;
}

export function collectAuthors(items: readonly Item[]): AuthorCount[] {
  const map = new Map<
    string,
    { name: string; nameTs: number; count: number }
  >();

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const userId = item.type === 'user' ? item.pixivId : item.snapshot.userId;
    if (!userId) continue;
    const name = item.type === 'user' ? item.snapshot.name : item.snapshot.userName;
    const ts = item.snapshot.fetchedAt || item.addedAt;

    const existing = map.get(userId);
    if (!existing) {
      map.set(userId, {
        name: name || '',
        nameTs: name ? ts : -1,
        count: 1,
      });
    } else {
      existing.count += 1;
      if (name && ts >= existing.nameTs) {
        existing.name = name;
        existing.nameTs = ts;
      }
    }
  }

  const result: AuthorCount[] = [];
  for (const [userId, info] of map) {
    result.push({ userId, name: info.name, count: info.count });
  }
  result.sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });
  return result;
}

export function hasActiveFilters(filters: Filters): boolean {
  return (
    filters.kinds.length > 0 ||
    (filters.ratings?.length ?? 0) > 0 ||
    filters.tags.length > 0 ||
    filters.authorId !== null ||
    filters.ai !== 'any' ||
    filters.r18 !== 'any' ||
    filters.deleted !== 'any' ||
    filters.text.trim().length > 0
  );
}
