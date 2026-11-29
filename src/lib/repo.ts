import type { PixStashDB } from './db';
import type {
  BatchMembershipsResult,
  CreateCategoryResult,
  CreateFolderResult,
  GetItemStateResult,
  GetStashStateResult,
  ListFoldersResult,
  OkResult,
  RemoveItemsResult,
  UpdateMembershipsResult,
  WorkStashState,
} from './messages';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
  type Rating,
} from './types';

const MAX_STASH_STATE_IDS = 500;
const MAX_NAME_LENGTH = 100;

/**
 * `name (suffix)`, with `name` shortened so the result stays within the name
 * length limit (a longer name would be dropped by the next export or sync).
 */
export function withNameSuffix(name: string, suffix: number): string {
  const tail = ` (${suffix})`;
  return `${name.slice(0, MAX_NAME_LENGTH - tail.length).trimEnd()}${tail}`;
}
const MAX_BATCH_KEYS = 10_000;
const MAX_NOTE_LENGTH = 10_000;

function validateName(
  name: string,
): { ok: true; name: string } | { ok: false; error: 'emptyName' | 'nameTooLong' } {
  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, error: 'emptyName' };
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return { ok: false, error: 'nameTooLong' };
  }
  return { ok: true, name: trimmed };
}

export async function dropUnsortedIfFiled(
  database: PixStashDB,
  keys: Iterable<string>,
): Promise<string[]> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length === 0) return [];

  const rows = await database.folderItems
    .where('itemKey')
    .anyOf(uniqueKeys)
    .toArray();

  const hasUnsorted = new Set<string>();
  const hasOther = new Set<string>();
  for (const row of rows) {
    if (row.folderId === UNSORTED_FOLDER_ID) {
      hasUnsorted.add(row.itemKey);
    } else {
      hasOther.add(row.itemKey);
    }
  }

  const dropped: string[] = [];
  for (const key of hasUnsorted) {
    if (hasOther.has(key)) {
      dropped.push(key);
    }
  }

  if (dropped.length > 0) {
    await database.folderItems.bulkDelete(
      dropped.map((key): [string, string] => [UNSORTED_FOLDER_ID, key]),
    );
  }
  return dropped;
}

/**
 * Puts items that are in no folder at all back into Unsorted.
 * Only keys of existing items are filed. Must run inside a transaction that
 * includes `items` and `folderItems`. Returns the keys that were filed.
 */
export async function fileOrphansIntoUnsorted(
  database: PixStashDB,
  keys: Iterable<string>,
  now = Date.now(),
): Promise<string[]> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length === 0) return [];

  const rows = await database.folderItems
    .where('itemKey')
    .anyOf(uniqueKeys)
    .toArray();
  const filed = new Set(rows.map((row) => row.itemKey));
  const candidates = uniqueKeys.filter((key) => !filed.has(key));
  if (candidates.length === 0) return [];

  const existing = await database.items.bulkGet(candidates);
  const orphans = candidates.filter((_, i) => existing[i] !== undefined);
  if (orphans.length > 0) {
    await database.folderItems.bulkAdd(
      orphans.map((key) => ({
        folderId: UNSORTED_FOLDER_ID,
        itemKey: key,
        addedAt: now,
      })),
    );
  }
  return orphans;
}

/**
 * Enforces the Unsorted rule for the whole library: Unsorted holds exactly
 * the items that are in no other folder. Returns the affected keys.
 */
export async function normalizeAllUnsorted(
  database: PixStashDB,
  now = Date.now(),
): Promise<string[]> {
  return database.transaction(
    'rw',
    database.items,
    database.folderItems,
    async () => {
      const unsortedRows = await database.folderItems
        .where('folderId')
        .equals(UNSORTED_FOLDER_ID)
        .toArray();
      const dropped = await dropUnsortedIfFiled(
        database,
        unsortedRows.map((row) => row.itemKey),
      );
      const allKeys = (await database.items.toCollection().primaryKeys()) as string[];
      const filed = await fileOrphansIntoUnsorted(database, allKeys, now);
      return [...dropped, ...filed];
    },
  );
}

