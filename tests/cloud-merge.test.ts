import { describe, expect, it } from 'vitest';
import {
  EMPTY_CONTENT,
  alignIds,
  contentEquals,
  isEmptyContent,
  mergeContent,
  mergeRecord,
  normalizeContent,
  stableStringify,
  type SyncContent,
} from '../src/lib/cloud/merge';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type UserItem,
  type WorkItem,
} from '../src/lib/types';

function makeCategory(overrides: Partial<Category> & { id: string; name: string }): Category {
  return {
    order: 0,
    createdAt: 1000,
    ...overrides,
  };
}

function makeFolder(overrides: Partial<Folder> & { id: string; name: string }): Folder {
  return {
    categoryId: null,
    order: 0,
    createdAt: 1000,
    ...overrides,
  };
}

function makeUserItem(id: string, overrides: Partial<UserItem> = {}): UserItem {
  return {
    key: `user:${id}`,
    type: 'user',
    pixivId: id,
    addedAt: 1000,
    snapshot: {
      name: `User ${id}`,
      avatarUrl: `https://i.pximg.net/user/${id}.jpg`,
      fetchedAt: 1000,
    },
    ...overrides,
  };
}

function makeWorkItem(id: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt: 1000,
    snapshot: {
      title: `Work ${id}`,
      userId: '1',
      userName: 'Author',
      tags: ['tag1', 'tag2'],
      xRestrict: 0,
      aiType: 1,
      illustType: 0,
      pageCount: 1,
      width: 800,
      height: 600,
      createDate: '2026-01-01T00:00:00Z',
      thumbUrl: `https://i.pximg.net/c/250x250_80_a2/img-master/img/${id}_p0.jpg`,
      fetchedAt: 1000,
    },
    ...overrides,
  };
}

function makeMembership(folderId: string, itemKey: string, addedAt = 1000): FolderItem {
  return { folderId, itemKey, addedAt };
}

function makeContent(partial: Partial<SyncContent> = {}): SyncContent {
  return {
    categories: [],
    folders: [],
    items: [],
    folderItems: [],
    publications: [],
    subscriptions: [],
    ...partial,
  };
}

describe('stableStringify', () => {
  it('is independent of object key order, including nested objects', () => {
    const a = { b: 1, a: { z: true, y: 'ok' } };
    const b = { a: { y: 'ok', z: true }, b: 1 };
    expect(stableStringify(a)).toBe(stableStringify(b));
  });

  it('drops undefined fields', () => {
    const withUndefined = { id: 'c1', name: 'Art', note: undefined };
    const withoutUndefined = { id: 'c1', name: 'Art' };
    expect(stableStringify(withUndefined)).toBe(stableStringify(withoutUndefined));
  });

  it('preserves array order', () => {
    expect(stableStringify([1, 2, 3])).not.toBe(stableStringify([3, 2, 1]));
    expect(stableStringify({ tags: ['a', 'b'] })).not.toBe(stableStringify({ tags: ['b', 'a'] }));
  });
});

describe('normalizeContent and contentEquals', () => {
  it('treats the same content in a different order as equal', () => {
    const cat1 = makeCategory({ id: 'cat-1', name: 'One', order: 1 });
    const cat2 = makeCategory({ id: 'cat-2', name: 'Two', order: 2 });
    const f1 = makeFolder({ id: 'f-1', name: 'Folder 1', categoryId: 'cat-1' });
    const f2 = makeFolder({ id: 'f-2', name: 'Folder 2', categoryId: 'cat-2' });
    const i1 = makeUserItem('10');
    const i2 = makeWorkItem('20');
    const m1 = makeMembership('f-1', i1.key);
    const m2 = makeMembership('f-2', i2.key);

    const a = makeContent({
      categories: [cat2, cat1],
      folders: [f2, f1],
      items: [i2, i1],
      folderItems: [m2, m1],
    });
    const b = makeContent({
      categories: [cat1, cat2],
      folders: [f1, f2],
      items: [i1, i2],
      folderItems: [m1, m2],
    });

    expect(contentEquals(a, b)).toBe(true);

    const norm = normalizeContent(a);
    expect(norm.categories.map((c) => c.id)).toEqual(['cat-1', 'cat-2']);
    expect(norm.folders.map((f) => f.id)).toEqual(['f-1', 'f-2']);
    expect(norm.items.map((i) => i.key)).toEqual(['user:10', 'work:20']);
    expect(norm.folderItems.map((fi) => `${fi.folderId}:${fi.itemKey}`)).toEqual([
      'f-1:user:10',
      'f-2:work:20',
    ]);
  });

  it('treats different content as not equal', () => {
    const a = makeContent({ categories: [makeCategory({ id: 'cat-1', name: 'One' })] });
    const b = makeContent({ categories: [makeCategory({ id: 'cat-1', name: 'Renamed' })] });
    expect(contentEquals(a, b)).toBe(false);
  });
});

