// Three-way merge of library content for sync. See docs/SPEC.md 13.4.
//
// Pure functions only: no database, no network.

import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
} from '../types';
import type { Publication, SubscriptionRef } from './types';

/** The synced part of a library (thumbnails are never synced). */
export interface SyncContent {
  categories: Category[];
  folders: Folder[];
  items: Item[];
  folderItems: FolderItem[];
  publications: Publication[];
  subscriptions: SubscriptionRef[];
}

export const EMPTY_CONTENT: SyncContent = {
  categories: [],
  folders: [],
  items: [],
  folderItems: [],
  publications: [],
  subscriptions: [],
};

// ---- Stable comparison ----------------------------------------------------

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortValue(v);
    }
    return out;
  }
  return value;
}

/** JSON with object keys sorted and undefined fields dropped. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return stableStringify(a) === stableStringify(b);
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const membershipKey = (fi: FolderItem): string =>
  `${fi.folderId}\u0000${fi.itemKey}`;

/** Copy of the content with every table sorted by its key, so two equal
 *  libraries serialize to the same string. */
export function normalizeContent(content: SyncContent): SyncContent {
  return {
    categories: [...(content.categories ?? [])].sort((a, b) =>
      compareStr(a.id, b.id),
    ),
    folders: [...(content.folders ?? [])].sort((a, b) =>
      compareStr(a.id, b.id),
    ),
    items: [...(content.items ?? [])].sort((a, b) => compareStr(a.key, b.key)),
    folderItems: [...(content.folderItems ?? [])].sort((a, b) =>
      compareStr(membershipKey(a), membershipKey(b)),
    ),
    publications: [...(content.publications ?? [])].sort((a, b) =>
      compareStr(a.id, b.id),
    ),
    subscriptions: [...(content.subscriptions ?? [])].sort((a, b) =>
      compareStr(a.id, b.id),
    ),
  };
}

export function contentEquals(a: SyncContent, b: SyncContent): boolean {
  return (
    stableStringify(normalizeContent(a)) === stableStringify(normalizeContent(b))
  );
}

/** True when the content holds nothing but an empty Unsorted folder. */
export function isEmptyContent(content: SyncContent): boolean {
  return (
    content.items.length === 0 &&
    content.categories.length === 0 &&
    content.folders.every((f) => f.id === UNSORTED_FOLDER_ID) &&
    (content.publications?.length ?? 0) === 0 &&
    (content.subscriptions?.length ?? 0) === 0
  );
}

// ---- Record merge -----------------------------------------------------------

/** Field-by-field merge of one record changed on both sides. A field changed
 *  on both sides to different values takes the local value. */
function mergeFields<T extends object>(
  base: T | undefined,
  local: T,
  remote: T,
): T {
  const b = (base ?? {}) as Record<string, unknown>;
  const l = local as Record<string, unknown>;
  const r = remote as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const bv = b[key];
    const lv = l[key];
    const rv = r[key];
    let value: unknown;
    if (same(lv, rv)) value = lv;
    else if (same(lv, bv)) value = rv;
    else value = lv; // changed locally only, or on both sides (local wins)
    if (value !== undefined) out[key] = value;
  }
  return out as T;
}

/**
 * Merge one record. `undefined` means "not present" on that side.
 * - changed on one side only → that side
 * - changed on both sides → field merge, local wins per field
 * - deleted on one side, unchanged on the other → deleted
 * - deleted on one side, changed on the other → the changed record is kept
 */
export function mergeRecord<T extends object>(
  base: T | undefined,
  local: T | undefined,
  remote: T | undefined,
): T | undefined {
  if (local === undefined && remote === undefined) return undefined;

  if (base === undefined) {
    if (local !== undefined && remote !== undefined) {
      return mergeFields(undefined, local, remote);
    }
    return local ?? remote;
  }

  if (local === undefined) {
    return same(remote, base) ? undefined : remote;
  }
  if (remote === undefined) {
    return same(local, base) ? undefined : local;
  }
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  return mergeFields(base, local, remote);
}

function mergeTable<T extends object>(
  base: readonly T[],
  local: readonly T[],
  remote: readonly T[],
  keyOf: (record: T) => string,
): T[] {
  const index = (rows: readonly T[]) => new Map(rows.map((r) => [keyOf(r), r]));
  const b = index(base);
  const l = index(local);
  const r = index(remote);
  const keys = new Set([...b.keys(), ...l.keys(), ...r.keys()]);
  const out: T[] = [];
  for (const key of keys) {
    const merged = mergeRecord(b.get(key), l.get(key), r.get(key));
    if (merged !== undefined) out.push(merged);
  }
  return out;
}