export async function getStashState(
  database: PixStashDB,
  illustIds: string[],
): Promise<GetStashStateResult> {
  const limited = [...new Set(illustIds.slice(0, MAX_STASH_STATE_IDS))];
  if (limited.length === 0) {
    return { ok: true, states: {} };
  }

  const rows = await database.items.where('pixivId').anyOf(limited).toArray();
  const states: Record<string, WorkStashState> = {};

  for (const item of rows) {
    if (item.type === 'user') continue;

    let state = states[item.pixivId];
    if (!state) {
      state = { work: false, pages: [], pageCount: 0 };
      states[item.pixivId] = state;
    }

    if (item.type === 'work') {
      state.work = true;
    } else if (item.type === 'image') {
      if (!state.pages.includes(item.page)) {
        state.pages.push(item.page);
      }
    }

    const pageCount = item.snapshot.pageCount || 0;
    if (pageCount > state.pageCount) {
      state.pageCount = pageCount;
    }
  }

  for (const state of Object.values(states)) {
    state.pages.sort((a, b) => a - b);
  }

  return { ok: true, states };
}

export async function getItemState(
  database: PixStashDB,
  key: string,
): Promise<GetItemStateResult> {
  const existing = await database.items.get(key);
  if (!existing) {
    return { ok: true, exists: false, folderIds: [] };
  }
  const memberships = await database.folderItems
    .where('itemKey')
    .equals(key)
    .toArray();
  return {
    ok: true,
    exists: true,
    folderIds: memberships.map((m) => m.folderId),
    ...(existing.rating !== undefined ? { rating: existing.rating } : {}),
  };
}

export async function listFolders(
  database: PixStashDB,
): Promise<ListFoldersResult> {
  const [folders, categories] = await Promise.all([
    database.folders.orderBy('order').toArray(),
    database.categories.orderBy('order').toArray(),
  ]);
  return { ok: true, folders, categories };
}

export async function createFolder(
  database: PixStashDB,
  name: string,
  categoryId: string | null,
  now = Date.now(),
): Promise<CreateFolderResult> {
  const validated = validateName(name);
  if (!validated.ok) return validated;
  const trimmed = validated.name;

  return database.transaction(
    'rw',
    database.folders,
    database.categories,
    async () => {
      if (categoryId !== null) {
        const category = await database.categories.get(categoryId);
        if (!category) {
          return { ok: false, error: 'unknownCategory' };
        }
      }

      const allFolders = await database.folders.toArray();
      const siblings = allFolders.filter((f) => f.categoryId === categoryId);
      const normalized = trimmed.toLowerCase();

      for (const sibling of siblings) {
        if (sibling.name !== '' && sibling.name.toLowerCase() === normalized) {
          return { ok: false, error: 'duplicateName' };
        }
      }

      const order =
        siblings.length > 0
          ? Math.max(...siblings.map((f) => f.order)) + 1
          : 0;

      const folder: Folder = {
        id: crypto.randomUUID(),
        name: trimmed,
        categoryId,
        order,
        createdAt: now,
      };
      await database.folders.add(folder);
      return { ok: true, folder };
    },
  );
}

export async function updateMemberships(
  database: PixStashDB,
  key: string,
  add: string[],
  remove: string[],
  now = Date.now(),
): Promise<UpdateMembershipsResult> {
  const uniqueAdd = [...new Set(add)];
  const uniqueRemove = [...new Set(remove)];

  return database.transaction(
    'rw',
    database.items,
    database.folders,
    database.folderItems,
    async () => {
      const item = await database.items.get(key);
      if (!item) {
        return { ok: false, error: 'notFound' };
      }

      if (uniqueAdd.length > 0) {
        const existingFolders = await database.folders.bulkGet(uniqueAdd);
        if (existingFolders.some((f) => f === undefined)) {
          return { ok: false, error: 'unknownFolder' };
        }
      }

      const hadUnsortedBefore =
        (await database.folderItems.get([UNSORTED_FOLDER_ID, key])) !==
        undefined;

      const added: string[] = [];
      for (const folderId of uniqueAdd) {
        const existing = await database.folderItems.get([folderId, key]);
        if (!existing) {
          await database.folderItems.add({
            folderId,
            itemKey: key,
            addedAt: now,
          });
          added.push(folderId);
        }
      }

      const removed: string[] = [];
      for (const folderId of uniqueRemove) {
        const existing = await database.folderItems.get([folderId, key]);
        if (existing) {
          await database.folderItems.delete([folderId, key]);
          removed.push(folderId);
        }
      }

      const dropped = await dropUnsortedIfFiled(database, [key]);
      if (dropped.length > 0) {
        if (hadUnsortedBefore) {
          if (!removed.includes(UNSORTED_FOLDER_ID)) {
            removed.push(UNSORTED_FOLDER_ID);
          }
        } else {
          const idx = added.indexOf(UNSORTED_FOLDER_ID);
          if (idx !== -1) {
            added.splice(idx, 1);
          }
        }
      }

      const refiled = await fileOrphansIntoUnsorted(database, [key], now);
      if (refiled.length > 0) {
        const idx = removed.indexOf(UNSORTED_FOLDER_ID);
        if (idx !== -1) {
          // It was only in Unsorted and is back there: no net change.
          removed.splice(idx, 1);
        } else if (!added.includes(UNSORTED_FOLDER_ID)) {
          added.push(UNSORTED_FOLDER_ID);
        }
      }

      return { ok: true, added, removed };
    },
  );
}