describe('isEmptyContent', () => {
  it('returns true when content has only the Unsorted folder', () => {
    const onlyUnsorted = makeContent({
      folders: [makeFolder({ id: UNSORTED_FOLDER_ID, name: '' })],
    });
    expect(isEmptyContent(onlyUnsorted)).toBe(true);
    expect(isEmptyContent(EMPTY_CONTENT)).toBe(true);
  });

  it('returns false when content has an item', () => {
    const withItem = makeContent({
      folders: [makeFolder({ id: UNSORTED_FOLDER_ID, name: '' })],
      items: [makeUserItem('1')],
    });
    expect(isEmptyContent(withItem)).toBe(false);
  });

  it('returns false when content has a category', () => {
    const withCategory = makeContent({
      categories: [makeCategory({ id: 'c1', name: 'Favorites' })],
      folders: [makeFolder({ id: UNSORTED_FOLDER_ID, name: '' })],
    });
    expect(isEmptyContent(withCategory)).toBe(false);
  });

  it('returns false when content has a non-Unsorted folder', () => {
    const withFolder = makeContent({
      folders: [
        makeFolder({ id: UNSORTED_FOLDER_ID, name: '' }),
        makeFolder({ id: 'f1', name: 'Custom' }),
      ],
    });
    expect(isEmptyContent(withFolder)).toBe(false);
  });
});

