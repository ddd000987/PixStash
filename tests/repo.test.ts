import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import type { NewItem } from '../src/lib/messages';
import {
  arrangeFolders,
  batchMemberships,
  createCategory,
  createFolder,
  deleteCategory,
  deleteFolder,
  fileOrphansIntoUnsorted,
  getItemState,
  getStashState,
  listFolders,
  normalizeAllUnsorted,
  removeItems,
  renameCategory,
  renameFolder,
  reorderCategories,
  restoreItems,
  setRating,
  updateMemberships,
  updateNote,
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

    await db.folders.bulkAdd([
      {
        id: 'f1',
        name: 'Favs',
        categoryId: null,
        order: 1,
        createdAt: 1,
      },
      {
        id: 'f2',
        name: 'Archive',
        categoryId: null,
        order: 2,
        createdAt: 1,
      },
    ]);
    await stashItem(db, makeWork('1'), ['f1', 'f2']);

    const state = await getItemState(db, 'work:1');
    expect(state.ok).toBe(true);
    if (state.ok) {
      expect(state.exists).toBe(true);
      expect(state.folderIds.sort()).toEqual(['f1', 'f2']);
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

  it('drops Unsorted when adding another folder, supports undo back to Unsorted, and omits auto-dropped Unsorted from added', async () => {
    const f1 = await createFolder(db, 'F1', null);
    if (!f1.ok) throw new Error('expected folder');

    await stashItem(db, makeWork('11'), [UNSORTED_FOLDER_ID]);

    // Adding f1 drops pre-existing Unsorted and reports it in removed.
    const moved = await updateMemberships(db, 'work:11', [f1.folder.id], []);
    expect(moved).toEqual({
      ok: true,
      added: [f1.folder.id],
      removed: [UNSORTED_FOLDER_ID],
    });
    expect(await getItemState(db, 'work:11')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f1.folder.id],
    });

    // Undo-style call: add Unsorted and remove f1 -> back in Unsorted only.
    const undone = await updateMemberships(
      db,
      'work:11',
      [UNSORTED_FOLDER_ID],
      [f1.folder.id],
    );
    expect(undone).toEqual({
      ok: true,
      added: [UNSORTED_FOLDER_ID],
      removed: [f1.folder.id],
    });
    expect(await getItemState(db, 'work:11')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });

    // Adding both Unsorted and f1 to an item stashed with [] (now in Unsorted) keeps only f1 and drops Unsorted.
    await stashItem(db, makeWork('12'), []);
    const both = await updateMemberships(
      db,
      'work:12',
      [UNSORTED_FOLDER_ID, f1.folder.id],
      [],
    );
    expect(both).toEqual({
      ok: true,
      added: [f1.folder.id],
      // Unsorted rule: item returns to Unsorted
      removed: [UNSORTED_FOLDER_ID],
    });
    expect(await getItemState(db, 'work:12')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f1.folder.id],
    });
  });

  it('returns item to Unsorted when removed from its last folder', async () => {
    const f1 = await createFolder(db, 'F1', null);
    if (!f1.ok) throw new Error('expected folder');

    await stashItem(db, makeWork('13'), [f1.folder.id]);
    const res = await updateMemberships(db, 'work:13', [], [f1.folder.id]);
    expect(res).toEqual({
      ok: true,
      added: [UNSORTED_FOLDER_ID],
      removed: [f1.folder.id],
    });
    expect(await getItemState(db, 'work:13')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
  });

  it('keeps Unsorted-only item in Unsorted with no net change when removing Unsorted', async () => {
    await stashItem(db, makeWork('14'), [UNSORTED_FOLDER_ID]);
    const res = await updateMemberships(
      db,
      'work:14',
      [],
      [UNSORTED_FOLDER_ID],
    );
    expect(res).toEqual({
      ok: true,
      added: [],
      removed: [],
    });
    expect(await getItemState(db, 'work:14')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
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

describe('restoreItems', () => {
  it('puts removed items back with their fields and folders', async () => {
    const f1 = await createFolder(db, 'One', null);
    if (!f1.ok) throw new Error('createFolder failed');
    await stashItem(db, makeWork('10'), [f1.folder.id]);
    await setRating(db, ['work:10'], 4);
    await updateNote(db, 'work:10', 'kept note');
    const item = (await db.items.get('work:10'))!;
    const memberships = await db.folderItems
      .where('itemKey')
      .equals('work:10')
      .toArray();

    await removeItems(db, ['work:10']);
    const res = await restoreItems(db, [item], memberships);

    expect(res.restoredKeys).toEqual(['work:10']);
    expect(await db.items.get('work:10')).toEqual(item);
    const folders = (
      await db.folderItems.where('itemKey').equals('work:10').toArray()
    ).map((m) => m.folderId);
    expect(folders).toEqual([f1.folder.id]);
  });

  it('skips items that exist again and files orphans into Unsorted', async () => {
    const f1 = await createFolder(db, 'Gone soon', null);
    if (!f1.ok) throw new Error('createFolder failed');
    await stashItem(db, makeWork('10'), [f1.folder.id]);
    await stashItem(db, makeWork('20'), [UNSORTED_FOLDER_ID]);
    const item10 = (await db.items.get('work:10'))!;
    const item20 = (await db.items.get('work:20'))!;
    const memberships = await db.folderItems
      .where('itemKey')
      .anyOf(['work:10', 'work:20'])
      .toArray();

    await removeItems(db, ['work:10']);
    await deleteFolder(db, f1.folder.id);
    const res = await restoreItems(db, [item10, item20], memberships);

    expect(res.restoredKeys).toEqual(['work:10']);
    const folders = (
      await db.folderItems.where('itemKey').equals('work:10').toArray()
    ).map((m) => m.folderId);
    expect(folders).toEqual([UNSORTED_FOLDER_ID]);
  });
});

describe('createCategory', () => {
  it('validates empty, overly long, and duplicate names', async () => {
    expect(await createCategory(db, '   ')).toEqual({
      ok: false,
      error: 'emptyName',
    });
    expect(await createCategory(db, 'a'.repeat(101))).toEqual({
      ok: false,
      error: 'nameTooLong',
    });

    const c1 = await createCategory(db, '  Anime  ', 100);
    expect(c1.ok).toBe(true);
    if (c1.ok) {
      expect(c1.category.name).toBe('Anime');
      expect(c1.category.order).toBe(0);
      expect(c1.category.createdAt).toBe(100);
    }

    expect(await createCategory(db, 'anime')).toEqual({
      ok: false,
      error: 'duplicateName',
    });

    const c2 = await createCategory(db, 'Games', 200);
    expect(c2.ok).toBe(true);
    if (c2.ok) {
      expect(c2.category.order).toBe(1);
    }
  });
});

describe('renameCategory', () => {
  it('handles unknown, validation, same-name no-op, duplicates, and case changes', async () => {
    expect(await renameCategory(db, 'missing', 'Valid')).toEqual({
      ok: false,
      error: 'unknownCategory',
    });
    expect(await renameCategory(db, 'missing', '  ')).toEqual({
      ok: false,
      error: 'emptyName',
    });
    expect(await renameCategory(db, 'missing', 'x'.repeat(101))).toEqual({
      ok: false,
      error: 'nameTooLong',
    });

    const c1 = await createCategory(db, 'Alpha');
    const c2 = await createCategory(db, 'Beta');
    if (!c1.ok || !c2.ok) throw new Error('expected categories');

    expect(await renameCategory(db, c1.category.id, 'Alpha')).toEqual({
      ok: true,
    });
    expect(await renameCategory(db, c1.category.id, 'beta')).toEqual({
      ok: false,
      error: 'duplicateName',
    });
    expect(await renameCategory(db, c1.category.id, 'alpha')).toEqual({
      ok: true,
    });
    expect((await db.categories.get(c1.category.id))?.name).toBe('alpha');
  });
});

describe('deleteCategory', () => {
  it('returns unknownCategory for missing id', async () => {
    expect(await deleteCategory(db, 'missing')).toEqual({
      ok: false,
      error: 'unknownCategory',
    });
  });

  it('moves folders to no-category in order and renames on collision', async () => {
    const cat = await createCategory(db, 'Cat');
    if (!cat.ok) throw new Error('expected category');

    const rootA = await createFolder(db, 'Favs', null);
    const rootB = await createFolder(db, 'Favs (2)', null);
    const catF1 = await createFolder(db, 'favs', cat.category.id);
    const catF2 = await createFolder(db, 'Unique', cat.category.id);
    if (!rootA.ok || !rootB.ok || !catF1.ok || !catF2.ok) {
      throw new Error('expected folders');
    }

    const res = await deleteCategory(db, cat.category.id);
    expect(res).toEqual({ ok: true });
    expect(await db.categories.get(cat.category.id)).toBeUndefined();

    const moved1 = await db.folders.get(catF1.folder.id);
    const moved2 = await db.folders.get(catF2.folder.id);
    expect(moved1?.categoryId).toBeNull();
    expect(moved1?.name).toBe('favs (3)');
    expect(moved2?.categoryId).toBeNull();
    expect(moved2?.name).toBe('Unique');
    expect(moved1!.order).toBeGreaterThan(rootB.folder.order);
    expect(moved2!.order).toBe(moved1!.order + 1);
  });
});

describe('reorderCategories', () => {
  it('validates permutations and updates orders', async () => {
    const c1 = await createCategory(db, 'One');
    const c2 = await createCategory(db, 'Two');
    const c3 = await createCategory(db, 'Three');
    if (!c1.ok || !c2.ok || !c3.ok) throw new Error('expected categories');

    expect(await reorderCategories(db, [c1.category.id, c2.category.id])).toEqual(
      { ok: false, error: 'invalidOrder' },
    );
    expect(
      await reorderCategories(db, [
        c1.category.id,
        c1.category.id,
        c3.category.id,
      ]),
    ).toEqual({ ok: false, error: 'invalidOrder' });
    expect(
      await reorderCategories(db, [
        c1.category.id,
        c2.category.id,
        'unknown-cat',
      ]),
    ).toEqual({ ok: false, error: 'invalidOrder' });

    const ok = await reorderCategories(db, [
      c3.category.id,
      c1.category.id,
      c2.category.id,
    ]);
    expect(ok).toEqual({ ok: true });

    const listed = await listFolders(db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.categories.map((c) => c.id)).toEqual([
        c3.category.id,
        c1.category.id,
        c2.category.id,
      ]);
      expect(listed.categories.map((c) => c.order)).toEqual([0, 1, 2]);
    }
  });
});

describe('renameFolder', () => {
  it('validates builtin, unknown, name rules, and duplicates within category', async () => {
    expect(await renameFolder(db, UNSORTED_FOLDER_ID, 'New')).toEqual({
      ok: false,
      error: 'builtinFolder',
    });
    expect(await renameFolder(db, 'missing', 'Valid')).toEqual({
      ok: false,
      error: 'unknownFolder',
    });

    const cat = await createCategory(db, 'Cat');
    if (!cat.ok) throw new Error('expected category');

    const f1 = await createFolder(db, 'One', null);
    const f2 = await createFolder(db, 'Two', null);
    const fCat = await createFolder(db, 'Two', cat.category.id);
    if (!f1.ok || !f2.ok || !fCat.ok) throw new Error('expected folders');

    expect(await renameFolder(db, f1.folder.id, '  ')).toEqual({
      ok: false,
      error: 'emptyName',
    });
    expect(await renameFolder(db, f1.folder.id, 'x'.repeat(101))).toEqual({
      ok: false,
      error: 'nameTooLong',
    });
    expect(await renameFolder(db, f1.folder.id, 'two')).toEqual({
      ok: false,
      error: 'duplicateName',
    });
    expect(await renameFolder(db, f1.folder.id, 'One')).toEqual({ ok: true });
    expect(await renameFolder(db, f1.folder.id, 'Three')).toEqual({ ok: true });
    expect((await db.folders.get(f1.folder.id))?.name).toBe('Three');
  });
});

describe('deleteFolder', () => {
  it('rejects builtin and unknown, deletes folder and memberships while keeping items', async () => {
    expect(await deleteFolder(db, UNSORTED_FOLDER_ID)).toEqual({
      ok: false,
      error: 'builtinFolder',
    });
    expect(await deleteFolder(db, 'missing')).toEqual({
      ok: false,
      error: 'unknownFolder',
    });

    const f = await createFolder(db, 'Temp', null);
    if (!f.ok) throw new Error('expected folder');
    await stashItem(db, makeWork('42'), [f.folder.id]);

    expect(await deleteFolder(db, f.folder.id)).toEqual({ ok: true });
    expect(await db.folders.get(f.folder.id)).toBeUndefined();
    expect(await db.items.get('work:42')).toBeDefined();
    expect(await getItemState(db, 'work:42')).toEqual({
      ok: true,
      exists: true,
      // Unsorted rule: item returns to Unsorted
      folderIds: [UNSORTED_FOLDER_ID],
    });
  });

  it('returns orphaned members to Unsorted while leaving items in other folders untouched', async () => {
    const f1 = await createFolder(db, 'F1', null);
    const f2 = await createFolder(db, 'F2', null);
    if (!f1.ok || !f2.ok) throw new Error('expected folders');

    await stashItem(db, makeWork('1'), [f1.folder.id]);
    await stashItem(db, makeWork('2'), [f1.folder.id, f2.folder.id]);

    expect(await deleteFolder(db, f1.folder.id)).toEqual({ ok: true });
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
    expect(await getItemState(db, 'work:2')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f2.folder.id],
    });
  });
});

describe('arrangeFolders', () => {
  it('validates errors and moves folders between categories with updated order', async () => {
    const c1 = await createCategory(db, 'C1');
    const c2 = await createCategory(db, 'C2');
    if (!c1.ok || !c2.ok) throw new Error('expected categories');

    const rootF = await createFolder(db, 'Root', null);
    const c1A = await createFolder(db, 'A', c1.category.id);
    const c1B = await createFolder(db, 'B', c1.category.id);
    const c2Dup = await createFolder(db, 'a', c2.category.id);
    if (!rootF.ok || !c1A.ok || !c1B.ok || !c2Dup.ok) {
      throw new Error('expected folders');
    }

    expect(await arrangeFolders(db, 'missing-cat', [])).toEqual({
      ok: false,
      error: 'unknownCategory',
    });
    expect(await arrangeFolders(db, null, ['missing-folder'])).toEqual({
      ok: false,
      error: 'unknownFolder',
    });
    expect(
      await arrangeFolders(db, null, [UNSORTED_FOLDER_ID, rootF.folder.id]),
    ).toEqual({ ok: false, error: 'builtinFolder' });
    expect(
      await arrangeFolders(db, c1.category.id, [
        c1A.folder.id,
        c1A.folder.id,
        c1B.folder.id,
      ]),
    ).toEqual({ ok: false, error: 'invalidOrder' });
    expect(await arrangeFolders(db, c1.category.id, [c1A.folder.id])).toEqual({
      ok: false,
      error: 'invalidOrder',
    });
    expect(
      await arrangeFolders(db, c1.category.id, [
        c1A.folder.id,
        c1B.folder.id,
        c2Dup.folder.id,
      ]),
    ).toEqual({ ok: false, error: 'duplicateName' });

    // Move c1B into null category before rootF.
    const moved = await arrangeFolders(db, null, [
      c1B.folder.id,
      rootF.folder.id,
    ]);
    expect(moved).toEqual({ ok: true });

    const updatedB = await db.folders.get(c1B.folder.id);
    const updatedRoot = await db.folders.get(rootF.folder.id);
    const unsorted = await db.folders.get(UNSORTED_FOLDER_ID);
    expect(updatedB?.categoryId).toBeNull();
    expect(updatedB?.order).toBe(1);
    expect(updatedRoot?.order).toBe(2);
    expect(unsorted?.order).toBe(0);
  });
});

describe('batchMemberships', () => {
  it('lets add win when a folder is in both add and remove', async () => {
    const f1 = await createFolder(db, 'F1', null);
    if (!f1.ok) throw new Error('expected folder');
    await stashItem(db, makeWork('1'), [f1.folder.id]);
    await stashItem(db, makeWork('2'), []);

    const res = await batchMemberships(
      db,
      ['work:1', 'work:2'],
      [f1.folder.id],
      [f1.folder.id],
      false,
    );
    // Unsorted rule: item returns to Unsorted
    expect(res).toEqual({ ok: true, added: 1, removed: 1 });
    expect(await getItemState(db, 'work:1')).toMatchObject({
      folderIds: [f1.folder.id],
    });
    expect(await getItemState(db, 'work:2')).toMatchObject({
      folderIds: [f1.folder.id],
    });
  });

  it('validates tooMany and unknownFolder, skips missing items, and supports removeOthers', async () => {
    const tooManyKeys = Array.from({ length: 10_001 }, (_, i) => `work:${i}`);
    expect(await batchMemberships(db, tooManyKeys, [], [], false)).toEqual({
      ok: false,
      error: 'tooMany',
    });

    expect(
      await batchMemberships(db, ['work:1'], ['missing-folder'], [], false),
    ).toEqual({
      ok: false,
      error: 'unknownFolder',
    });

    const f1 = await createFolder(db, 'F1', null);
    const f2 = await createFolder(db, 'F2', null);
    if (!f1.ok || !f2.ok) throw new Error('expected folders');

    await stashItem(db, makeWork('1'), [f1.folder.id]);
    await stashItem(db, makeWork('2'), [UNSORTED_FOLDER_ID]);

    const res1 = await batchMemberships(
      db,
      ['work:1', 'work:1', 'work:2', 'work:missing'],
      [f1.folder.id, f2.folder.id],
      [UNSORTED_FOLDER_ID],
      false,
      5000,
    );
    expect(res1).toEqual({ ok: true, added: 3, removed: 1 });

    // Now work:1 is in [f1, f2], work:2 is in [f1, f2].
    const res2 = await batchMemberships(
      db,
      ['work:1', 'work:2'],
      [f2.folder.id],
      [],
      true,
      6000,
    );
    expect(res2).toEqual({ ok: true, added: 0, removed: 2 });

    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f2.folder.id],
    });
    expect(await getItemState(db, 'work:2')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f2.folder.id],
    });
  });

  it('drops Unsorted and counts auto-removals when adding Unsorted items to another folder', async () => {
    const f1 = await createFolder(db, 'F1', null);
    if (!f1.ok) throw new Error('expected folder');

    await stashItem(db, makeWork('1'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeWork('2'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeWork('3'), []);

    const res = await batchMemberships(
      db,
      ['work:1', 'work:2', 'work:3'],
      [f1.folder.id],
      [],
      false,
    );
    // Unsorted rule: item returns to Unsorted
    expect(res).toEqual({ ok: true, added: 3, removed: 3 });

    for (const key of ['work:1', 'work:2', 'work:3']) {
      expect(await getItemState(db, key)).toEqual({
        ok: true,
        exists: true,
        folderIds: [f1.folder.id],
      });
    }
  });

  it('returns items removed from their last folder to Unsorted and adjusts counts', async () => {
    const f1 = await createFolder(db, 'F1', null);
    const f2 = await createFolder(db, 'F2', null);
    if (!f1.ok || !f2.ok) throw new Error('expected folders');

    await stashItem(db, makeWork('1'), [f1.folder.id]);
    await stashItem(db, makeWork('2'), [f1.folder.id, f2.folder.id]);

    const res = await batchMemberships(
      db,
      ['work:1', 'work:2'],
      [],
      [f1.folder.id],
      false,
    );
    expect(res).toEqual({ ok: true, added: 1, removed: 2 });
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
    expect(await getItemState(db, 'work:2')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f2.folder.id],
    });
  });

  it('keeps Unsorted-only item in Unsorted with zero counts when removing Unsorted', async () => {
    await stashItem(db, makeWork('1'), [UNSORTED_FOLDER_ID]);

    const res = await batchMemberships(
      db,
      ['work:1'],
      [],
      [UNSORTED_FOLDER_ID],
      false,
    );
    expect(res).toEqual({ ok: true, added: 0, removed: 0 });
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
  });
});