export async function removeItems(
  database: PixStashDB,
  keys: string[],
): Promise<RemoveItemsResult> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length === 0) {
    return { ok: true, removed: 0 };
  }

  return database.transaction(
    'rw',
    database.items,
    database.folderItems,
    database.thumbs,
    async () => {
      const existing = await database.items.bulkGet(uniqueKeys);
      const existingKeys = uniqueKeys.filter((_, i) => existing[i] !== undefined);

      if (existingKeys.length > 0) {
        await database.items.bulkDelete(existingKeys);
      }
      await database.folderItems.where('itemKey').anyOf(uniqueKeys).delete();
      await database.thumbs.bulkDelete(uniqueKeys);

      return { ok: true, removed: existingKeys.length };
    },
  );
}

/**
 * Puts back items removed by `removeItems` (library Undo), with their own
 * fields and folder memberships. Items that exist again are left as they are;
 * memberships of folders that no longer exist are dropped, and an item left
 * without a folder goes to Unsorted.
 */
export async function restoreItems(
  database: PixStashDB,
  items: readonly Item[],
  memberships: readonly FolderItem[],
): Promise<{ ok: true; restoredKeys: string[] }> {
  const byKey = new Map<string, Item>();
  for (const item of items) {
    if (item && typeof item.key === 'string' && !byKey.has(item.key)) {
      byKey.set(item.key, item);
    }
  }
  const keys = [...byKey.keys()];
  if (keys.length === 0) return { ok: true, restoredKeys: [] };

  return database.transaction(
    'rw',
    [database.items, database.folderItems, database.folders],
    async () => {
      const existing = await database.items.bulkGet(keys);
      const restoredKeys = keys.filter((_, i) => existing[i] === undefined);
      if (restoredKeys.length === 0) return { ok: true, restoredKeys };
      await database.items.bulkAdd(restoredKeys.map((k) => byKey.get(k)!));

      const restoredSet = new Set(restoredKeys);
      const folderIds = [
        ...new Set(
          memberships
            .filter((m) => restoredSet.has(m.itemKey))
            .map((m) => m.folderId),
        ),
      ];
      const folders = await database.folders.bulkGet(folderIds);
      const liveFolders = new Set(
        folderIds.filter((_, i) => folders[i] !== undefined),
      );

      const toAdd: FolderItem[] = [];
      const seen = new Set<string>();
      const filed = new Set<string>();
      for (const m of memberships) {
        if (!restoredSet.has(m.itemKey) || !liveFolders.has(m.folderId)) continue;
        const id = `${m.folderId}\u0000${m.itemKey}`;
        if (seen.has(id)) continue;
        seen.add(id);
        filed.add(m.itemKey);
        toAdd.push({ folderId: m.folderId, itemKey: m.itemKey, addedAt: m.addedAt });
      }
      const now = Date.now();
      for (const key of restoredKeys) {
        if (!filed.has(key)) {
          toAdd.push({ folderId: UNSORTED_FOLDER_ID, itemKey: key, addedAt: now });
        }
      }
      if (toAdd.length > 0) await database.folderItems.bulkPut(toAdd);
      await dropUnsortedIfFiled(database, restoredKeys);

      return { ok: true, restoredKeys };
    },
  );
}

