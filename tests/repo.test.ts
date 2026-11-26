import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import type { NewItem } from '../src/lib/messages';
import {
  createFolder,
  getItemState,
  getStashState,
  listFolders,
  removeItems,
  updateMemberships,
} from '../src/lib/repo';
import { stashItem } from '../src/lib/stash';
import {
  itemKey,
  UNSORTED_FOLDER_ID,
  type WorkSnapshot,
} from '../src/lib/types';

function makeWorkSnapshot(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    title: 'Sample',
    userId: '10',
    userName: 'Author',
    tags: [],
    xRestrict: 0,
    aiType: 1,
    illustType: 0,
    pageCount: 5,
    width: 800,
    height: 600,
    createDate: '2026-11-25T00:00:00Z',
    thumbUrl: 'https://i.pximg.net/c/540x540/100_p0_master1200.jpg',
    fetchedAt: 1000,
    ...overrides,
  };
}

function makeWork(illustId: string, pageCount = 1): NewItem {
  return {
    key: itemKey.work(illustId),
    type: 'work',
    pixivId: illustId,
    snapshot: makeWorkSnapshot({ pageCount }),
  };
}

function makeImage(illustId: string, page: number, pageCount = 5): NewItem {
  return {
    key: itemKey.image(illustId, page),
    type: 'image',
    pixivId: illustId,
    page,
    isUgoira: false,
    snapshot: makeWorkSnapshot({ pageCount }),
  };
}

function makeUser(userId: string): NewItem {
  return {
    key: itemKey.user(userId),
    type: 'user',
    pixivId: userId,
    snapshot: {
      name: `User ${userId}`,
      avatarUrl: '',
      fetchedAt: 1000,
    },
  };
}

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashRepoTest_${Date.now()}_${seq}`);
  await db.open();
  await ensureUnsortedFolder(db);
});

afterEach(async () => {
  await db.delete();
});

describe('getStashState', () => {
  it('returns work and sorted image pages while ignoring user items with colliding ids', async () => {
    await stashItem(db, makeWork('100', 10), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeImage('100', 4, 10), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeImage('100', 1, 8), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeImage('200', 2, 0), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeUser('300'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeUser('100'), [UNSORTED_FOLDER_ID]);

    const res = await getStashState(db, ['100', '200', '300', '999']);
    expect(res).toEqual({
      ok: true,
      states: {
        '100': { work: true, pages: [1, 4], pageCount: 10 },
        '200': { work: false, pages: [2], pageCount: 0 },
      },
    });
  });

  it('caps query at 500 ids', async () => {
    await stashItem(db, makeWork('500', 1), [UNSORTED_FOLDER_ID]);
    const ids = Array.from({ length: 501 }, (_, i) => String(i));
    const res = await getStashState(db, ids);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.states['500']).toBeUndefined();
    }
  });
});

describe('getItemState', () => {
  it('reports non-existent and existing items with folder memberships', async () => {
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: false,
      folderIds: [],
    });

    await db.folders.add({
      id: 'f1',
      name: 'Favs',
      categoryId: null,
      order: 1,
      createdAt: 1,
    });
    await stashItem(db, makeWork('1'), [UNSORTED_FOLDER_ID, 'f1']);

    const state = await getItemState(db, 'work:1');
    expect(state.ok).toBe(true);
    if (state.ok) {
      expect(state.exists).toBe(true);
      expect(state.folderIds.sort()).toEqual(['f1', UNSORTED_FOLDER_ID].sort());
    }
  });
});

describe('listFolders', () => {
  it('returns folders and categories sorted by order', async () => {
    await db.categories.bulkAdd([
      { id: 'c2', name: 'Second', order: 2, createdAt: 1 },
      { id: 'c1', name: 'First', order: 1, createdAt: 1 },
    ]);
    await db.folders.bulkAdd([
      { id: 'f2', name: 'B', categoryId: null, order: 5, createdAt: 1 },
      { id: 'f1', name: 'A', categoryId: null, order: 1, createdAt: 1 },
    ]);

    const res = await listFolders(db);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.categories.map((c) => c.id)).toEqual(['c1', 'c2']);
      expect(res.folders.map((f) => f.id)).toEqual([
        UNSORTED_FOLDER_ID,
        'f1',
        'f2',
      ]);
    }
  });
});

describe('createFolder', () => {
  it('validates empty and overly long names', async () => {
    expect(await createFolder(db, '   ', null)).toEqual({
      ok: false,
      error: 'emptyName',
    });
    expect(await createFolder(db, 'a'.repeat(101), null)).toEqual({
      ok: false,
      error: 'nameTooLong',
    });
  });

  it('rejects unknown category and case-insensitive duplicates in same category', async () => {
    expect(await createFolder(db, 'Test', 'missing-cat')).toEqual({
      ok: false,
      error: 'unknownCategory',
    });

    await db.categories.add({ id: 'cat1', name: 'Cat', order: 0, createdAt: 1 });

    const created = await createFolder(db, '  Landscapes  ', null, 1234);
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.folder.name).toBe('Landscapes');
      expect(created.folder.order).toBe(1);
      expect(created.folder.createdAt).toBe(1234);
    }

    expect(await createFolder(db, 'landscapes', null)).toEqual({
      ok: false,
      error: 'duplicateName',
    });

    // Same name in a different category is allowed.
    const inCat = await createFolder(db, 'Landscapes', 'cat1', 2000);
    expect(inCat.ok).toBe(true);
    if (inCat.ok) {
      expect(inCat.folder.order).toBe(0);
    }
  });
});

describe('updateMemberships', () => {
  it('validates item and folder existence and applies diff', async () => {
    expect(await updateMemberships(db, 'work:missing', [], [])).toEqual({
      ok: false,
      error: 'notFound',
    });

    await stashItem(db, makeWork('10'), [UNSORTED_FOLDER_ID]);
    expect(
      await updateMemberships(db, 'work:10', ['no-such-folder'], []),
    ).toEqual({
      ok: false,
      error: 'unknownFolder',
    });

    const f1 = await createFolder(db, 'F1', null);
    const f2 = await createFolder(db, 'F2', null);
    if (!f1.ok || !f2.ok) throw new Error('expected folders');

    const res = await updateMemberships(
      db,
      'work:10',
      [UNSORTED_FOLDER_ID, f1.folder.id],
      [UNSORTED_FOLDER_ID, f2.folder.id],
    );
    expect(res).toEqual({
      ok: true,
      added: [f1.folder.id],
      removed: [UNSORTED_FOLDER_ID],
    });

    const state = await getItemState(db, 'work:10');
    expect(state).toEqual({
      ok: true,
      exists: true,
      folderIds: [f1.folder.id],
    });
  });
});

describe('removeItems', () => {
  it('removes items, memberships, and thumbs in one transaction', async () => {
    await stashItem(db, makeWork('10'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeWork('20'), [UNSORTED_FOLDER_ID]);
    await db.thumbs.add({
      itemKey: 'work:10',
      blob: new Blob(['x']),
      mime: 'image/jpeg',
      savedAt: 1,
    });

    const res = await removeItems(db, ['work:10', 'work:missing']);
    expect(res).toEqual({ ok: true, removed: 1 });
    expect(await db.items.get('work:10')).toBeUndefined();
    expect(await db.items.get('work:20')).toBeDefined();
    expect(await db.folderItems.where('itemKey').equals('work:10').count()).toBe(
      0,
    );
    expect(await db.thumbs.get('work:10')).toBeUndefined();
  });
});