describe('normalizeAllUnsorted', () => {
  it('removes Unsorted from items also in another folder while leaving Unsorted-only items untouched', async () => {
    const f1 = await createFolder(db, 'F1', null);
    if (!f1.ok) throw new Error('expected folder');

    await stashItem(db, makeWork('1'), [f1.folder.id]);
    await stashItem(db, makeWork('2'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeWork('3'), [f1.folder.id]);

    // Seed legacy data violating the invariant.
    await db.folderItems.add({
      folderId: UNSORTED_FOLDER_ID,
      itemKey: 'work:1',
      addedAt: 1,
    });
    await db.folderItems.add({
      folderId: UNSORTED_FOLDER_ID,
      itemKey: 'work:3',
      addedAt: 2,
    });

    const affected = await normalizeAllUnsorted(db);
    expect(affected.sort()).toEqual(['work:1', 'work:3']);

    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f1.folder.id],
    });
    expect(await getItemState(db, 'work:2')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
    expect(await getItemState(db, 'work:3')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f1.folder.id],
    });

    // Running again is a no-op.
    expect(await normalizeAllUnsorted(db)).toEqual([]);
  });

  it('files orphan items with no memberships into Unsorted and is idempotent', async () => {
    const orphan = makeWork('99');
    await db.items.add({ ...orphan, addedAt: 1000 });

    const affected = await normalizeAllUnsorted(db, 2000);
    expect(affected).toEqual(['work:99']);
    expect(await getItemState(db, 'work:99')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });

    expect(await normalizeAllUnsorted(db, 3000)).toEqual([]);
  });
});

