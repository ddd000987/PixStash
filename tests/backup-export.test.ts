import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildExport,
  collectArchiveThumbs,
  collectThumbs,
  exportFileName,
} from '../src/lib/backup/export';
import { EXPORT_FORMAT, EXPORT_VERSION } from '../src/lib/backup/types';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import {
  UNSORTED_FOLDER_ID,
  type Item,
  type PixivBookmark,
  type WorkSnapshot,
} from '../src/lib/types';

function makeWorkSnapshot(title: string): WorkSnapshot {
  return {
    title,
    userId: '10',
    userName: 'Author',
    tags: ['art'],
    xRestrict: 0,
    aiType: 1,
    illustType: 0,
    pageCount: 2,
    width: 800,
    height: 600,
    createDate: '2026-11-25T00:00:00Z',
    thumbUrl: 'https://i.pximg.net/test.jpg',
    fetchedAt: 100,
  };
}

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashExportTest_${Date.now()}_${seq}`);
  await db.open();
  await ensureUnsortedFolder(db);

  await db.categories.bulkAdd([
    { id: 'cat-b', name: 'B', order: 2, createdAt: 20 },
    { id: 'cat-a', name: 'A', order: 1, createdAt: 10 },
  ]);

  await db.folders.bulkAdd([
    { id: 'f-b1', name: 'B1', categoryId: 'cat-b', order: 1, createdAt: 30 },
    { id: 'f-a2', name: 'A2', categoryId: 'cat-a', order: 2, createdAt: 20 },
    { id: 'f-a1', name: 'A1', categoryId: 'cat-a', order: 1, createdAt: 10 },
    { id: 'f-root', name: 'Root', categoryId: null, order: 1, createdAt: 5 },
  ]);

  const items: Item[] = [
    {
      key: 'work:20',
      type: 'work',
      pixivId: '20',
      addedAt: 200,
      snapshot: makeWorkSnapshot('W20'),
    },
    {
      key: 'work:10',
      type: 'work',
      pixivId: '10',
      addedAt: 100,
      snapshot: makeWorkSnapshot('W10'),
    },
    {
      key: 'image:10:0',
      type: 'image',
      pixivId: '10',
      page: 0,
      isUgoira: false,
      addedAt: 100,
      snapshot: makeWorkSnapshot('W10'),
    },
  ];
  await db.items.bulkAdd(items);

  await db.folderItems.bulkAdd([
    { folderId: 'f-b1', itemKey: 'work:20', addedAt: 500 },
    { folderId: 'f-a1', itemKey: 'work:10', addedAt: 300 },
    { folderId: 'f-a1', itemKey: 'image:10:0', addedAt: 250 },
    { folderId: UNSORTED_FOLDER_ID, itemKey: 'work:10', addedAt: 100 },
  ]);

  await db.thumbs.bulkAdd([
    {
      itemKey: 'work:10',
      blob: new Blob(['t10'], { type: 'image/webp' }),
      mime: 'image/webp',
      savedAt: 1000,
    },
    {
      itemKey: 'work:20',
      blob: new Blob(['t20'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      savedAt: 1000,
    },
  ]);
});

afterEach(async () => {
  await db.delete();
});

describe('buildExport', () => {
  const fixedNow = new Date('2026-11-26T08:05:00.000Z');

  it('exports all records in deterministic order', async () => {
    const file = await buildExport(db, { type: 'all' }, fixedNow);
    expect(file.format).toBe(EXPORT_FORMAT);
    expect(file.version).toBe(2);
    expect(file.version).toBe(EXPORT_VERSION);
    expect(file.exportedAt).toBe('2026-11-26T08:05:00.000Z');
    expect(file.scope).toEqual({ type: 'all' });

    expect(file.categories.map((c) => c.id)).toEqual(['cat-a', 'cat-b']);
    expect(file.folders.map((f) => f.id)).toEqual([
      UNSORTED_FOLDER_ID,
      'f-root',
      'f-a1',
      'f-a2',
      'f-b1',
    ]);
    expect(file.items.map((i) => i.key)).toEqual([
      'image:10:0',
      'work:10',
      'work:20',
    ]);
    expect(
      file.folderItems.map((fi) => `${fi.folderId}/${fi.itemKey}`),
    ).toEqual([
      'f-a1/image:10:0',
      'f-a1/work:10',
      'f-b1/work:20',
      'unsorted/work:10',
    ]);
  });

  it('exports category scope with its folders, items, and memberships', async () => {
    const file = await buildExport(
      db,
      { type: 'category', categoryId: 'cat-a' },
      fixedNow,
    );
    expect(file.scope).toEqual({ type: 'category' });
    expect(file.categories.map((c) => c.id)).toEqual(['cat-a']);
    expect(file.folders.map((f) => f.id)).toEqual(['f-a1', 'f-a2']);
    expect(file.items.map((i) => i.key)).toEqual(['image:10:0', 'work:10']);
    expect(
      file.folderItems.map((fi) => `${fi.folderId}/${fi.itemKey}`),
    ).toEqual(['f-a1/image:10:0', 'f-a1/work:10']);
  });

  it('exports folder scope with categoryId null and no categories', async () => {
    const file = await buildExport(
      db,
      { type: 'folder', folderId: 'f-a1' },
      fixedNow,
    );
    expect(file.scope).toEqual({ type: 'folder' });
    expect(file.categories).toEqual([]);
    expect(file.folders).toEqual([
      { id: 'f-a1', name: 'A1', categoryId: null, order: 1, createdAt: 10 },
    ]);
    expect(file.items.map((i) => i.key)).toEqual(['image:10:0', 'work:10']);
    expect(
      file.folderItems.map((fi) => `${fi.folderId}/${fi.itemKey}`),
    ).toEqual(['f-a1/image:10:0', 'f-a1/work:10']);
  });

  it('throws on unknown categoryId, unknown folderId, or unsorted folderId', async () => {
    await expect(
      buildExport(db, { type: 'category', categoryId: 'no-such-cat' }),
    ).rejects.toThrow('unknownCategory');
    await expect(
      buildExport(db, { type: 'folder', folderId: 'no-such-folder' }),
    ).rejects.toThrow('unknownFolder');
    await expect(
      buildExport(db, { type: 'folder', folderId: UNSORTED_FOLDER_ID }),
    ).rejects.toThrow('unknownFolder');
  });

  it('excludes pixivBookmarks by default and includes it only for all scope with option', async () => {
    const bookmarks: PixivBookmark[] = [
      {
        illustId: '200',
        bookmarkId: '9',
        private: false,
        snapshot: makeWorkSnapshot('B200'),
        firstSeenAt: 100,
        lastSeenAt: 200,
      },
      {
        illustId: '100',
        bookmarkId: '100',
        private: true,
        snapshot: makeWorkSnapshot('B100'),
        firstSeenAt: 100,
        lastSeenAt: 300,
        deletedAt: 250,
      },
      {
        illustId: '150',
        bookmarkId: '100',
        private: false,
        snapshot: makeWorkSnapshot('B150'),
        firstSeenAt: 100,
        lastSeenAt: 250,
      },
    ];
    await db.pixivBookmarks.bulkAdd(bookmarks);

    // Default: excluded
    const defaultExport = await buildExport(db, { type: 'all' }, fixedNow);
    expect(defaultExport.pixivBookmarks).toBeUndefined();

    // Included for all scope with option: sorted by bookmarkId numeric desc then illustId asc
    const withArchive = await buildExport(db, { type: 'all' }, fixedNow, {
      includePixivBookmarks: true,
      pixivOwnerUserId: '777',
    });
    expect(withArchive.pixivBookmarks?.ownerUserId).toBe('777');
    expect(withArchive.pixivBookmarks?.records.map((r) => r.illustId)).toEqual([
      '100',
      '150',
      '200',
    ]);

    // ownerUserId defaults to null
    const withNullOwner = await buildExport(db, { type: 'all' }, fixedNow, {
      includePixivBookmarks: true,
    });
    expect(withNullOwner.pixivBookmarks?.ownerUserId).toBeNull();

    // Ignored for category and folder scopes even when option is true
    const catExport = await buildExport(
      db,
      { type: 'category', categoryId: 'cat-a' },
      fixedNow,
      { includePixivBookmarks: true, pixivOwnerUserId: '777' },
    );
    expect(catExport.pixivBookmarks).toBeUndefined();

    const folderExport = await buildExport(
      db,
      { type: 'folder', folderId: 'f-a1' },
      fixedNow,
      { includePixivBookmarks: true, pixivOwnerUserId: '777' },
    );
    expect(folderExport.pixivBookmarks).toBeUndefined();
  });
});

describe('collectArchiveThumbs', () => {
  it('collects archive thumbs only when pixivBookmarks are present in the export file', async () => {
    await db.pixivBookmarks.add({
      illustId: '500',
      bookmarkId: '10',
      private: false,
      snapshot: makeWorkSnapshot('B500'),
      firstSeenAt: 10,
      lastSeenAt: 20,
    });
    await db.pixivBookmarkThumbs.bulkAdd([
      {
        illustId: '500',
        blob: new Blob(['a500'], { type: 'image/webp' }),
        mime: 'image/webp',
        savedAt: 100,
      },
      {
        illustId: '999',
        blob: new Blob(['orphan'], { type: 'image/jpeg' }),
        mime: 'image/jpeg',
        savedAt: 100,
      },
    ]);

    const withoutArchive = await buildExport(db, { type: 'all' });
    expect((await collectArchiveThumbs(db, withoutArchive)).size).toBe(0);

    const withArchive = await buildExport(db, { type: 'all' }, new Date(), {
      includePixivBookmarks: true,
    });
    const thumbs = await collectArchiveThumbs(db, withArchive);
    expect([...thumbs.keys()]).toEqual(['500']);
    expect(thumbs.get('500')?.mime).toBe('image/webp');
  });
});

describe('collectThumbs', () => {
  it('collects only thumbnails belonging to exported items', async () => {
    const file = await buildExport(db, {
      type: 'folder',
      folderId: 'f-a1',
    });
    const thumbs = await collectThumbs(db, file);
    expect([...thumbs.keys()]).toEqual(['work:10']);
    expect(thumbs.get('work:10')?.mime).toBe('image/webp');
  });
});

describe('exportFileName', () => {
  it('formats local date and time with zero padding', () => {
    const localDate = new Date(2026, 0, 5, 7, 9, 0);
    expect(exportFileName(localDate, 'json')).toBe('pixstash-20260105-0709.json');
    expect(exportFileName(localDate, 'zip')).toBe('pixstash-20260105-0709.zip');
  });
});
