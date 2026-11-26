import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildExport, collectThumbs } from '../src/lib/backup/export';
import { parseExportFile } from '../src/lib/backup/format';
import {
  countFile,
  countLibrary,
  importPart,
  previewPartImport,
  replaceLibrary,
} from '../src/lib/backup/import';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type BackupData,
  type ExportFile,
  type ThumbEntry,
} from '../src/lib/backup/types';
import { packZip, readBackupFile } from '../src/lib/backup/zip';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import {
  UNSORTED_FOLDER_ID,
  type Follow,
  type ImageItem,
  type Item,
  type UserItem,
  type WorkItem,
  type WorkSnapshot,
} from '../src/lib/types';

function makeWorkSnapshot(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    title: 'Sample',
    userId: '10',
    userName: 'Author',
    tags: ['tag1'],
    xRestrict: 0,
    aiType: 1,
    illustType: 0,
    pageCount: 3,
    width: 800,
    height: 600,
    createDate: '2026-11-25T00:00:00Z',
    thumbUrl: 'https://i.pximg.net/sample.jpg',
    fetchedAt: 1000,
    ...overrides,
  };
}

function makeWork(
  id: string,
  overrides: Partial<WorkItem> = {},
): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt: 1000,
    snapshot: makeWorkSnapshot({ title: `Work ${id}` }),
    ...overrides,
  };
}

function makeImage(
  id: string,
  page: number,
  overrides: Partial<ImageItem> = {},
): ImageItem {
  return {
    key: `image:${id}:${page}`,
    type: 'image',
    pixivId: id,
    page,
    isUgoira: false,
    addedAt: 1001,
    snapshot: makeWorkSnapshot({ title: `Image ${id}:${page}` }),
    ...overrides,
  };
}

function makeUser(
  id: string,
  overrides: Partial<UserItem> = {},
): UserItem {
  return {
    key: `user:${id}`,
    type: 'user',
    pixivId: id,
    addedAt: 1002,
    snapshot: { name: `User ${id}`, avatarUrl: '', fetchedAt: 1000 },
    ...overrides,
  };
}

function toBackupData(
  file: Partial<ExportFile>,
  thumbs: Map<string, ThumbEntry> = new Map(),
): BackupData {
  const res = parseExportFile(
    {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'all' },
      categories: [],
      folders: [],
      items: [],
      folderItems: [],
      follows: [],
      ...file,
    },
    thumbs,
  );
  if (!res.ok) throw new Error(`unexpected parse error: ${res.error}`);
  return res.data;
}

let db: PixStashDB;
let seq = 0;

async function openFreshDb(prefix = 'PixStashImportTest'): Promise<PixStashDB> {
  seq += 1;
  const database = new PixStashDB(`${prefix}_${Date.now()}_${seq}`);
  await database.open();
  await ensureUnsortedFolder(database);
  return database;
}

beforeEach(async () => {
  db = await openFreshDb();
});

afterEach(async () => {
  await db.delete();
});

