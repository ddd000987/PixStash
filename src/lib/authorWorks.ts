// Stashing works (and the author) from the library's author view (SPEC 7.3).

import type { PixStashDB } from './db';
import { dropUnsortedIfFiled } from './repo';
import { itemKey, type FolderItem, type Item } from './types';

export const MAX_ADD_ITEMS = 500;

/**
 * Normalises an item sent by the library page: only users and works with a
 * numeric id, with the key rebuilt from the id and no note or rating.
 */
function toNewItem(raw: Item, now: number): Item | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.pixivId !== 'string' || !/^\d+$/.test(raw.pixivId)) return null;
  if (!raw.snapshot || typeof raw.snapshot !== 'object') return null;
  if (raw.type === 'user') {
    return {
      key: itemKey.user(raw.pixivId),
      type: 'user',
      pixivId: raw.pixivId,
      snapshot: raw.snapshot,
      addedAt: now,
    };
  }
  if (raw.type === 'work') {
    return {
      key: itemKey.work(raw.pixivId),
      type: 'work',
      pixivId: raw.pixivId,
      snapshot: raw.snapshot,
      addedAt: now,
    };
  }
  return null;
}

/**
 * Adds items to an own folder. Items already in the own library just get the
 * membership; others are created from the given snapshot.
 */
export async function addItemsToFolder(
  db: PixStashDB,
  folderId: string,
  items: readonly Item[],
  now = Date.now(),
): Promise<
  | { ok: true; added: number; existing: number; addedKeys: string[]; targetKeys: string[] }
  | { ok: false; error: 'unknownFolder' | 'tooMany' }
> {
  if (items.length > MAX_ADD_ITEMS) return { ok: false, error: 'tooMany' };

  const byKey = new Map<string, Item>();
  for (const raw of items) {
    const item = toNewItem(raw, now);
    if (item && !byKey.has(item.key)) byKey.set(item.key, item);
  }
  const keys = [...byKey.keys()];

  return db.transaction('rw', [db.items, db.folderItems, db.folders], async () => {
    const folder = await db.folders.get(folderId);
    if (!folder) return { ok: false, error: 'unknownFolder' };

    if (keys.length === 0) {
      return { ok: true, added: 0, existing: 0, addedKeys: [], targetKeys: [] };
    }

    const existing = await db.items.bulkGet(keys);
    const addedItems: Item[] = [];
    let existingCount = 0;
    for (let i = 0; i < keys.length; i += 1) {
      if (existing[i] === undefined) {
        addedItems.push(byKey.get(keys[i]!)!);
      } else {
        existingCount += 1;
      }
    }
    if (addedItems.length > 0) await db.items.bulkAdd(addedItems);

    const memberships = await db.folderItems.bulkGet(
      keys.map((k): [string, string] => [folderId, k]),
    );
    const toAdd: FolderItem[] = [];
    for (let i = 0; i < keys.length; i += 1) {
      if (memberships[i] === undefined) {
        toAdd.push({ folderId, itemKey: keys[i]!, addedAt: now });
      }
    }
    if (toAdd.length > 0) await db.folderItems.bulkAdd(toAdd);
    await dropUnsortedIfFiled(db, keys);

    return {
      ok: true,
      added: addedItems.length,
      existing: existingCount,
      addedKeys: addedItems.map((i) => i.key),
      targetKeys: keys,
    };
  });
}