export async function createCategory(
  database: PixStashDB,
  name: string,
  now = Date.now(),
): Promise<CreateCategoryResult> {
  const validated = validateName(name);
  if (!validated.ok) return validated;
  const trimmed = validated.name;

  return database.transaction('rw', database.categories, async () => {
    const all = await database.categories.toArray();
    const normalized = trimmed.toLowerCase();
    for (const existing of all) {
      if (existing.name.toLowerCase() === normalized) {
        return { ok: false, error: 'duplicateName' };
      }
    }

    const order =
      all.length > 0 ? Math.max(...all.map((c) => c.order)) + 1 : 0;

    const category: Category = {
      id: crypto.randomUUID(),
      name: trimmed,
      order,
      createdAt: now,
    };
    await database.categories.add(category);
    return { ok: true, category };
  });
}

export async function renameCategory(
  database: PixStashDB,
  id: string,
  name: string,
): Promise<OkResult> {
  const validated = validateName(name);
  if (!validated.ok) return validated;
  const trimmed = validated.name;

  return database.transaction('rw', database.categories, async () => {
    const existing = await database.categories.get(id);
    if (!existing) {
      return { ok: false, error: 'unknownCategory' };
    }
    if (existing.name === trimmed) {
      return { ok: true };
    }

    const all = await database.categories.toArray();
    const normalized = trimmed.toLowerCase();
    for (const other of all) {
      if (other.id !== id && other.name.toLowerCase() === normalized) {
        return { ok: false, error: 'duplicateName' };
      }
    }

    await database.categories.update(id, { name: trimmed });
    return { ok: true };
  });
}

export async function deleteCategory(
  database: PixStashDB,
  id: string,
): Promise<OkResult> {
  return database.transaction(
    'rw',
    database.categories,
    database.folders,
    async () => {
      const category = await database.categories.get(id);
      if (!category) {
        return { ok: false, error: 'unknownCategory' };
      }

      const allFolders = await database.folders.toArray();
      const noCatFolders = allFolders.filter((f) => f.categoryId === null);
      const movedFolders = allFolders
        .filter((f) => f.categoryId === id)
        .sort((a, b) => a.order - b.order);

      const usedNames = new Set(
        noCatFolders
          .filter((f) => f.name !== '')
          .map((f) => f.name.toLowerCase()),
      );

      let nextOrder =
        noCatFolders.length > 0
          ? Math.max(...noCatFolders.map((f) => f.order)) + 1
          : 0;

      const updated: Folder[] = [];
      for (const folder of movedFolders) {
        let nextName = folder.name;
        if (usedNames.has(nextName.toLowerCase())) {
          let suffix = 2;
          while (
            usedNames.has(withNameSuffix(folder.name, suffix).toLowerCase())
          ) {
            suffix += 1;
          }
          nextName = withNameSuffix(folder.name, suffix);
        }
        usedNames.add(nextName.toLowerCase());
        updated.push({
          ...folder,
          categoryId: null,
          name: nextName,
          order: nextOrder,
        });
        nextOrder += 1;
      }

      if (updated.length > 0) {
        await database.folders.bulkPut(updated);
      }
      await database.categories.delete(id);
      return { ok: true };
    },
  );
}

export async function reorderCategories(
  database: PixStashDB,
  ids: string[],
): Promise<OkResult> {
  return database.transaction('rw', database.categories, async () => {
    const all = await database.categories.toArray();
    if (ids.length !== all.length) {
      return { ok: false, error: 'invalidOrder' };
    }

    const byId = new Map(all.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const updated: Category[] = [];

    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      if (id === undefined) {
        return { ok: false, error: 'invalidOrder' };
      }
      const cat = byId.get(id);
      if (!cat || seen.has(id)) {
        return { ok: false, error: 'invalidOrder' };
      }
      seen.add(id);
      updated.push({ ...cat, order: i });
    }

    if (updated.length > 0) {
      await database.categories.bulkPut(updated);
    }
    return { ok: true };
  });
}