describe('fileOrphansIntoUnsorted', () => {
  it('ignores keys with no item and keys already in some folder', async () => {
    const f1 = await createFolder(db, 'F1', null);
    if (!f1.ok) throw new Error('expected folder');

    await stashItem(db, makeWork('1'), [f1.folder.id]);
    await stashItem(db, makeWork('2'), [UNSORTED_FOLDER_ID]);
    const orphan = makeWork('3');
    await db.items.add({ ...orphan, addedAt: 1000 });

    const filed = await fileOrphansIntoUnsorted(
      db,
      ['work:missing', 'work:1', 'work:2', 'work:3'],
      5000,
    );
    expect(filed).toEqual(['work:3']);
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [f1.folder.id],
    });
    expect(await getItemState(db, 'work:2')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
    expect(await getItemState(db, 'work:3')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });
    expect(
      await db.folderItems.where('itemKey').equals('work:missing').count(),
    ).toBe(0);
  });
});

describe('updateNote', () => {
  it('validates notFound and noteTooLong, sets trimmed note, and deletes field when empty', async () => {
    expect(await updateNote(db, 'work:missing', 'hi')).toEqual({
      ok: false,
      error: 'notFound',
    });

    await stashItem(db, makeWork('1'), [UNSORTED_FOLDER_ID]);

    expect(await updateNote(db, 'work:1', 'a'.repeat(10_001))).toEqual({
      ok: false,
      error: 'noteTooLong',
    });

    expect(await updateNote(db, 'work:1', '  hello world  ')).toEqual({
      ok: true,
    });
    expect((await db.items.get('work:1'))?.note).toBe('hello world');

    expect(await updateNote(db, 'work:1', '   ')).toEqual({ ok: true });
    const item = await db.items.get('work:1');
    expect(item).toBeDefined();
    expect('note' in item!).toBe(false);
  });
});