describe('mergeRecord', () => {
  it('keeps unchanged record as is', () => {
    const base = makeCategory({ id: 'c1', name: 'Art', order: 1 });
    expect(mergeRecord(base, { ...base }, { ...base })).toEqual(base);
  });

  it('takes local when changed locally only', () => {
    const base = makeCategory({ id: 'c1', name: 'Art', order: 1 });
    const local = { ...base, name: 'Illustrations' };
    const remote = { ...base };
    expect(mergeRecord(base, local, remote)).toEqual(local);
  });

  it('takes remote when changed remotely only', () => {
    const base = makeCategory({ id: 'c1', name: 'Art', order: 1 });
    const local = { ...base };
    const remote = { ...base, order: 5 };
    expect(mergeRecord(base, local, remote)).toEqual(remote);
  });

  it('keeps both changes when different fields changed on each side', () => {
    const base = makeCategory({ id: 'c1', name: 'Art', order: 1 });
    const local = { ...base, name: 'Illustrations' };
    const remote = { ...base, order: 5 };
    expect(mergeRecord(base, local, remote)).toEqual({
      ...base,
      name: 'Illustrations',
      order: 5,
    });
  });

  it('lets local win when the same field changed on both sides', () => {
    const base = makeCategory({ id: 'c1', name: 'Art', order: 1 });
    const local = { ...base, name: 'Local Name' };
    const remote = { ...base, name: 'Remote Name' };
    expect(mergeRecord(base, local, remote)).toEqual({ ...base, name: 'Local Name' });
  });

  it('keeps record added on one side only', () => {
    const rec = makeCategory({ id: 'c1', name: 'New' });
    expect(mergeRecord(undefined, rec, undefined)).toEqual(rec);
    expect(mergeRecord(undefined, undefined, rec)).toEqual(rec);
  });

  it('merges fields when added on both sides, with local winning conflicts', () => {
    const local = makeUserItem('1', { note: 'local note', addedAt: 2000 });
    const remote = makeUserItem('1', { note: 'remote note', needsRefresh: true, addedAt: 2000 });
    expect(mergeRecord(undefined, local, remote)).toEqual({
      ...local,
      note: 'local note',
      needsRefresh: true,
    });
  });

  it('deletes when deleted locally and unchanged remotely', () => {
    const base = makeCategory({ id: 'c1', name: 'Art' });
    expect(mergeRecord(base, undefined, { ...base })).toBeUndefined();
  });

  it('keeps remote when deleted locally and changed remotely', () => {
    const base = makeCategory({ id: 'c1', name: 'Art' });
    const remote = { ...base, name: 'Updated Remote' };
    expect(mergeRecord(base, undefined, remote)).toEqual(remote);
  });

  it('keeps local when deleted remotely and changed locally', () => {
    const base = makeCategory({ id: 'c1', name: 'Art' });
    const local = { ...base, name: 'Updated Local' };
    expect(mergeRecord(base, local, undefined)).toEqual(local);
  });

  it('deletes when deleted on both sides', () => {
    const base = makeCategory({ id: 'c1', name: 'Art' });
    expect(mergeRecord(base, undefined, undefined)).toBeUndefined();
  });

  it('removes a field deleted locally while unchanged remotely', () => {
    const base = makeUserItem('1', { note: 'old note' });
    const local: UserItem = { ...base };
    delete local.note;
    const remote = { ...base, addedAt: 2000 };

    const merged = mergeRecord(base, local, remote);
    expect(merged).toBeDefined();
    expect('note' in merged!).toBe(false);
    expect(merged!.addedAt).toBe(2000);
  });

  it('removes a field deleted locally when remote is completely unchanged', () => {
    const base = makeUserItem('1', { note: 'old note' });
    const local: UserItem = { ...base };
    delete local.note;
    const remote = { ...base };

    const merged = mergeRecord(base, local, remote);
    expect(merged).toBeDefined();
    expect('note' in merged!).toBe(false);
  });
});

