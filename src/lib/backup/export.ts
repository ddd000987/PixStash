import type { PixStashDB } from '../db';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Follow,
  type Item,
} from '../types';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportFile,
  type ExportRequest,
  type ExportScope,
  type ThumbEntry,
} from './types';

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

function sortFollows(follows: Follow[]): Follow[] {
  return [...follows].sort(
    (a, b) => a.followedAt - b.followedAt || compareStr(a.userId, b.userId),
  );
}

/** Read the database and build an export file for the given scope. */
export async function buildExport(
  database: PixStashDB,
  request: ExportRequest,
  now: Date = new Date(),
): Promise<ExportFile> {
  let scope: ExportScope;
  let categories: Category[] = [];
  let folders: Folder[] = [];
  let items: Item[] = [];
  let folderItems: FolderItem[] = [];
  let follows: Follow[] = [];

  if (request.type === 'all') {
    scope = { type: 'all' };
    const [allCategories, allFolders, allItems, allFolderItems, allFollows] =
      await Promise.all([
        database.categories.toArray(),
        database.folders.toArray(),
        database.items.toArray(),
        database.folderItems.toArray(),
        database.follows.toArray(),
      ]);
    categories = sortCategories(allCategories);
    folders = sortFolders(allFolders);
    items = sortItems(allItems);
    folderItems = sortFolderItems(allFolderItems);
    follows = sortFollows(allFollows);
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
    follows,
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

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** `pixstash-YYYYMMDD-HHmm.{ext}` in local time. */
export function exportFileName(now: Date, ext: 'json' | 'zip'): string {
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = pad2(now.getMonth() + 1);
  const day = pad2(now.getDate());
  const hour = pad2(now.getHours());
  const minute = pad2(now.getMinutes());
  return `pixstash-${year}${month}${day}-${hour}${minute}.${ext}`;
}