/**
 * Three-way merge of library content. After merging tables one by one:
 * - folders pointing to a missing category move to "no category"
 *   (the same as deleting that category);
 * - memberships pointing to a missing folder or item are dropped.
 * The Unsorted rule is enforced later, when the result is written.
 */
export function mergeContent(
  base: SyncContent,
  local: SyncContent,
  remote: SyncContent,
): SyncContent {
  const categories = mergeTable(base.categories, local.categories, remote.categories, (c) => c.id);
  const categoryIds = new Set(categories.map((c) => c.id));

  const folders = mergeTable(base.folders, local.folders, remote.folders, (f) => f.id).map(
    (f) =>
      f.categoryId !== null && !categoryIds.has(f.categoryId)
        ? { ...f, categoryId: null }
        : f,
  );
  const folderIds = new Set(folders.map((f) => f.id));

  const items = mergeTable(base.items, local.items, remote.items, (i) => i.key);
  const itemKeys = new Set(items.map((i) => i.key));

  const folderItems = mergeTable(
    base.folderItems,
    local.folderItems,
    remote.folderItems,
    membershipKey,
  ).filter((fi) => folderIds.has(fi.folderId) && itemKeys.has(fi.itemKey));

  const publications = mergeTable(
    base.publications ?? [],
    local.publications ?? [],
    remote.publications ?? [],
    (p) => p.id,
  );

  const subscriptions = mergeTable(
    base.subscriptions ?? [],
    local.subscriptions ?? [],
    remote.subscriptions ?? [],
    (s) => s.id,
  );

  return normalizeContent({
    categories,
    folders,
    items,
    folderItems,
    publications,
    subscriptions,
  });
}

// ---- First merge: align ids by name ---------------------------------------

const normName = (name: string): string => name.trim().toLowerCase();

/**
 * For the first "merge both" sync, when there is no base: categories and
 * folders created separately on two devices have different ids. Give remote
 * categories the id of a local category with the same name, and remote
 * folders the id of a local folder with the same name in the same (aligned)
 * category, so the merge combines them instead of duplicating them.
 * Returns the remote content with ids rewritten.
 */
export function alignIds(local: SyncContent, remote: SyncContent): SyncContent {
  const categoryMap = new Map<string, string>();
  const usedLocalCategories = new Set<string>();
  const remoteCategoryIds = new Set(remote.categories.map((c) => c.id));
  for (const rc of remote.categories) {
    if (local.categories.some((lc) => lc.id === rc.id)) continue;
    const match = local.categories.find(
      (lc) =>
        !usedLocalCategories.has(lc.id) &&
        !remoteCategoryIds.has(lc.id) &&
        normName(lc.name) === normName(rc.name),
    );
    if (match) {
      categoryMap.set(rc.id, match.id);
      usedLocalCategories.add(match.id);
    }
  }
  const mapCategory = (id: string | null): string | null =>
    id === null ? null : (categoryMap.get(id) ?? id);

  const folderMap = new Map<string, string>();
  const usedLocalFolders = new Set<string>();
  const remoteFolderIds = new Set(remote.folders.map((f) => f.id));
  for (const rf of remote.folders) {
    if (rf.id === UNSORTED_FOLDER_ID) continue;
    if (local.folders.some((lf) => lf.id === rf.id)) continue;
    const categoryId = mapCategory(rf.categoryId);
    const match = local.folders.find(
      (lf) =>
        lf.id !== UNSORTED_FOLDER_ID &&
        !usedLocalFolders.has(lf.id) &&
        !remoteFolderIds.has(lf.id) &&
        lf.categoryId === categoryId &&
        normName(lf.name) === normName(rf.name),
    );
    if (match) {
      folderMap.set(rf.id, match.id);
      usedLocalFolders.add(match.id);
    }
  }
  const mapFolder = (id: string): string => folderMap.get(id) ?? id;

  return {
    categories: remote.categories.map((c) => ({ ...c, id: categoryMap.get(c.id) ?? c.id })),
    folders: remote.folders.map((f) => ({
      ...f,
      id: mapFolder(f.id),
      categoryId: mapCategory(f.categoryId),
    })),
    items: remote.items,
    folderItems: remote.folderItems.map((fi) => ({ ...fi, folderId: mapFolder(fi.folderId) })),
    publications: (remote.publications ?? []).map((p) => ({
      ...p,
      sourceId:
        p.kind === 'category'
          ? (categoryMap.get(p.sourceId) ?? p.sourceId)
          : mapFolder(p.sourceId),
    })),
    subscriptions: remote.subscriptions ?? [],
  };
}