describe('mergeContent', () => {
  it('merges categories, folders, items, and memberships independently and normalizes the result', () => {
    const catA = makeCategory({ id: 'cat-a', name: 'A' });
    const catB = makeCategory({ id: 'cat-b', name: 'B' });
    const folder1 = makeFolder({ id: 'f-1', name: 'F1', categoryId: 'cat-a' });
    const folder2 = makeFolder({ id: 'f-2', name: 'F2', categoryId: 'cat-b' });
    const item1 = makeUserItem('1');
    const item2 = makeWorkItem('2');

    const base = makeContent({
      categories: [catA],
      folders: [folder1],
      items: [item1],
      folderItems: [makeMembership('f-1', item1.key)],
    });
    const local = makeContent({
      categories: [catA, catB],
      folders: [folder1],
      items: [item1, item2],
      folderItems: [makeMembership('f-1', item1.key), makeMembership('f-1', item2.key)],
    });
    const remote = makeContent({
      categories: [{ ...catA, name: 'A renamed' }],
      folders: [folder1, folder2],
      items: [item1],
      folderItems: [makeMembership('f-1', item1.key), makeMembership('f-2', item1.key)],
    });

    const merged = mergeContent(base, local, remote);
    expect(merged.categories).toEqual([{ ...catA, name: 'A renamed' }, catB]);
    expect(merged.folders).toEqual([folder1, folder2]);
    expect(merged.items).toEqual([item1, item2]);
    expect(merged.folderItems).toEqual([
      makeMembership('f-1', item1.key),
      makeMembership('f-1', item2.key),
      makeMembership('f-2', item1.key),
    ]);
    expect(contentEquals(merged, normalizeContent(merged))).toBe(true);
  });

  it('sets folder categoryId to null when its category was deleted', () => {
    const cat = makeCategory({ id: 'cat-1', name: 'Temp' });
    const folder = makeFolder({ id: 'f-1', name: 'Orphan', categoryId: 'cat-1' });

    const base = makeContent({ categories: [cat], folders: [folder] });
    const local = makeContent({ categories: [], folders: [folder] });
    const remote = makeContent({ categories: [cat], folders: [folder] });

    const merged = mergeContent(base, local, remote);
    expect(merged.categories).toEqual([]);
    expect(merged.folders).toEqual([{ ...folder, categoryId: null }]);
  });

  it('drops memberships whose folder or item is gone', () => {
    const f1 = makeFolder({ id: 'f-1', name: 'F1' });
    const f2 = makeFolder({ id: 'f-2', name: 'F2' });
    const i1 = makeUserItem('1');
    const i2 = makeUserItem('2');

    const base = makeContent({
      folders: [f1, f2],
      items: [i1, i2],
      folderItems: [makeMembership('f-1', i1.key), makeMembership('f-2', i2.key)],
    });
    // Local deletes f1 and adds a membership to f2 for i1
    const local = makeContent({
      folders: [f2],
      items: [i1, i2],
      folderItems: [
        makeMembership('f-1', i1.key),
        makeMembership('f-2', i2.key),
        makeMembership('f-2', i1.key),
      ],
    });
    // Remote deletes i2
    const remote = makeContent({
      folders: [f1, f2],
      items: [i1],
      folderItems: [makeMembership('f-1', i1.key), makeMembership('f-2', i2.key)],
    });

    const merged = mergeContent(base, local, remote);
    expect(merged.folders.map((f) => f.id)).toEqual(['f-2']);
    expect(merged.items.map((i) => i.key)).toEqual([i1.key]);
    expect(merged.folderItems).toEqual([makeMembership('f-2', i1.key)]);
  });
});

