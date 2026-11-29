import type { PixStashDB } from '../db';
import { compareNumericIdAsc } from '../library/archiveQuery';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
  type PixivBookmark,
} from '../types';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportFile,
  type ExportPixivBookmarks,
  type ExportRequest,
  type ExportScope,
  type ThumbEntry,
} from './types';

export interface BuildExportOptions {
  /** Include the Pixiv bookmark archive. Only honoured for scope `all`. */
  includePixivBookmarks?: boolean;
  /** Signed-in Pixiv user id at export time, or null when unknown. */
  pixivOwnerUserId?: string | null;
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortCategories(categories: Category[]): Category[] {
  return [...categories].sort(
    (a, b) => a.order - b.order || compareStr(a.id, b.id),
  );
}

function sortFolders(folders: Folder[]): Folder[] {
  return [...folders].sort((a, b) => {
    if (a.categoryId !== b.categoryId) {
      if (a.categoryId === null) return -1;
      if (b.categoryId === null) return 1;
      return compareStr(a.categoryId, b.categoryId);
    }
    return a.order - b.order || compareStr(a.id, b.id);
  });
}

function sortItems(items: Item[]): Item[] {
  return [...items].sort(
    (a, b) => a.addedAt - b.addedAt || compareStr(a.key, b.key),
  );
}

function sortFolderItems(folderItems: FolderItem[]): FolderItem[] {
  return [...folderItems].sort(
    (a, b) =>
      compareStr(a.folderId, b.folderId) ||
      a.addedAt - b.addedAt ||
      compareStr(a.itemKey, b.itemKey),
  );
}

function sortPixivBookmarks(bookmarks: PixivBookmark[]): PixivBookmark[] {
  return [...bookmarks].sort(
    (a, b) =>
      compareNumericIdAsc(b.bookmarkId, a.bookmarkId) ||
      compareStr(a.illustId, b.illustId),
  );
}

/** Read the database and build an export file for the given scope. */
export async function buildExport(
  database: PixStashDB,
  request: ExportRequest,
  now: Date = new Date(),
  options?: BuildExportOptions,
): Promise<ExportFile> {
  let scope: ExportScope;
  let categories: Category[] = [];
  let folders: Folder[] = [];
  let items: Item[] = [];
  let folderItems: FolderItem[] = [];
  let pixivBookmarks: ExportPixivBookmarks | undefined;

  if (request.type === 'all') {
    scope = { type: 'all' };
    const includeArchive = options?.includePixivBookmarks === true;
    const [
      allCategories,
      allFolders,
      allItems,
      allFolderItems,
      allPixivBookmarks,
    ] = await Promise.all([
      database.categories.toArray(),
      database.folders.toArray(),
      database.items.toArray(),
      database.folderItems.toArray(),
      includeArchive ? database.pixivBookmarks.toArray() : Promise.resolve(null),
    ]);
    categories = sortCategories(allCategories);
    folders = sortFolders(allFolders);
    items = sortItems(allItems);
    folderItems = sortFolderItems(allFolderItems);
    if (allPixivBookmarks !== null) {
      pixivBookmarks = {
        ownerUserId: options?.pixivOwnerUserId ?? null,
        records: sortPixivBookmarks(allPixivBookmarks),
      };
    }
  } else if (request.type === 'category') {
    const category = await database.categories.get(request.categoryId);
    if (!category) {
      throw new Error('unknownCategory');
    }
    scope = { type: 'category' };
    categories = [category];

    const catFolders = await database.folders
      .where('categoryId')
      .equals(request.categoryId)
      .toArray();
    folders = sortFolders(catFolders);

    const folderIds = folders.map((f) => f.id);
    if (folderIds.length > 0) {
      const rawFolderItems = await database.folderItems
        .where('folderId')
        .anyOf(folderIds)
        .toArray();
      const itemKeys = [...new Set(rawFolderItems.map((fi) => fi.itemKey))];
      const foundItems =
        itemKeys.length > 0
          ? (await database.items.bulkGet(itemKeys)).filter(
              (i): i is Item => i !== undefined,
            )
          : [];
      items = sortItems(foundItems);
      const validItemKeySet = new Set(items.map((i) => i.key));
      folderItems = sortFolderItems(
        rawFolderItems.filter((fi) => validItemKeySet.has(fi.itemKey)),
      );
    }
  } else {
    if (request.folderId === UNSORTED_FOLDER_ID) {
      throw new Error('unknownFolder');
    }
    const folder = await database.folders.get(request.folderId);
    if (!folder) {
      throw new Error('unknownFolder');
    }
    scope = { type: 'folder' };
    folders = [{ ...folder, categoryId: null }];

    const rawFolderItems = await database.folderItems
      .where('folderId')
      .equals(request.folderId)
      .toArray();
    const itemKeys = [...new Set(rawFolderItems.map((fi) => fi.itemKey))];
    const foundItems =
      itemKeys.length > 0
        ? (await database.items.bulkGet(itemKeys)).filter(
            (i): i is Item => i !== undefined,
          )
        : [];
    items = sortItems(foundItems);
    const validItemKeySet = new Set(items.map((i) => i.key));
    folderItems = sortFolderItems(
      rawFolderItems.filter((fi) => validItemKeySet.has(fi.itemKey)),
    );
  }

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    scope,
    categories,
    folders,
    items,
    folderItems,
    ...(pixivBookmarks !== undefined ? { pixivBookmarks } : {}),
  };
}

/** Cached thumbnails for the file's items, by item key. */
export async function collectThumbs(
  database: PixStashDB,
  file: ExportFile,
): Promise<Map<string, ThumbEntry>> {
  const keys = file.items.map((item) => item.key);
  const result = new Map<string, ThumbEntry>();
  if (keys.length === 0) return result;

  const rows = await database.thumbs.bulkGet(keys);
  for (const thumb of rows) {
    if (thumb) {
      result.set(thumb.itemKey, { blob: thumb.blob, mime: thumb.mime });
    }
  }
  return result;
}

/** Archived Pixiv bookmark thumbnails for the file's archive records, by illustId. */
export async function collectArchiveThumbs(
  database: PixStashDB,
  file: ExportFile,
): Promise<Map<string, ThumbEntry>> {
  const result = new Map<string, ThumbEntry>();
  const records = file.pixivBookmarks?.records;
  if (!records || records.length === 0) return result;

  const ids = records.map((rec) => rec.illustId);
  const rows = await database.pixivBookmarkThumbs.bulkGet(ids);
  for (const thumb of rows) {
    if (thumb) {
      result.set(thumb.illustId, { blob: thumb.blob, mime: thumb.mime });
    }
  }
  return result;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** `pixstash-YYYYMMDD-HHmm.{ext}` in local time. */
export function exportFileName(
  now: Date,
  ext: 'json' | 'zip' | 'pixstash',
): string {
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = pad2(now.getMonth() + 1);
  const day = pad2(now.getDate());
  const hour = pad2(now.getHours());
  const minute = pad2(now.getMinutes());
  return `pixstash-${year}${month}${day}-${hour}${minute}.${ext}`;
}
