import type { PixStashDB } from './db';
import type { NewItem, StashResult } from './messages';
import { itemKey, type Item } from './types';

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
        if (existing.needsRefresh && !item.needsRefresh) {
          const updated: Item = {
            ...item,
            addedAt: existing.addedAt,
            ...(existing.note !== undefined ? { note: existing.note } : {}),
          } as Item;
          delete updated.needsRefresh;
          await database.items.put(updated);
        }
      }

      const addedFolderIds: string[] = [];
      for (const folderId of uniqueFolderIds) {
        const membership = await database.folderItems.get([folderId, item.key]);
        if (!membership) {
          await database.folderItems.add({
            folderId,
            itemKey: item.key,
            addedAt: now,
          });
          addedFolderIds.push(folderId);
        }
      }

      return {
        ok: true,
        status,
        key: item.key,
        addedFolderIds,
      };
    },
  );
}
