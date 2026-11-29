import type { PixStashDB } from '../db';
import {
  dropUnsortedIfFiled,
  fileOrphansIntoUnsorted,
  withNameSuffix,
} from '../repo';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
  type PixivBookmark,
  type PixivBookmarkThumb,
  type Thumb,
} from '../types';
import type {
  BackupData,
  ImportOptions,
  LibraryCounts,
  PartImportResult,
  PartKind,
  PartPreview,
  ReplaceArchiveSummary,
  ReplaceSummary,
} from './types';

const MAX_NAME_LENGTH = 100;

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function makeUniqueName(baseName: string, usedNames: Set<string>): string {
  const trimmed = baseName.trim();
  if (!usedNames.has(trimmed.toLowerCase())) {
    usedNames.add(trimmed.toLowerCase());
    return trimmed;
  }
  let suffix = 2;
  while (usedNames.has(withNameSuffix(trimmed, suffix).toLowerCase())) {
    suffix += 1;
  }
  const candidate = withNameSuffix(trimmed, suffix);
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

async function readLibraryCounts(database: PixStashDB): Promise<LibraryCounts> {
  const [items, categories, folders, thumbs] = await Promise.all([
    database.items.count(),
    database.categories.count(),
    database.folders.filter((f) => f.id !== UNSORTED_FOLDER_ID).count(),
    database.thumbs.count(),
  ]);
  return { items, categories, folders, thumbs };
}

/** Counts of the current library (for the replace warning). */
export async function countLibrary(
  database: PixStashDB,
): Promise<LibraryCounts> {
  return database.transaction(
    'r',
    [
      database.items,
      database.categories,
      database.folders,
      database.thumbs,
    ],
    () => readLibraryCounts(database),
  );
}

/** Counts of a backup file (same shape as countLibrary). */
export function countFile(data: BackupData): LibraryCounts {
  return {
    items: data.file.items.length,
    categories: data.file.categories.length,
    folders: data.file.folders.filter((f) => f.id !== UNSORTED_FOLDER_ID)
      .length,
    thumbs: data.thumbs.size,
  };
}

function clonePixivBookmark(record: PixivBookmark): PixivBookmark {
  return {
    ...record,
    snapshot: {
      ...record.snapshot,
      tags: [...record.snapshot.tags],
    },
  };
}

/** Wipe the library and load a scope 'all' file, in one transaction. */
export async function replaceLibrary(
  database: PixStashDB,
  data: BackupData,
  options: ImportOptions,
): Promise<ReplaceSummary> {
  if (data.file.scope.type !== 'all') {
    throw new Error('wrongScope');
  }

  const now = (options.now ?? Date.now)();
  const categories = data.file.categories.map((c) => ({ ...c }));
  const folders = data.file.folders.map((f) => ({ ...f }));
  if (!folders.some((f) => f.id === UNSORTED_FOLDER_ID)) {
    folders.push({
      id: UNSORTED_FOLDER_ID,
      name: '',
      categoryId: null,
      order: 0,
      createdAt: now,
    });
  }
  const items = data.file.items.map((i) => ({ ...i }));
  const folderItems = data.file.folderItems.map((fi) => ({ ...fi }));
  const thumbs: Thumb[] = [];
  if (options.writeThumbs) {
    for (const [itemKey, entry] of data.thumbs) {
      thumbs.push({
        itemKey,
        blob: entry.blob,
        mime: entry.mime,
        savedAt: now,
      });
    }
  }
  const incomingArchive = data.file.pixivBookmarks;

  return database.transaction(
    'rw',
    [
      database.items,
      database.categories,
      database.folders,
      database.folderItems,
      database.thumbs,
      database.pixivBookmarks,
      database.pixivBookmarkThumbs,
    ],
    async () => {
      await Promise.all([
        database.items.clear(),
        database.categories.clear(),
        database.folders.clear(),
        database.folderItems.clear(),
        database.thumbs.clear(),
      ]);

      if (categories.length > 0) {
        await database.categories.bulkAdd(categories);
      }
      if (folders.length > 0) {
        await database.folders.bulkAdd(folders);
      }
      if (items.length > 0) {
        await database.items.bulkAdd(items);
      }
      if (folderItems.length > 0) {
        await database.folderItems.bulkAdd(folderItems);
      }
      if (thumbs.length > 0) {
        await database.thumbs.bulkAdd(thumbs);
      }

      await dropUnsortedIfFiled(
        database,
        items.map((i) => i.key),
      );
      await fileOrphansIntoUnsorted(
        database,
        items.map((i) => i.key),
      );

      let archive: ReplaceArchiveSummary | undefined;
      if (incomingArchive !== undefined) {
        const records = incomingArchive.records;
        let added = 0;
        let updated = 0;
        let kept = 0;
        let thumbsWritten = 0;

        if (records.length > 0) {
          const ids = records.map((r) => r.illustId);
          const [existingRecords, existingThumbs] = await Promise.all([
            database.pixivBookmarks.bulkGet(ids),
            database.pixivBookmarkThumbs.bulkGet(ids),
          ]);

          const recordsToPut: PixivBookmark[] = [];
          const thumbsToPut: PixivBookmarkThumb[] = [];

          for (let i = 0; i < records.length; i += 1) {
            const incoming = records[i]!;
            const local = existingRecords[i];
            const localThumb = existingThumbs[i];
            let incomingWon = false;

            if (!local) {
              recordsToPut.push(clonePixivBookmark(incoming));
              added += 1;
              incomingWon = true;
            } else {
              const firstSeenAt = Math.min(
                local.firstSeenAt,
                incoming.firstSeenAt,
              );
              if (incoming.lastSeenAt > local.lastSeenAt) {
                recordsToPut.push({
                  ...clonePixivBookmark(incoming),
                  firstSeenAt,
                });
                updated += 1;
                incomingWon = true;
              } else {
                if (firstSeenAt !== local.firstSeenAt) {
                  recordsToPut.push({ ...local, firstSeenAt });
                }
                kept += 1;
              }
            }

            const incomingThumb = data.archiveThumbs.get(incoming.illustId);
            if (incomingThumb && (incomingWon || !localThumb)) {
              thumbsToPut.push({
                illustId: incoming.illustId,
                blob: incomingThumb.blob,
                mime: incomingThumb.mime,
                savedAt: now,
              });
              thumbsWritten += 1;
            }
          }

          if (recordsToPut.length > 0) {
            await database.pixivBookmarks.bulkPut(recordsToPut);
          }
          if (thumbsToPut.length > 0) {
            await database.pixivBookmarkThumbs.bulkPut(thumbsToPut);
          }
        }

        archive = { added, updated, kept, thumbsWritten };
      }

      const counts = await readLibraryCounts(database);
      return archive ? { counts, archive } : { counts };
    },
  );
}

/** Preview a scope 'category' or 'folder' file. Does not write. */
export async function previewPartImport(
  database: PixStashDB,
  data: BackupData,
): Promise<PartPreview> {
  if (data.file.scope.type === 'all') {
    throw new Error('wrongScope');
  }
  const kind: PartKind = data.file.scope.type;
  const name =
    kind === 'category'
      ? (data.file.categories[0]?.name ?? '')
      : (data.file.folders[0]?.name ?? '');

  const itemKeys = data.file.items.map((i) => i.key);

  const [takenNames, existingItems] = await Promise.all([
    kind === 'category'
      ? database.categories
          .toArray()
          .then((cats) => [
            ...new Set(cats.map((c) => normalizeName(c.name))),
          ])
      : database.folders.toArray().then((folders) => [
          ...new Set(
            folders
              .filter(
                (f) =>
                  f.categoryId === null &&
                  f.id !== UNSORTED_FOLDER_ID &&
                  f.name.trim() !== '',
              )
              .map((f) => normalizeName(f.name)),
          ),
        ]),
    itemKeys.length > 0 ? database.items.bulkGet(itemKeys) : Promise.resolve([]),
  ]);

  const takenSet = new Set(takenNames);
  const conflict = takenSet.has(normalizeName(name));
  const suggestedName = conflict
    ? makeUniqueName(name, new Set(takenSet))
    : name;

  const newItemKeys = new Set<string>();
  let existingCount = 0;
  for (let i = 0; i < data.file.items.length; i += 1) {
    if (existingItems[i] !== undefined) {
      existingCount += 1;
    } else {
      newItemKeys.add(data.file.items[i]!.key);
    }
  }

  let newThumbsCount = 0;
  for (const key of data.thumbs.keys()) {
    if (newItemKeys.has(key)) {
      newThumbsCount += 1;
    }
  }

  return {
    kind,
    name,
    conflict,
    suggestedName,
    takenNames,
    folders: data.file.folders.length,
    items: {
      total: data.file.items.length,
      new: newItemKeys.size,
      existing: existingCount,
    },
    memberships: data.file.folderItems.length,
    thumbs: newThumbsCount,
    invalid: data.invalid,
  };
}

/** Import a category or folder file under `name`, in one transaction. */
export async function importPart(
  database: PixStashDB,
  data: BackupData,
  name: string,
  options: ImportOptions,
): Promise<PartImportResult> {
  if (data.file.scope.type === 'all') {
    throw new Error('wrongScope');
  }
  const kind: PartKind = data.file.scope.type;

  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'emptyName' };
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return { ok: false, error: 'nameTooLong' };
  }

  const now = (options.now ?? Date.now)();
  const normalized = trimmed.toLowerCase();

  return database.transaction(
    'rw',
    [
      database.items,
      database.categories,
      database.folders,
      database.folderItems,
      database.thumbs,
    ],
    async () => {
      const categoriesToAdd: Category[] = [];
      const foldersToAdd: Folder[] = [];
      const folderIdMap = new Map<string, string>();

      if (kind === 'category') {
        const existingCats = await database.categories.toArray();
        for (const cat of existingCats) {
          if (normalizeName(cat.name) === normalized) {
            return { ok: false, error: 'duplicateName' };
          }
        }

        const catOrder =
          existingCats.length > 0
            ? Math.max(...existingCats.map((c) => c.order)) + 1
            : 0;
        const newCatId = crypto.randomUUID();
        categoriesToAdd.push({
          id: newCatId,
          name: trimmed,
          order: catOrder,
          createdAt: now,
        });

        const usedFolderNames = new Set<string>();
        for (let i = 0; i < data.file.folders.length; i += 1) {
          const fileFolder = data.file.folders[i]!;
          const newFolderId = crypto.randomUUID();
          folderIdMap.set(fileFolder.id, newFolderId);
          foldersToAdd.push({
            id: newFolderId,
            name: makeUniqueName(fileFolder.name, usedFolderNames),
            categoryId: newCatId,
            order: i,
            createdAt: fileFolder.createdAt,
          });
        }
      } else {
        const allFolders = await database.folders.toArray();
        const noCatFolders = allFolders.filter((f) => f.categoryId === null);
        for (const folder of noCatFolders) {
          if (
            folder.id !== UNSORTED_FOLDER_ID &&
            folder.name.trim() !== '' &&
            normalizeName(folder.name) === normalized
          ) {
            return { ok: false, error: 'duplicateName' };
          }
        }

        const folderOrder =
          noCatFolders.length > 0
            ? Math.max(...noCatFolders.map((f) => f.order)) + 1
            : 0;
        const newFolderId = crypto.randomUUID();
        const fileFolder = data.file.folders[0];
        if (fileFolder) {
          folderIdMap.set(fileFolder.id, newFolderId);
        }
        foldersToAdd.push({
          id: newFolderId,
          name: trimmed,
          categoryId: null,
          order: folderOrder,
          createdAt: now,
        });
      }

      const itemKeys = data.file.items.map((i) => i.key);
      const existingRows =
        itemKeys.length > 0 ? await database.items.bulkGet(itemKeys) : [];

      const itemsToAdd: Item[] = [];
      const changedKeys: string[] = [];
      let itemsExisting = 0;

      for (let i = 0; i < data.file.items.length; i += 1) {
        const fileItem = data.file.items[i]!;
        if (existingRows[i] !== undefined) {
          itemsExisting += 1;
        } else {
          itemsToAdd.push({ ...fileItem });
          changedKeys.push(fileItem.key);
        }
      }

      const membershipsToAdd: FolderItem[] = [];
      const seenPairs = new Set<string>();
      for (const fi of data.file.folderItems) {
        const newFolderId = folderIdMap.get(fi.folderId);
        if (!newFolderId) continue;
        const pairKey = `${newFolderId}\0${fi.itemKey}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        membershipsToAdd.push({
          folderId: newFolderId,
          itemKey: fi.itemKey,
          addedAt: fi.addedAt,
        });
      }

      const thumbsToPut: Thumb[] = [];
      if (options.writeThumbs) {
        for (const key of changedKeys) {
          const entry = data.thumbs.get(key);
          if (entry) {
            thumbsToPut.push({
              itemKey: key,
              blob: entry.blob,
              mime: entry.mime,
              savedAt: now,
            });
          }
        }
      }

      if (categoriesToAdd.length > 0) {
        await database.categories.bulkAdd(categoriesToAdd);
      }
      if (foldersToAdd.length > 0) {
        await database.folders.bulkAdd(foldersToAdd);
      }
      if (itemsToAdd.length > 0) {
        await database.items.bulkAdd(itemsToAdd);
      }
      if (membershipsToAdd.length > 0) {
        await database.folderItems.bulkAdd(membershipsToAdd);
      }
      if (thumbsToPut.length > 0) {
        await database.thumbs.bulkPut(thumbsToPut);
      }

      await dropUnsortedIfFiled(database, itemKeys);
      // A new item whose memberships were all dropped while parsing must
      // still land in Unsorted.
      await fileOrphansIntoUnsorted(database, changedKeys, now);

      return {
        ok: true,
        kind,
        name: trimmed,
        foldersAdded: foldersToAdd.length,
        itemsAdded: itemsToAdd.length,
        itemsExisting,
        membershipsAdded: membershipsToAdd.length,
        thumbsWritten: thumbsToPut.length,
        changedKeys,
      };
    },
  );
}