export async function renameFolder(
  database: PixStashDB,
  id: string,
  name: string,
): Promise<OkResult> {
  if (id === UNSORTED_FOLDER_ID) {
    return { ok: false, error: 'builtinFolder' };
  }

  const validated = validateName(name);
  if (!validated.ok) return validated;
  const trimmed = validated.name;

  return database.transaction('rw', database.folders, async () => {
    const folder = await database.folders.get(id);
    if (!folder) {
      return { ok: false, error: 'unknownFolder' };
    }
    if (folder.name === trimmed) {
      return { ok: true };
    }

    const allFolders = await database.folders.toArray();
    const normalized = trimmed.toLowerCase();
    for (const sibling of allFolders) {
      if (
        sibling.id !== id &&
        sibling.categoryId === folder.categoryId &&
        sibling.name !== '' &&
        sibling.name.toLowerCase() === normalized
      ) {
        return { ok: false, error: 'duplicateName' };
      }
    }

    await database.folders.update(id, { name: trimmed });
    return { ok: true };
  });
}

export async function deleteFolder(
  database: PixStashDB,
  id: string,
): Promise<OkResult> {
  if (id === UNSORTED_FOLDER_ID) {
    return { ok: false, error: 'builtinFolder' };
  }

  return database.transaction(
    'rw',
    database.items,
    database.folders,
    database.folderItems,
    async () => {
      const folder = await database.folders.get(id);
      if (!folder) {
        return { ok: false, error: 'unknownFolder' };
      }
      const memberKeys = (
        await database.folderItems.where('folderId').equals(id).toArray()
      ).map((row) => row.itemKey);
      await database.folderItems.where('folderId').equals(id).delete();
      await database.folders.delete(id);
      await fileOrphansIntoUnsorted(database, memberKeys);
      return { ok: true };
    },
  );
}

export async function arrangeFolders(
  database: PixStashDB,
  categoryId: string | null,
  folderIds: string[],
): Promise<OkResult> {
  return database.transaction(
    'rw',
    database.categories,
    database.folders,
    async () => {
      if (categoryId !== null) {
        const category = await database.categories.get(categoryId);
        if (!category) {
          return { ok: false, error: 'unknownCategory' };
        }
      }

      const allFolders = await database.folders.toArray();
      const byId = new Map(allFolders.map((f) => [f.id, f]));

      for (const id of folderIds) {
        if (!byId.has(id)) {
          return { ok: false, error: 'unknownFolder' };
        }
      }

      if (folderIds.includes(UNSORTED_FOLDER_ID)) {
        return { ok: false, error: 'builtinFolder' };
      }

      const listedSet = new Set(folderIds);
      if (listedSet.size !== folderIds.length) {
        return { ok: false, error: 'invalidOrder' };
      }

      for (const folder of allFolders) {
        if (
          folder.categoryId === categoryId &&
          folder.id !== UNSORTED_FOLDER_ID &&
          !listedSet.has(folder.id)
        ) {
          return { ok: false, error: 'invalidOrder' };
        }
      }

      const seenNames = new Set<string>();
      for (const id of folderIds) {
        const folder = byId.get(id)!;
        const normalized = folder.name.toLowerCase();
        if (seenNames.has(normalized)) {
          return { ok: false, error: 'duplicateName' };
        }
        seenNames.add(normalized);
      }

      const updated: Folder[] = folderIds.map((id, index) => ({
        ...byId.get(id)!,
        categoryId,
        order: index + 1,
      }));

      if (updated.length > 0) {
        await database.folders.bulkPut(updated);
      }
      return { ok: true };
    },
  );
}

