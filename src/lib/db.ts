import Dexie, { type Table } from 'dexie';
import type {
  Publication,
  Subscription,
  SyncStateRecord,
} from './cloud/types';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type Item,
  type PixivBookmark,
  type PixivBookmarkThumb,
  type Thumb,
} from './types';

export class PixStashDB extends Dexie {
  items!: Table<Item, string>;
  categories!: Table<Category, string>;
  folders!: Table<Folder, string>;
  folderItems!: Table<FolderItem, [string, string]>;
  thumbs!: Table<Thumb, string>;
  syncState!: Table<SyncStateRecord, string>;
  publications!: Table<Publication, string>;
  subscriptions!: Table<Subscription, string>;
  pixivBookmarks!: Table<PixivBookmark, string>;
  pixivBookmarkThumbs!: Table<PixivBookmarkThumb, string>;

  constructor(name = 'PixStashDB') {
    super(name);
    this.version(1).stores({
      items: 'key, type, pixivId, addedAt, *snapshot.tags, snapshot.userId',
      categories: 'id, order',
      folders: 'id, categoryId, order',
      folderItems: '[folderId+itemKey], folderId, itemKey, addedAt',
      follows: 'userId, followedAt',
      thumbs: 'itemKey',
    });
    this.version(2).stores({
      follows: null,
    });
    this.version(3).stores({
      syncState: 'id',
    });
    this.version(4).stores({
      publications: 'id, sourceId',
      subscriptions: 'id, order',
    });
    this.version(5).stores({
      pixivBookmarks: 'illustId, bookmarkId, snapshot.userId, lastSeenAt',
      pixivBookmarkThumbs: 'illustId',
    });

    this.on('populate', () => {
      return ensureUnsortedFolder(this);
    });
  }
}

export async function ensureUnsortedFolder(database: PixStashDB): Promise<void> {
  const existing = await database.folders.get(UNSORTED_FOLDER_ID);
  if (existing) return;
  try {
    await database.folders.add({
      id: UNSORTED_FOLDER_ID,
      name: '',
      categoryId: null,
      order: 0,
      createdAt: Date.now(),
    });
  } catch (err) {
    if (
      err instanceof Dexie.ConstraintError ||
      (err as { name?: string } | null)?.name === 'ConstraintError'
    ) {
      return;
    }
    throw err;
  }
}

export const db = new PixStashDB();