describe('Library unit (countLibrary, countFile, replaceLibrary)', () => {
  it('round-trips a rich library via buildExport + zip into a different non-empty DB', async () => {
    // Seed original library
    await db.folders.update(UNSORTED_FOLDER_ID, { name: 'Inbox', createdAt: 5 });
    await db.categories.bulkAdd([
      { id: 'c1', name: 'Anime', order: 0, createdAt: 10 },
      { id: 'c2', name: 'Games', order: 1, createdAt: 20 },
    ]);
    await db.folders.bulkAdd([
      { id: 'f1', name: 'Favs', categoryId: 'c1', order: 0, createdAt: 11 },
      { id: 'f2', name: 'Archive', categoryId: 'c1', order: 1, createdAt: 12 },
      { id: 'f3', name: 'RPG', categoryId: 'c2', order: 0, createdAt: 13 },
      { id: 'f4', name: 'Loose', categoryId: null, order: 1, createdAt: 14 },
    ]);
    const items: Item[] = [
      makeWork('100', { note: 'great work', addedAt: 100 }),
      makeImage('100', 2, { isUgoira: true, note: 'page 2', addedAt: 200 }),
      makeUser('50', { note: 'fav artist', addedAt: 300 }),
    ];
    await db.items.bulkAdd(items);
    await db.folderItems.bulkAdd([
      { folderId: 'f1', itemKey: 'work:100', addedAt: 105 },
      { folderId: 'f2', itemKey: 'work:100', addedAt: 106 },
      { folderId: 'f3', itemKey: 'image:100:2', addedAt: 200 },
      { folderId: UNSORTED_FOLDER_ID, itemKey: 'user:50', addedAt: 300 },
    ]);
    const follows: Follow[] = [
      {
        userId: '50',
        followedAt: 400,
        lastCheckedAt: 500,
        lastSeenWorkId: '100',
        snapshot: { name: 'User 50', avatarUrl: 'https://a', fetchedAt: 400 },
      },
    ];
    await db.follows.bulkAdd(follows);

    const thumbBytes1 = new Uint8Array([1, 2, 3, 4]);
    const thumbBytes2 = new Uint8Array([9, 8, 7, 6]);
    await db.thumbs.bulkAdd([
      {
        itemKey: 'work:100',
        blob: new Blob([thumbBytes1], { type: 'image/webp' }),
        mime: 'image/webp',
        savedAt: 1000,
      },
      {
        itemKey: 'image:100:2',
        blob: new Blob([thumbBytes2], { type: 'image/jpeg' }),
        mime: 'image/jpeg',
        savedAt: 1001,
      },
    ]);

    const origCounts = await countLibrary(db);
    expect(origCounts).toEqual({
      items: 3,
      categories: 2,
      folders: 4, // excludes Unsorted
      follows: 1,
      thumbs: 2,
    });

    const exported = await buildExport(db, { type: 'all' });
    const exportedThumbs = await collectThumbs(db, exported);
    const zipBlob = await packZip(exported, exportedThumbs);
    const parsed = await readBackupFile(zipBlob);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(countFile(parsed.data)).toEqual(origCounts);

    // Seed a DIFFERENT non-empty library
    const targetDb = await openFreshDb('PixStashTarget');
    try {
      await targetDb.categories.add({
        id: 'old-cat',
        name: 'Old',
        order: 0,
        createdAt: 1,
      });
      await targetDb.folders.add({
        id: 'old-f',
        name: 'OldFolder',
        categoryId: 'old-cat',
        order: 0,
        createdAt: 1,
      });
      await targetDb.items.add(makeWork('999'));
      await targetDb.folderItems.add({
        folderId: 'old-f',
        itemKey: 'work:999',
        addedAt: 1,
      });
      await targetDb.follows.add({
        userId: '999',
        followedAt: 1,
        snapshot: { name: 'Old', avatarUrl: '', fetchedAt: 1 },
      });
      await targetDb.thumbs.add({
        itemKey: 'work:999',
        blob: new Blob(['old']),
        mime: 'image/png',
        savedAt: 1,
      });

      const summary = await replaceLibrary(targetDb, parsed.data, {
        writeThumbs: true,
        now: () => 5000,
      });
      expect(summary.counts).toEqual(origCounts);

      const byId = <T extends { id: string }>(arr: T[]) =>
        [...arr].sort((a, b) => a.id.localeCompare(b.id));
      const byKey = <T extends { key: string }>(arr: T[]) =>
        [...arr].sort((a, b) => a.key.localeCompare(b.key));
      const byFi = (arr: { folderId: string; itemKey: string; addedAt: number }[]) =>
        [...arr].sort((a, b) =>
          `${a.folderId}:${a.itemKey}`.localeCompare(`${b.folderId}:${b.itemKey}`),
        );
      const byFollow = (arr: Follow[]) =>
        [...arr].sort((a, b) => a.userId.localeCompare(b.userId));

      expect(byId(await targetDb.categories.toArray())).toEqual(
        byId(await db.categories.toArray()),
      );
      expect(byId(await targetDb.folders.toArray())).toEqual(
        byId(await db.folders.toArray()),
      );
      expect(byKey(await targetDb.items.toArray())).toEqual(
        byKey(await db.items.toArray()),
      );
      expect(byFi(await targetDb.folderItems.toArray())).toEqual(
        byFi(await db.folderItems.toArray()),
      );
      expect(byFollow(await targetDb.follows.toArray())).toEqual(
        byFollow(await db.follows.toArray()),
      );

      // Compare thumbs by key, mime, and bytes
      const targetThumbs = (await targetDb.thumbs.toArray()).sort((a, b) =>
        a.itemKey.localeCompare(b.itemKey),
      );
      const origThumbs = (await db.thumbs.toArray()).sort((a, b) =>
        a.itemKey.localeCompare(b.itemKey),
      );
      expect(targetThumbs.length).toBe(origThumbs.length);
      for (let i = 0; i < origThumbs.length; i += 1) {
        expect(targetThumbs[i]!.itemKey).toBe(origThumbs[i]!.itemKey);
        expect(targetThumbs[i]!.mime).toBe(origThumbs[i]!.mime);
        expect(
          new Uint8Array(await targetThumbs[i]!.blob.arrayBuffer()),
        ).toEqual(new Uint8Array(await origThumbs[i]!.blob.arrayBuffer()));
      }

      // writeThumbs: false clears thumbs table
      const noThumbsSummary = await replaceLibrary(targetDb, parsed.data, {
        writeThumbs: false,
      });
      expect(noThumbsSummary.counts).toEqual({ ...origCounts, thumbs: 0 });
      expect(await targetDb.thumbs.count()).toBe(0);
    } finally {
      await targetDb.delete();
    }
  });

  it('adds built-in unsorted folder if missing from file', async () => {
    const data = toBackupData({
      scope: { type: 'all' },
      folders: [{ id: 'f1', name: 'Only', categoryId: null, order: 1, createdAt: 1 }],
    });
    const summary = await replaceLibrary(db, data, {
      writeThumbs: false,
      now: () => 1234,
    });
    expect(summary.counts.folders).toBe(1);
    expect(await db.folders.get(UNSORTED_FOLDER_ID)).toEqual({
      id: UNSORTED_FOLDER_ID,
      name: '',
      categoryId: null,
      order: 0,
      createdAt: 1234,
    });
  });

  it('rejects category or folder scope files', async () => {
    const catData = toBackupData({
      scope: { type: 'category' },
      categories: [{ id: 'c1', name: 'Cat', order: 0, createdAt: 1 }],
    });
    const folderData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'f1', name: 'Fol', categoryId: null, order: 0, createdAt: 1 }],
    });

    await expect(
      replaceLibrary(db, catData, { writeThumbs: false }),
    ).rejects.toThrow('wrongScope');
    await expect(
      replaceLibrary(db, folderData, { writeThumbs: false }),
    ).rejects.toThrow('wrongScope');
  });

  it('normalizes legacy files where an item is in both Unsorted and another folder', async () => {
    const data = toBackupData({
      scope: { type: 'all' },
      folders: [
        { id: UNSORTED_FOLDER_ID, name: '', categoryId: null, order: 0, createdAt: 1 },
        { id: 'f1', name: 'Favs', categoryId: null, order: 1, createdAt: 2 },
      ],
      items: [makeWork('1'), makeWork('2')],
      folderItems: [
        { folderId: UNSORTED_FOLDER_ID, itemKey: 'work:1', addedAt: 10 },
        { folderId: 'f1', itemKey: 'work:1', addedAt: 11 },
        { folderId: UNSORTED_FOLDER_ID, itemKey: 'work:2', addedAt: 12 },
      ],
    });

    const summary = await replaceLibrary(db, data, { writeThumbs: false });
    expect(summary.counts).toEqual({
      items: 2,
      categories: 0,
      folders: 1,
      follows: 0,
      thumbs: 0,
    });

    const w1 = await db.folderItems.where('itemKey').equals('work:1').toArray();
    expect(w1.map((m) => m.folderId)).toEqual(['f1']);
    const w2 = await db.folderItems.where('itemKey').equals('work:2').toArray();
    expect(w2.map((m) => m.folderId)).toEqual([UNSORTED_FOLDER_ID]);
  });

  it('files orphan items with no memberships into Unsorted on replace import', async () => {
    const data = toBackupData({
      scope: { type: 'all' },
      folders: [
        { id: UNSORTED_FOLDER_ID, name: '', categoryId: null, order: 0, createdAt: 1 },
      ],
      items: [makeWork('1')],
      folderItems: [],
    });

    await replaceLibrary(db, data, { writeThumbs: false });

    const w1 = await db.folderItems.where('itemKey').equals('work:1').toArray();
    expect(w1.map((m) => m.folderId)).toEqual([UNSORTED_FOLDER_ID]);
  });
});