export async function batchMemberships(
  database: PixStashDB,
  keys: string[],
  add: string[],
  remove: string[],
  removeOthers = false,
  now = Date.now(),
): Promise<BatchMembershipsResult> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length > MAX_BATCH_KEYS) {
    return { ok: false, error: 'tooMany' };
  }

  const uniqueAdd = [...new Set(add)];
  const uniqueRemove = [...new Set(remove)];

  return database.transaction(
    'rw',
    database.items,
    database.folders,
    database.folderItems,
    async () => {
      if (uniqueAdd.length > 0) {
        const existingFolders = await database.folders.bulkGet(uniqueAdd);
        if (existingFolders.some((f) => f === undefined)) {
          return { ok: false, error: 'unknownFolder' };
        }
      }

      if (uniqueKeys.length === 0) {
        return { ok: true, added: 0, removed: 0 };
      }

      const existingItems = await database.items.bulkGet(uniqueKeys);
      const validKeys = uniqueKeys.filter(
        (_, i) => existingItems[i] !== undefined,
      );
      if (validKeys.length === 0) {
        return { ok: true, added: 0, removed: 0 };
      }

      const existingMemberships = await database.folderItems
        .where('itemKey')
        .anyOf(validKeys)
        .toArray();

      const byKey = new Map<string, Set<string>>();
      for (const m of existingMemberships) {
        let set = byKey.get(m.itemKey);
        if (!set) {
          set = new Set<string>();
          byKey.set(m.itemKey, set);
        }
        set.add(m.folderId);
      }

      const addSet = new Set(uniqueAdd);
      const removeSet = new Set(uniqueRemove);
      const toAdd: FolderItem[] = [];
      const toDelete: [string, string][] = [];

      for (const key of validKeys) {
        const current = byKey.get(key);
        for (const folderId of uniqueAdd) {
          if (!current?.has(folderId)) {
            toAdd.push({ folderId, itemKey: key, addedAt: now });
          }
        }
        if (current) {
          for (const folderId of current) {
            if (
              // `add` wins over `remove`, so the result always contains `add`.
              !addSet.has(folderId) &&
              (removeSet.has(folderId) || removeOthers)
            ) {
              toDelete.push([folderId, key]);
            }
          }
        }
      }

      if (toAdd.length > 0) {
        await database.folderItems.bulkAdd(toAdd);
      }
      if (toDelete.length > 0) {
        await database.folderItems.bulkDelete(toDelete);
      }

      const droppedKeys = await dropUnsortedIfFiled(database, validKeys);
      let addedCount = toAdd.length;
      let removedCount = toDelete.length;
      for (const key of droppedKeys) {
        if (byKey.get(key)?.has(UNSORTED_FOLDER_ID)) {
          removedCount += 1;
        } else {
          addedCount -= 1;
        }
      }

      const refiledKeys = await fileOrphansIntoUnsorted(
        database,
        validKeys,
        now,
      );
      for (const key of refiledKeys) {
        if (byKey.get(key)?.has(UNSORTED_FOLDER_ID)) {
          // Removed from Unsorted, then put straight back: no net change.
          removedCount -= 1;
        } else {
          addedCount += 1;
        }
      }

      return { ok: true, added: addedCount, removed: removedCount };
    },
  );
}

export async function updateNote(
  database: PixStashDB,
  key: string,
  note: string,
): Promise<OkResult> {
  return database.transaction('rw', database.items, async () => {
    const item = await database.items.get(key);
    if (!item) {
      return { ok: false, error: 'notFound' };
    }

    const trimmed = note.trim();
    if (trimmed.length > MAX_NOTE_LENGTH) {
      return { ok: false, error: 'noteTooLong' };
    }

    if (trimmed.length === 0) {
      if (item.note !== undefined) {
        const next = { ...item };
        delete next.note;
        await database.items.put(next);
      }
    } else if (item.note !== trimmed) {
      await database.items.put({ ...item, note: trimmed });
    }

    return { ok: true };
  });
}

export async function setRating(
  database: PixStashDB,
  keys: string[],
  rating: Rating | null,
): Promise<{ changed: number }> {
  const uniqueKeys = [...new Set(keys)];
  if (uniqueKeys.length === 0) {
    return { changed: 0 };
  }

  return database.transaction('rw', database.items, async () => {
    const existing = await database.items.bulkGet(uniqueKeys);
    const toPut: Item[] = [];

    for (const item of existing) {
      if (!item) continue;
      if (rating === null) {
        if (item.rating !== undefined) {
          const next = { ...item };
          delete next.rating;
          toPut.push(next);
        }
      } else if (item.rating !== rating) {
        toPut.push({ ...item, rating });
      }
    }

    if (toPut.length > 0) {
      await database.items.bulkPut(toPut);
    }

    return { changed: toPut.length };
  });
}
