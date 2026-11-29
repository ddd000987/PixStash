import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import type { NewItem } from '../src/lib/messages';
import { partialWorkSnapshot } from '../src/lib/pixiv/api';
import { stashItem } from '../src/lib/stash';
import {
  itemKey,
  UNSORTED_FOLDER_ID,
  type WorkSnapshot,
} from '../src/lib/types';

function makeWorkItem(
  illustId: string,
  overrides: Partial<WorkSnapshot> = {},
  needsRefresh?: boolean,
): NewItem {
  return {
    key: itemKey.work(illustId),
    type: 'work',
    pixivId: illustId,
    snapshot: {
      title: `Work ${illustId}`,
      userId: '10',
      userName: 'Author',
      tags: ['tag1'],
      xRestrict: 0,
      aiType: 1,
      illustType: 0,
      pageCount: 1,
      width: 800,
      height: 600,
      createDate: '2026-11-25T00:00:00Z',
      thumbUrl: `https://i.pximg.net/c/540x540/${illustId}_p0_master1200.jpg`,
      fetchedAt: 1000,
      ...overrides,
    },
    ...(needsRefresh ? { needsRefresh: true } : {}),
  };
}

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashTest_${Date.now()}_${seq}`);
  await db.open();
  await ensureUnsortedFolder(db);
});

afterEach(async () => {
  await db.delete();
});

describe('ensureUnsortedFolder', () => {
  it('is idempotent and preserves an existing unsorted folder', async () => {
    const initial = await db.folders.get(UNSORTED_FOLDER_ID);
    expect(initial).toBeDefined();
    expect(initial?.name).toBe('');

    await db.folders.update(UNSORTED_FOLDER_ID, { name: 'Custom Inbox' });
    await ensureUnsortedFolder(db);

    const after = await db.folders.get(UNSORTED_FOLDER_ID);
    expect(after?.name).toBe('Custom Inbox');
    expect(await db.folders.count()).toBe(1);
  });
});

describe('stashItem', () => {
  it('creates a new item and folder membership', async () => {
    const res = await stashItem(
      db,
      makeWorkItem('100'),
      [UNSORTED_FOLDER_ID],
      5000,
    );

    expect(res).toEqual({
      ok: true,
      status: 'created',
      key: 'work:100',
      addedFolderIds: [UNSORTED_FOLDER_ID],
      removedFolderIds: [],
      folderIds: [UNSORTED_FOLDER_ID],
    });

    const stored = await db.items.get('work:100');
    expect(stored?.addedAt).toBe(5000);
    const membership = await db.folderItems.get([
      UNSORTED_FOLDER_ID,
      'work:100',
    ]);
    expect(membership?.addedAt).toBe(5000);
  });

  it('returns existing with empty addedFolderIds when already in folder', async () => {
    await stashItem(db, makeWorkItem('100'), [UNSORTED_FOLDER_ID], 5000);
    const res = await stashItem(
      db,
      makeWorkItem('100', { title: 'Changed Title' }),
      [UNSORTED_FOLDER_ID],
      6000,
    );

    expect(res).toEqual({
      ok: true,
      status: 'existing',
      key: 'work:100',
      addedFolderIds: [],
      removedFolderIds: [],
      folderIds: [UNSORTED_FOLDER_ID],
    });

    const stored = await db.items.get('work:100');
    expect(stored?.type === 'work' && stored.snapshot.title).toBe('Work 100');
    expect(stored?.addedAt).toBe(5000);
  });

  it('moves an existing Unsorted item into a named folder and drops Unsorted', async () => {
    await db.folders.add({
      id: 'favs',
      name: 'Favorites',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });

    await stashItem(db, makeWorkItem('100'), [UNSORTED_FOLDER_ID], 5000);
    const res = await stashItem(
      db,
      makeWorkItem('100'),
      [UNSORTED_FOLDER_ID, 'favs'],
      6000,
    );

    expect(res).toEqual({
      ok: true,
      status: 'existing',
      key: 'work:100',
      addedFolderIds: ['favs'],
      removedFolderIds: [UNSORTED_FOLDER_ID],
      folderIds: ['favs'],
    });
    expect(await db.folderItems.count()).toBe(1);
    expect(
      await db.folderItems.get([UNSORTED_FOLDER_ID, 'work:100']),
    ).toBeUndefined();
  });

  it('does not add Unsorted on direct stash of an item already in another folder', async () => {
    await db.folders.add({
      id: 'favs',
      name: 'Favorites',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });

    await stashItem(db, makeWorkItem('101'), ['favs'], 5000);
    const res = await stashItem(
      db,
      makeWorkItem('101'),
      [UNSORTED_FOLDER_ID],
      6000,
    );

    expect(res).toEqual({
      ok: true,
      status: 'existing',
      key: 'work:101',
      addedFolderIds: [],
      removedFolderIds: [],
      folderIds: ['favs'],
    });
    expect(
      await db.folderItems.get([UNSORTED_FOLDER_ID, 'work:101']),
    ).toBeUndefined();
  });

  it('drops Unsorted when stashing a new item with both Unsorted and another folder', async () => {
    await db.folders.add({
      id: 'favs',
      name: 'Favorites',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });

    const res = await stashItem(
      db,
      makeWorkItem('102'),
      [UNSORTED_FOLDER_ID, 'favs'],
      5000,
    );

    expect(res).toEqual({
      ok: true,
      status: 'created',
      key: 'work:102',
      addedFolderIds: ['favs'],
      removedFolderIds: [],
      folderIds: ['favs'],
    });
    expect(
      await db.folderItems.get([UNSORTED_FOLDER_ID, 'work:102']),
    ).toBeUndefined();
    expect(await db.folderItems.get(['favs', 'work:102'])).toBeDefined();
  });

  it('rejects unknown folders without writing anything', async () => {
    const res = await stashItem(
      db,
      makeWorkItem('200'),
      [UNSORTED_FOLDER_ID, 'does-not-exist'],
      5000,
    );

    expect(res).toEqual({ ok: false, error: 'unknownFolder' });
    expect(await db.items.count()).toBe(0);
    expect(await db.folderItems.count()).toBe(0);
  });

  it('rejects items whose key does not match type/pixivId', async () => {
    const badItem: NewItem = {
      ...makeWorkItem('300'),
      key: 'work:999',
    };
    const res = await stashItem(db, badItem, [UNSORTED_FOLDER_ID], 5000);

    expect(res).toEqual({ ok: false, error: 'invalidItem' });
    expect(await db.items.count()).toBe(0);
  });

  it('replaces snapshot and clears needsRefresh while keeping addedAt and note', async () => {
    const partial: NewItem = {
      key: itemKey.work('400'),
      type: 'work',
      pixivId: '400',
      snapshot: partialWorkSnapshot('400', 1000),
      needsRefresh: true,
      note: 'keep my note',
    };
    await stashItem(db, partial, [UNSORTED_FOLDER_ID], 5000);

    const full = makeWorkItem('400', { title: 'Full Title' });
    const res = await stashItem(db, full, [UNSORTED_FOLDER_ID], 9000);

    expect(res).toEqual({
      ok: true,
      status: 'existing',
      key: 'work:400',
      addedFolderIds: [],
      removedFolderIds: [],
      folderIds: [UNSORTED_FOLDER_ID],
    });

    const stored = await db.items.get('work:400');
    expect(stored?.addedAt).toBe(5000);
    expect(stored?.note).toBe('keep my note');
    expect(stored?.needsRefresh).toBeUndefined();
    expect(stored?.type === 'work' && stored.snapshot.title).toBe('Full Title');
  });

  it('keeps rating when re-stashing an existing item with a full snapshot', async () => {
    const partial: NewItem = {
      key: itemKey.work('401'),
      type: 'work',
      pixivId: '401',
      snapshot: partialWorkSnapshot('401', 1000),
      needsRefresh: true,
    };
    await stashItem(db, partial, [UNSORTED_FOLDER_ID], 5000);
    await db.items.update('work:401', { rating: 4 });

    const full = makeWorkItem('401', { title: 'Full Title' });
    const res = await stashItem(db, full, [UNSORTED_FOLDER_ID], 9000);

    expect(res.ok).toBe(true);
    const stored = await db.items.get('work:401');
    expect(stored?.rating).toBe(4);
    expect(stored?.needsRefresh).toBeUndefined();
    expect(stored?.type === 'work' && stored.snapshot.title).toBe('Full Title');
  });

  it('files a new item into Unsorted when stashed with an empty folder list', async () => {
    const res = await stashItem(db, makeWorkItem('500'), [], 5000);

    expect(res).toEqual({
      ok: true,
      status: 'created',
      key: 'work:500',
      addedFolderIds: [UNSORTED_FOLDER_ID],
      removedFolderIds: [],
      folderIds: [UNSORTED_FOLDER_ID],
    });
    expect(
      await db.folderItems.get([UNSORTED_FOLDER_ID, 'work:500']),
    ).toBeDefined();
  });
});
