import type { PixStashDB } from './db';
import type { NewItem, StashResult } from './messages';
import { dropUnsortedIfFiled, fileOrphansIntoUnsorted } from './repo';
import { itemKey, UNSORTED_FOLDER_ID, type Item } from './types';

function expectedKeyForItem(item: NewItem): string | null {
  if (!item.pixivId) return null;
  switch (item.type) {
    case 'user':
      return itemKey.user(item.pixivId);
    case 'work':
      return itemKey.work(item.pixivId);
    case 'image':
      if (!Number.isInteger(item.page) || item.page < 0) return null;
      return itemKey.image(item.pixivId, item.page);
    default:
      return null;
  }
}

export async function stashItem(
  database: PixStashDB,
  item: NewItem,
  folderIds: string[],
  now = Date.now(),
): Promise<StashResult> {
  const expected = expectedKeyForItem(item);
  if (!expected || item.key !== expected) {
    return { ok: false, error: 'invalidItem' };
  }

  const uniqueFolderIds = [...new Set(folderIds)];

  return database.transaction(
    'rw',
    database.items,
    database.folderItems,
    database.folders,
    async () => {
      if (uniqueFolderIds.length > 0) {
        const existingFolders = await database.folders.bulkGet(uniqueFolderIds);
        if (existingFolders.some((f) => f === undefined)) {
          return { ok: false, error: 'unknownFolder' };
        }
      }

      const existing = await database.items.get(item.key);
      let status: 'created' | 'existing';

      if (!existing) {
        const toInsert: Item = { ...item, addedAt: now } as Item;
        await database.items.add(toInsert);
        status = 'created';
      } else {
        status = 'existing';
        if (
          (existing.needsRefresh || existing.goneAt !== undefined) &&
          !item.needsRefresh
        ) {
          const updated: Item = {
            ...item,
            addedAt: existing.addedAt,
            ...(existing.note !== undefined ? { note: existing.note } : {}),
            ...(existing.rating !== undefined ? { rating: existing.rating } : {}),
          } as Item;
          delete updated.needsRefresh;
          delete updated.goneAt;
          await database.items.put(updated);
        }
      }

      const beforeRows = await database.folderItems
        .where('itemKey')
        .equals(item.key)
        .toArray();
      const beforeSet = new Set(beforeRows.map((m) => m.folderId));

      const addedFolderIds: string[] = [];
      for (const folderId of uniqueFolderIds) {
        if (!beforeSet.has(folderId)) {
          await database.folderItems.add({
            folderId,
            itemKey: item.key,
            addedAt: now,
          });
          addedFolderIds.push(folderId);
        }
      }

      const dropped = await dropUnsortedIfFiled(database, [item.key]);
      const removedFolderIds: string[] = [];
      if (dropped.length > 0) {
        if (beforeSet.has(UNSORTED_FOLDER_ID)) {
          removedFolderIds.push(UNSORTED_FOLDER_ID);
        } else {
          const idx = addedFolderIds.indexOf(UNSORTED_FOLDER_ID);
          if (idx !== -1) {
            addedFolderIds.splice(idx, 1);
          }
        }
      }

      const refiled = await fileOrphansIntoUnsorted(database, [item.key], now);
      if (refiled.length > 0 && !addedFolderIds.includes(UNSORTED_FOLDER_ID)) {
        addedFolderIds.push(UNSORTED_FOLDER_ID);
      }

      const afterRows = await database.folderItems
        .where('itemKey')
        .equals(item.key)
        .toArray();

      return {
        ok: true,
        status,
        key: item.key,
        addedFolderIds,
        removedFolderIds,
        folderIds: afterRows.map((m) => m.folderId),
      };
    },
  );
}