describe('Part unit (previewPartImport, importPart)', () => {
  it('rejects scope all', async () => {
    const allData = toBackupData({ scope: { type: 'all' } });
    await expect(previewPartImport(db, allData)).rejects.toThrow('wrongScope');
    await expect(
      importPart(db, allData, 'Name', { writeThumbs: false }),
    ).rejects.toThrow('wrongScope');
  });

  it('imports a category with its folders and memberships, handles conflicts case-insensitively', async () => {
    await db.categories.add({
      id: 'existing-c',
      name: 'Existing',
      order: 4,
      createdAt: 1,
    });

    const catData = toBackupData({
      scope: { type: 'category' },
      categories: [{ id: 'fc1', name: 'Anime', order: 0, createdAt: 10 }],
      folders: [
        { id: 'ff1', name: 'Favs', categoryId: 'fc1', order: 5, createdAt: 11 },
        { id: 'ff2', name: 'favs', categoryId: 'fc1', order: 9, createdAt: 12 },
      ],
      items: [makeWork('1'), makeWork('2')],
      folderItems: [
        { folderId: 'ff1', itemKey: 'work:1', addedAt: 100 },
        { folderId: 'ff2', itemKey: 'work:2', addedAt: 200 },
      ],
    });

    const preview1 = await previewPartImport(db, catData);
    expect(preview1).toEqual({
      kind: 'category',
      name: 'Anime',
      conflict: false,
      suggestedName: 'Anime',
      takenNames: ['existing'],
      folders: 2,
      items: { total: 2, new: 2, existing: 0 },
      memberships: 2,
      thumbs: 0,
      invalid: 0,
    });

    const res1 = await importPart(db, catData, 'Anime', {
      writeThumbs: false,
      now: () => 5000,
    });
    expect(res1).toEqual({
      ok: true,
      kind: 'category',
      name: 'Anime',
      foldersAdded: 2,
      itemsAdded: 2,
      itemsExisting: 0,
      membershipsAdded: 2,
      thumbsWritten: 0,
      changedKeys: ['work:1', 'work:2'],
    });

    const cats = (await db.categories.toArray()).sort((a, b) => a.order - b.order);
    expect(cats.map((c) => ({ name: c.name, order: c.order }))).toEqual([
      { name: 'Existing', order: 4 },
      { name: 'Anime', order: 5 },
    ]);
    const newCat = cats[1]!;
    expect(newCat.id).not.toBe('fc1');
    expect(newCat.createdAt).toBe(5000);

    const catFolders = (await db.folders.where('categoryId').equals(newCat.id).toArray()).sort(
      (a, b) => a.order - b.order,
    );
    expect(catFolders.map((f) => ({ name: f.name, order: f.order, createdAt: f.createdAt }))).toEqual([
      { name: 'Favs', order: 0, createdAt: 11 },
      { name: 'favs (2)', order: 1, createdAt: 12 },
    ]);

    // Now re-preview same category -> conflict!
    const preview2 = await previewPartImport(db, catData);
    expect(preview2.conflict).toBe(true);
    expect(preview2.suggestedName).toBe('Anime (2)');
    expect(preview2.takenNames).toContain('anime');

    // Attempt import with conflicting name (case-insensitive) -> duplicateName, writes nothing
    const dup = await importPart(db, catData, '  ANIME  ', { writeThumbs: false });
    expect(dup).toEqual({ ok: false, error: 'duplicateName' });
    expect(await db.categories.count()).toBe(2);

    // Import with suggested new name -> ok
    const res2 = await importPart(db, catData, 'Anime (2)', {
      writeThumbs: false,
      now: () => 6000,
    });
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.name).toBe('Anime (2)');
      expect(res2.itemsAdded).toBe(0);
      expect(res2.itemsExisting).toBe(2);
      expect(res2.membershipsAdded).toBe(2);
    }
    expect(await db.categories.count()).toBe(3);
  });

  it('imports a folder under categoryId null, conflicts only with no-category folders, ignores Unsorted', async () => {
    // Rename Unsorted to 'Inbox' - must NEVER count as taken
    await db.folders.update(UNSORTED_FOLDER_ID, { name: 'Inbox' });
    await db.categories.add({ id: 'c1', name: 'Cat1', order: 0, createdAt: 1 });
    await db.folders.bulkAdd([
      // Same name inside a category -> should NOT conflict
      { id: 'in-cat', name: 'Favs', categoryId: 'c1', order: 0, createdAt: 1 },
      // No-category folder -> SHOULD conflict
      { id: 'no-cat', name: 'Loose', categoryId: null, order: 3, createdAt: 1 },
    ]);

    // 1. Folder named 'Favs' -> no conflict because existing 'Favs' is inside a category
    const favsData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'ff1', name: 'Favs', categoryId: null, order: 0, createdAt: 10 }],
    });
    const prevFavs = await previewPartImport(db, favsData);
    expect(prevFavs.conflict).toBe(false);
    expect(prevFavs.suggestedName).toBe('Favs');
    expect(prevFavs.takenNames).toEqual(['loose']); // 'inbox' (unsorted) and 'favs' (in c1) excluded

    const resFavs = await importPart(db, favsData, 'Favs', {
      writeThumbs: false,
      now: () => 2000,
    });
    expect(resFavs.ok).toBe(true);
    const createdFavs = (await db.folders.toArray()).find(
      (f) => f.categoryId === null && f.name === 'Favs',
    );
    expect(createdFavs).toBeDefined();
    expect(createdFavs?.order).toBe(4);
    expect(createdFavs?.createdAt).toBe(2000);

    // 2. Folder named 'Inbox' (same as renamed Unsorted) -> no conflict
    const inboxData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'ff2', name: 'Inbox', categoryId: null, order: 0, createdAt: 10 }],
    });
    const prevInbox = await previewPartImport(db, inboxData);
    expect(prevInbox.conflict).toBe(false);
    const resInbox = await importPart(db, inboxData, 'Inbox', {
      writeThumbs: false,
    });
    expect(resInbox.ok).toBe(true);

    // 3. Folder named 'loose' -> conflicts with no-category 'Loose'
    const looseData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'ff3', name: 'loose', categoryId: null, order: 0, createdAt: 10 }],
    });
    const prevLoose = await previewPartImport(db, looseData);
    expect(prevLoose.conflict).toBe(true);
    expect(prevLoose.suggestedName).toBe('loose (2)');
    expect(
      await importPart(db, looseData, 'LOOSE', { writeThumbs: false }),
    ).toEqual({ ok: false, error: 'duplicateName' });
  });

  it('leaves existing items untouched, adds memberships, writes thumbs only for new items, returns changedKeys', async () => {
    const existingWork = makeWork('1', {
      addedAt: 500,
      note: 'keep my note',
      snapshot: makeWorkSnapshot({ title: 'Original Title' }),
    });
    await db.items.add(existingWork);

    const thumbs = new Map<string, ThumbEntry>([
      ['work:1', { blob: new Blob(['old-thumb']), mime: 'image/webp' }],
      ['work:2', { blob: new Blob(['new-thumb']), mime: 'image/jpeg' }],
    ]);
    const folderData = toBackupData(
      {
        scope: { type: 'folder' },
        folders: [{ id: 'ff1', name: 'Pack', categoryId: null, order: 0, createdAt: 10 }],
        items: [
          makeWork('1', {
            addedAt: 9999,
            note: 'file note',
            snapshot: makeWorkSnapshot({ title: 'File Title' }),
          }),
          makeWork('2', { addedAt: 800, note: 'brand new' }),
        ],
        folderItems: [
          { folderId: 'ff1', itemKey: 'work:1', addedAt: 700 },
          { folderId: 'ff1', itemKey: 'work:2', addedAt: 800 },
        ],
      },
      thumbs,
    );

    const preview = await previewPartImport(db, folderData);
    expect(preview.items).toEqual({ total: 2, new: 1, existing: 1 });
    expect(preview.memberships).toBe(2);
    expect(preview.thumbs).toBe(1); // only work:2 is new

    const res = await importPart(db, folderData, 'Pack', {
      writeThumbs: true,
      now: () => 4000,
    });
    expect(res).toEqual({
      ok: true,
      kind: 'folder',
      name: 'Pack',
      foldersAdded: 1,
      itemsAdded: 1,
      itemsExisting: 1,
      membershipsAdded: 2,
      thumbsWritten: 1,
      changedKeys: ['work:2'],
    });

    // Existing item completely untouched
    expect(await db.items.get('work:1')).toEqual(existingWork);
    // New item added
    expect((await db.items.get('work:2'))?.note).toBe('brand new');
    // Both items are members of the new folder
    const packFolder = (await db.folders.toArray()).find((f) => f.name === 'Pack')!;
    const members = await db.folderItems
      .where('folderId')
      .equals(packFolder.id)
      .toArray();
    expect(members.map((m) => m.itemKey).sort()).toEqual(['work:1', 'work:2']);

    // Thumb written ONLY for new item work:2
    expect(await db.thumbs.get('work:1')).toBeUndefined();
    const t2 = await db.thumbs.get('work:2');
    expect(t2?.mime).toBe('image/jpeg');
    expect(t2?.savedAt).toBe(4000);
  });

  it('rejects emptyName and nameTooLong without writing anything', async () => {
    const folderData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'ff1', name: 'Pack', categoryId: null, order: 0, createdAt: 10 }],
      items: [makeWork('1')],
      folderItems: [{ folderId: 'ff1', itemKey: 'work:1', addedAt: 100 }],
    });

    expect(
      await importPart(db, folderData, '   ', { writeThumbs: false }),
    ).toEqual({ ok: false, error: 'emptyName' });
    expect(
      await importPart(db, folderData, 'a'.repeat(101), { writeThumbs: false }),
    ).toEqual({ ok: false, error: 'nameTooLong' });

    expect(await db.items.count()).toBe(0);
    expect(await db.folders.count()).toBe(1); // only unsorted
    expect(await db.folderItems.count()).toBe(0);
  });

  it('importing the same folder file twice with a new name creates two folders and no duplicate items', async () => {
    const folderData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'ff1', name: 'Pack', categoryId: null, order: 0, createdAt: 10 }],
      items: [makeWork('1'), makeWork('2')],
      folderItems: [
        { folderId: 'ff1', itemKey: 'work:1', addedAt: 100 },
        { folderId: 'ff1', itemKey: 'work:2', addedAt: 200 },
      ],
    });

    const first = await importPart(db, folderData, 'Pack', {
      writeThumbs: false,
    });
    expect(first.ok).toBe(true);

    const second = await importPart(db, folderData, 'Pack (2)', {
      writeThumbs: false,
    });
    expect(second).toEqual({
      ok: true,
      kind: 'folder',
      name: 'Pack (2)',
      foldersAdded: 1,
      itemsAdded: 0,
      itemsExisting: 2,
      membershipsAdded: 2,
      thumbsWritten: 0,
      changedKeys: [],
    });

    expect(await db.items.count()).toBe(2);
    const userFolders = (await db.folders.toArray()).filter(
      (f) => f.id !== UNSORTED_FOLDER_ID,
    );
    expect(userFolders.map((f) => f.name).sort()).toEqual(['Pack', 'Pack (2)']);
    expect(await db.folderItems.count()).toBe(4);
  });

  it('drops Unsorted when an existing Unsorted item is imported into a new folder', async () => {
    await db.items.add(makeWork('1'));
    await db.folderItems.add({
      folderId: UNSORTED_FOLDER_ID,
      itemKey: 'work:1',
      addedAt: 100,
    });

    const folderData = toBackupData({
      scope: { type: 'folder' },
      folders: [{ id: 'ff1', name: 'Imported', categoryId: null, order: 0, createdAt: 10 }],
      items: [makeWork('1')],
      folderItems: [{ folderId: 'ff1', itemKey: 'work:1', addedAt: 200 }],
    });

    const res = await importPart(db, folderData, 'Imported', {
      writeThumbs: false,
    });
    expect(res.ok).toBe(true);

    const importedFolder = (await db.folders.toArray()).find(
      (f) => f.name === 'Imported',
    )!;
    const memberships = await db.folderItems
      .where('itemKey')
      .equals('work:1')
      .toArray();
    expect(memberships.map((m) => m.folderId)).toEqual([importedFolder.id]);
  });
});
