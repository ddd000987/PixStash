import type { PixStashDB } from './db';
import type {
  CreateFolderResult,
  GetItemStateResult,
  GetStashStateResult,
  ListFoldersResult,
  RemoveItemsResult,
  UpdateMembershipsResult,
  WorkStashState,
} from './messages';
import type { Folder } from './types';

const MAX_STASH_STATE_IDS = 500;
const MAX_FOLDER_NAME_LENGTH = 100;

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
  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, error: 'emptyName' };
  }
  if (trimmed.length > MAX_FOLDER_NAME_LENGTH) {
    return { ok: false, error: 'nameTooLong' };
  }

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