describe('setRating', () => {
  it('sets ratings, skips missing and unchanged items, clears with null, and exposes rating in getItemState', async () => {
    await stashItem(db, makeWork('1'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makeWork('2'), [UNSORTED_FOLDER_ID]);

    expect(await setRating(db, [], 4)).toEqual({ changed: 0 });

    // Set rating on work:1 and work:2 while skipping missing key and deduping
    expect(
      await setRating(db, ['work:1', 'work:1', 'work:2', 'work:missing'], 4),
    ).toEqual({ changed: 2 });

    expect((await db.items.get('work:1'))?.rating).toBe(4);
    expect((await db.items.get('work:2'))?.rating).toBe(4);
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
      rating: 4,
    });

    // Setting the same rating again changes 0 items
    expect(await setRating(db, ['work:1', 'work:2'], 4)).toEqual({ changed: 0 });

    // Updating only one item to a new rating changes 1
    expect(await setRating(db, ['work:1'], 5)).toEqual({ changed: 1 });
    expect((await db.items.get('work:1'))?.rating).toBe(5);
    expect((await db.items.get('work:2'))?.rating).toBe(4);

    // Clearing rating deletes the field and skips already-unrated items
    expect(await setRating(db, ['work:1'], null)).toEqual({ changed: 1 });
    const cleared = await db.items.get('work:1');
    expect(cleared).toBeDefined();
    expect('rating' in cleared!).toBe(false);
    expect(await getItemState(db, 'work:1')).toEqual({
      ok: true,
      exists: true,
      folderIds: [UNSORTED_FOLDER_ID],
    });

    // Clearing again changes 0 items
    expect(await setRating(db, ['work:1', 'work:missing'], null)).toEqual({
      changed: 0,
    });
  });
});