describe('alignIds', () => {
  it('remaps publication source ids to the aligned category and folder ids', () => {
    const local = makeContent({
      categories: [makeCategory({ id: 'loc-cat', name: 'Art' })],
      folders: [makeFolder({ id: 'loc-f', name: 'Favorites', categoryId: null })],
    });
    const pub = {
      name: 'x',
      includeNotes: false,
      publishedAt: 1,
      updatedAt: 1,
      contentHash: 'h',
    };
    const remote = makeContent({
      categories: [makeCategory({ id: 'rem-cat', name: 'art' })],
      folders: [makeFolder({ id: 'rem-f', name: 'Favorites', categoryId: null })],
      publications: [
        { ...pub, id: 'p1', kind: 'category', sourceId: 'rem-cat' },
        { ...pub, id: 'p2', kind: 'folder', sourceId: 'rem-f' },
        { ...pub, id: 'p3', kind: 'folder', sourceId: 'other' },
      ],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.publications!.map((p) => p.sourceId)).toEqual([
      'loc-cat',
      'loc-f',
      'other',
    ]);
  });

  it('aligns same-named category (case/whitespace-insensitive) and updates folder categoryIds', () => {
    const local = makeContent({
      categories: [makeCategory({ id: 'loc-cat', name: 'Favorites' })],
    });
    const remote = makeContent({
      categories: [makeCategory({ id: 'rem-cat', name: '  favorites  ' })],
      folders: [makeFolder({ id: 'rem-f', name: 'Sketches', categoryId: 'rem-cat' })],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.categories[0]!.id).toBe('loc-cat');
    expect(aligned.folders[0]!.categoryId).toBe('loc-cat');
  });

  it('aligns same-named folder in the same aligned category and updates memberships', () => {
    const item = makeUserItem('1');
    const local = makeContent({
      categories: [makeCategory({ id: 'loc-cat', name: 'Art' })],
      folders: [makeFolder({ id: 'loc-f', name: 'Landscapes', categoryId: 'loc-cat' })],
    });
    const remote = makeContent({
      categories: [makeCategory({ id: 'rem-cat', name: 'art' })],
      folders: [makeFolder({ id: 'rem-f', name: '  LANDSCAPES ', categoryId: 'rem-cat' })],
      items: [item],
      folderItems: [makeMembership('rem-f', item.key)],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.folders[0]!.id).toBe('loc-f');
    expect(aligned.folders[0]!.categoryId).toBe('loc-cat');
    expect(aligned.folderItems[0]!.folderId).toBe('loc-f');
  });

  it('does not align a folder with the same name in a different category', () => {
    const local = makeContent({
      categories: [makeCategory({ id: 'loc-cat-1', name: 'Cat 1' })],
      folders: [makeFolder({ id: 'loc-f', name: 'Shared Name', categoryId: 'loc-cat-1' })],
    });
    const remote = makeContent({
      categories: [makeCategory({ id: 'rem-cat-2', name: 'Cat 2' })],
      folders: [makeFolder({ id: 'rem-f', name: 'Shared Name', categoryId: 'rem-cat-2' })],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.folders[0]!.id).toBe('rem-f');
    expect(aligned.folders[0]!.categoryId).toBe('rem-cat-2');
  });

  it('never remaps Unsorted', () => {
    const local = makeContent({
      folders: [
        makeFolder({ id: UNSORTED_FOLDER_ID, name: 'Inbox' }),
        makeFolder({ id: 'loc-f', name: 'Inbox' }),
      ],
    });
    const remote = makeContent({
      folders: [makeFolder({ id: UNSORTED_FOLDER_ID, name: 'Inbox' })],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.folders[0]!.id).toBe(UNSORTED_FOLDER_ID);
  });

  it('leaves records untouched when their id already exists locally', () => {
    const local = makeContent({
      categories: [
        makeCategory({ id: 'shared-cat', name: 'Local Name' }),
        makeCategory({ id: 'other-cat', name: 'Remote Name' }),
      ],
      folders: [
        makeFolder({ id: 'shared-f', name: 'Local Folder' }),
        makeFolder({ id: 'other-f', name: 'Remote Folder' }),
      ],
    });
    const remote = makeContent({
      categories: [makeCategory({ id: 'shared-cat', name: 'Remote Name' })],
      folders: [makeFolder({ id: 'shared-f', name: 'Remote Folder' })],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.categories[0]!.id).toBe('shared-cat');
    expect(aligned.folders[0]!.id).toBe('shared-f');
  });

  it('matches each local category at most once', () => {
    const local = makeContent({
      categories: [makeCategory({ id: 'loc-cat', name: 'Dup' })],
    });
    const remote = makeContent({
      categories: [
        makeCategory({ id: 'rem-cat-1', name: 'Dup' }),
        makeCategory({ id: 'rem-cat-2', name: 'dup' }),
      ],
    });

    const aligned = alignIds(local, remote);
    expect(aligned.categories.map((c) => c.id)).toEqual(['loc-cat', 'rem-cat-2']);
  });
});

describe('end-to-end first merge ("Merge both")', () => {
  it('combines two independently built libraries without duplicating same-named folders', () => {
    const itemA = makeUserItem('100');
    const itemB = makeWorkItem('200');
    const itemSharedLocal = makeWorkItem('300', { note: 'local note' });
    const itemSharedRemote = makeWorkItem('300', { note: 'remote note' });

    const local = makeContent({
      categories: [makeCategory({ id: 'l-cat', name: 'Artists', order: 0 })],
      folders: [
        makeFolder({ id: UNSORTED_FOLDER_ID, name: '' }),
        makeFolder({ id: 'l-f1', name: 'Favorites', categoryId: 'l-cat', order: 0 }),
      ],
      items: [itemA, itemSharedLocal],
      folderItems: [
        makeMembership('l-f1', itemA.key),
        makeMembership('l-f1', itemSharedLocal.key),
      ],
    });

    const remote = makeContent({
      categories: [makeCategory({ id: 'r-cat', name: '  artists ', order: 0 })],
      folders: [
        makeFolder({ id: UNSORTED_FOLDER_ID, name: '' }),
        makeFolder({ id: 'r-f1', name: 'favorites', categoryId: 'r-cat', order: 0 }),
        makeFolder({ id: 'r-f2', name: 'New Folder', categoryId: 'r-cat', order: 1 }),
      ],
      items: [itemB, itemSharedRemote],
      folderItems: [
        makeMembership('r-f1', itemB.key),
        makeMembership('r-f2', itemSharedRemote.key),
      ],
    });

    const merged = mergeContent(EMPTY_CONTENT, local, alignIds(local, remote));

    expect(merged.categories).toHaveLength(1);
    expect(merged.categories[0]!.id).toBe('l-cat');
    expect(merged.categories[0]!.name).toBe('Artists');

    expect(merged.folders.map((f) => ({ id: f.id, name: f.name, categoryId: f.categoryId }))).toEqual([
      { id: 'l-f1', name: 'Favorites', categoryId: 'l-cat' },
      { id: 'r-f2', name: 'New Folder', categoryId: 'l-cat' },
      { id: UNSORTED_FOLDER_ID, name: '', categoryId: null },
    ]);

    expect(merged.items.map((i) => i.key)).toEqual(['user:100', 'work:200', 'work:300']);
    const mergedShared = merged.items.find((i) => i.key === 'work:300');
    expect(mergedShared?.note).toBe('local note');

    expect(merged.folderItems.map((fi) => `${fi.folderId}:${fi.itemKey}`)).toEqual([
      'l-f1:user:100',
      'l-f1:work:200',
      'l-f1:work:300',
      'r-f2:work:300',
    ]);
  });

  it('merges publications and subscriptions by id and leaves them untouched in alignIds', () => {
    const pubBase = {
      id: 'pub-1',
      kind: 'folder' as const,
      sourceId: 'f-1',
      name: 'Old',
      includeNotes: false,
      publishedAt: 1000,
      updatedAt: 1000,
      contentHash: 'h1',
    };
    const subBase = {
      id: 'sub-1',
      kind: 'category' as const,
      name: 'Sub 1',
      addedAt: 1000,
      order: 0,
    };
    const subAdded = {
      id: 'sub-2',
      kind: 'folder' as const,
      name: 'Sub 2',
      addedAt: 2000,
      order: 1,
      resourceKey: 'rk-2',
    };

    const base = makeContent({
      publications: [pubBase],
      subscriptions: [subBase],
    });
    const local = makeContent({
      publications: [{ ...pubBase, name: 'Local Rename', updatedAt: 2000 }],
      subscriptions: [],
    });
    const remote = makeContent({
      publications: [pubBase],
      subscriptions: [subBase, subAdded],
    });

    expect(isEmptyContent(makeContent({ publications: [pubBase] }))).toBe(false);
    expect(isEmptyContent(makeContent({ subscriptions: [subBase] }))).toBe(false);

    const aligned = alignIds(local, remote);
    expect(aligned.publications).toEqual(remote.publications);
    expect(aligned.subscriptions).toEqual(remote.subscriptions);

    const merged = mergeContent(base, local, remote);
    expect(merged.publications).toEqual([
      { ...pubBase, name: 'Local Rename', updatedAt: 2000 },
    ]);
    // sub-1 was deleted locally and unchanged remotely -> deleted; sub-2 added remotely -> kept.
    expect(merged.subscriptions).toEqual([subAdded]);
  });

  it('normalizeContent defaults missing publications and subscriptions to empty arrays', () => {
    const legacy = {
      categories: [],
      folders: [],
      items: [],
      folderItems: [],
    } as unknown as SyncContent;
    const norm = normalizeContent(legacy);
    expect(norm.publications).toEqual([]);
    expect(norm.subscriptions).toEqual([]);
  });
});
