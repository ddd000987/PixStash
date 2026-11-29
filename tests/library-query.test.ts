import { describe, expect, it } from 'vitest';
import {
  buildMembershipIndex,
  collectAuthors,
  collectTags,
  DEFAULT_FILTERS,
  hasActiveFilters,
  itemKind,
  queryItems,
  type Filters,
} from '../src/lib/library/query';
import type {
  FolderItem,
  ImageItem,
  Item,
  UserItem,
  WorkItem,
  WorkSnapshot,
} from '../src/lib/types';

function makeWorkSnap(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    title: 'Sample Work',
    userId: '100',
    userName: 'Alice',
    tags: ['landscape', 'sky'],
    xRestrict: 0,
    aiType: 1,
    illustType: 0,
    pageCount: 1,
    width: 1000,
    height: 1000,
    createDate: '2024-05-01T10:00:00+09:00',
    thumbUrl: 'https://i.pximg.net/thumb.jpg',
    fetchedAt: 1000,
    ...overrides,
  };
}

function makeWork(
  id: string,
  addedAt: number,
  snap: Partial<WorkSnapshot> = {},
  note?: string,
): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt,
    note,
    snapshot: makeWorkSnap(snap),
  };
}

function makeImage(
  id: string,
  page: number,
  addedAt: number,
  isUgoira = false,
  snap: Partial<WorkSnapshot> = {},
  note?: string,
): ImageItem {
  return {
    key: `image:${id}:${page}`,
    type: 'image',
    pixivId: id,
    page,
    isUgoira,
    addedAt,
    note,
    snapshot: makeWorkSnap({ pageCount: 5, ...snap }),
  };
}

function makeUser(
  id: string,
  addedAt: number,
  name: string,
  comment?: string,
  note?: string,
  fetchedAt = 1000,
): UserItem {
  return {
    key: `user:${id}`,
    type: 'user',
    pixivId: id,
    addedAt,
    note,
    snapshot: {
      name,
      avatarUrl: 'https://i.pximg.net/avatar.jpg',
      comment,
      fetchedAt,
    },
  };
}

describe('itemKind', () => {
  it('classifies items into disjoint kinds', () => {
    expect(itemKind(makeUser('1', 1, 'Alice'))).toBe('user');
    expect(itemKind(makeWork('1', 1, { illustType: 0 }))).toBe('work');
    expect(itemKind(makeWork('2', 1, { illustType: 1 }))).toBe('work');
    expect(itemKind(makeWork('3', 1, { illustType: 2 }))).toBe('ugoira');
    expect(itemKind(makeImage('4', 0, 1, false))).toBe('image');
    expect(itemKind(makeImage('5', 0, 1, true))).toBe('ugoira');
  });
});

describe('queryItems', () => {
  const work1 = makeWork(
    '1',
    100,
    {
      title: 'Blue Sky',
      userId: '10',
      userName: 'Alice',
      tags: ['sky', 'clouds'],
      xRestrict: 0,
      aiType: 1,
      createDate: '2024-01-10T00:00:00Z',
    },
    'favorite piece',
  );
  const workUgoira = makeWork('2', 200, {
    title: 'Dancing Cat',
    userId: '20',
    userName: 'Bob',
    tags: ['cat', 'animation'],
    illustType: 2,
    aiType: 2,
    xRestrict: 1,
    createDate: '2024-03-01T00:00:00Z',
  });
  const image1 = makeImage('3', 2, 300, false, {
    title: 'Ｆｕｌｌｗｉｄｔｈ　Ｔｅｓｔ',
    userId: '10',
    userName: 'Alice',
    tags: ['sky', 'portrait'],
    xRestrict: 2,
    aiType: 1,
    createDate: '', // missing createDate (partial)
  });
  const user1 = makeUser('10', 400, 'Alice', 'Draws skies', 'great artist');

  const allItems: Item[] = [work1, workUgoira, image1, user1];
  const folderItems: FolderItem[] = [
    { folderId: 'f1', itemKey: work1.key, addedAt: 900 },
    { folderId: 'f1', itemKey: image1.key, addedAt: 500 },
    { folderId: 'f2', itemKey: user1.key, addedAt: 600 },
  ];
  const index = buildMembershipIndex(folderItems);

  it('filters by view (all, users, works, images, folder)', () => {
    expect(
      queryItems(allItems, index, { kind: 'all' }, DEFAULT_FILTERS, 'addedDesc').map(
        (i) => i.key,
      ),
    ).toEqual([user1.key, image1.key, workUgoira.key, work1.key]);

    expect(
      queryItems(allItems, index, { kind: 'users' }, DEFAULT_FILTERS, 'addedDesc').map(
        (i) => i.key,
      ),
    ).toEqual([user1.key]);

    expect(
      queryItems(allItems, index, { kind: 'works' }, DEFAULT_FILTERS, 'addedDesc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key, work1.key]);

    expect(
      queryItems(allItems, index, { kind: 'images' }, DEFAULT_FILTERS, 'addedDesc').map(
        (i) => i.key,
      ),
    ).toEqual([image1.key]);

    // Folder view sorts by membership addedAt, not item addedAt.
    expect(
      queryItems(
        allItems,
        index,
        { kind: 'folder', id: 'f1' },
        DEFAULT_FILTERS,
        'addedDesc',
      ).map((i) => i.key),
    ).toEqual([work1.key, image1.key]);

    expect(
      queryItems(
        allItems,
        index,
        { kind: 'folder', id: 'f1' },
        DEFAULT_FILTERS,
        'addedAsc',
      ).map((i) => i.key),
    ).toEqual([image1.key, work1.key]);

    expect(
      queryItems(
        allItems,
        index,
        { kind: 'folder', id: 'empty' },
        DEFAULT_FILTERS,
        'addedDesc',
      ),
    ).toEqual([]);

    // Subscription view filters by its folderId in the provided index.
    expect(
      queryItems(
        allItems,
        index,
        { kind: 'subscription', id: 'sub1', folderId: 'f1' },
        DEFAULT_FILTERS,
        'addedDesc',
      ).map((i) => i.key),
    ).toEqual([work1.key, image1.key]);

    expect(
      queryItems(
        allItems,
        index,
        { kind: 'subscription', id: 'sub1', folderId: 'missing' },
        DEFAULT_FILTERS,
        'addedDesc',
      ),
    ).toEqual([]);
  });

  it('filters by kind, AI, R-18, author, and tags', () => {
    const f = (patch: Partial<Filters>): Filters => ({
      ...DEFAULT_FILTERS,
      ...patch,
    });

    expect(
      queryItems(allItems, index, { kind: 'all' }, f({ kinds: ['ugoira'] }), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key]);

    // AI: users never match 'only' and always pass 'exclude'
    expect(
      queryItems(allItems, index, { kind: 'all' }, f({ ai: 'only' }), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key]);
    expect(
      queryItems(allItems, index, { kind: 'all' }, f({ ai: 'exclude' }), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([work1.key, image1.key, user1.key]);

    // R-18: users never match 'only' and always pass 'exclude'
    expect(
      queryItems(allItems, index, { kind: 'all' }, f({ r18: 'only' }), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key, image1.key]);
    expect(
      queryItems(allItems, index, { kind: 'all' }, f({ r18: 'exclude' }), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([work1.key, user1.key]);

    // Author matches both work/image snapshot.userId and user pixivId
    expect(
      queryItems(allItems, index, { kind: 'all' }, f({ authorId: '10' }), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([work1.key, image1.key, user1.key]);

    // Tags: all must match; users excluded
    expect(
      queryItems(
        allItems,
        index,
        { kind: 'all' },
        f({ tags: ['sky', 'clouds'] }),
        'addedAsc',
      ).map((i) => i.key),
    ).toEqual([work1.key]);
  });

  it('performs NFKC + case-insensitive multi-term text search across fields', () => {
    const f = (text: string): Filters => ({ ...DEFAULT_FILTERS, text });

    // Fullwidth normalization
    expect(
      queryItems(allItems, index, { kind: 'all' }, f('fullwidth test'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([image1.key]);

    // Term across title + note
    expect(
      queryItems(allItems, index, { kind: 'all' }, f('blue favorite'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([work1.key]);

    // User comment + note
    expect(
      queryItems(allItems, index, { kind: 'all' }, f('skies artist'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([user1.key]);

    // Tag match
    expect(
      queryItems(allItems, index, { kind: 'all' }, f('animation bob'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key]);
  });

  it('sorts by createdDate with missing dates always last and key tie-break', () => {
    expect(
      queryItems(allItems, index, { kind: 'all' }, DEFAULT_FILTERS, 'createdDesc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key, work1.key, image1.key, user1.key]);

    expect(
      queryItems(allItems, index, { kind: 'all' }, DEFAULT_FILTERS, 'createdAsc').map(
        (i) => i.key,
      ),
    ).toEqual([work1.key, workUgoira.key, image1.key, user1.key]);
  });

  it('collects tags and authors', () => {
    expect(collectTags(allItems)).toEqual([
      { tag: 'sky', count: 2 },
      { tag: 'animation', count: 1 },
      { tag: 'cat', count: 1 },
      { tag: 'clouds', count: 1 },
      { tag: 'portrait', count: 1 },
    ]);

    const older = makeWork('10', 100, {
      userId: '99',
      userName: 'OldName',
      fetchedAt: 1000,
    });
    const newer = makeWork('11', 200, {
      userId: '99',
      userName: 'NewName',
      fetchedAt: 2000,
    });
    const emptyNewest = makeWork('12', 300, {
      userId: '99',
      userName: '',
      fetchedAt: 3000,
    });
    const authors = collectAuthors([older, newer, emptyNewest]);
    expect(authors).toEqual([{ userId: '99', name: 'NewName', count: 3 }]);
  });

  it('detects active filters', () => {
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, text: '   ' })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, text: 'a' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, ai: 'only' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, deleted: 'only' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, deleted: 'hide' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, ratings: [0] })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, ratings: [3, 5] })).toBe(true);
  });

  it('filters by rating (empty, not rated [0], and multiple stars [3, 5])', () => {
    const unrated: WorkItem = { ...work1 };
    const rated3: WorkItem = { ...workUgoira, rating: 3 };
    const rated5: ImageItem = { ...image1, rating: 5 };
    const rated2: UserItem = { ...user1, rating: 2 };
    const items: Item[] = [unrated, rated3, rated5, rated2];
    const f = (ratings: Filters['ratings']): Filters => ({
      ...DEFAULT_FILTERS,
      ratings,
    });

    expect(
      queryItems(items, index, { kind: 'all' }, f([]), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([unrated.key, rated3.key, rated5.key, rated2.key]);

    expect(
      queryItems(items, index, { kind: 'all' }, f([0]), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([unrated.key]);

    expect(
      queryItems(items, index, { kind: 'all' }, f([3, 5]), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([rated3.key, rated5.key]);
  });

  it('filters by deleted status (any, only, hide)', () => {
    const goneWork: WorkItem = { ...work1, goneAt: 5000 };
    const goneImage: ImageItem = { ...image1, goneAt: 6000 };
    const items: Item[] = [goneWork, workUgoira, goneImage, user1];
    const f = (deleted: Filters['deleted']): Filters => ({
      ...DEFAULT_FILTERS,
      deleted,
    });

    expect(
      queryItems(items, index, { kind: 'all' }, f('any'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([goneWork.key, workUgoira.key, goneImage.key, user1.key]);

    expect(
      queryItems(items, index, { kind: 'all' }, f('only'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([goneWork.key, goneImage.key]);

    expect(
      queryItems(items, index, { kind: 'all' }, f('hide'), 'addedAsc').map(
        (i) => i.key,
      ),
    ).toEqual([workUgoira.key, user1.key]);
  });

  it('queries 10,000 items well under 50 ms', () => {
    const many: Item[] = [];
    for (let i = 0; i < 10_000; i++) {
      many.push(
        makeWork(String(i), i, {
          title: `Artwork ${i}`,
          userId: String(i % 200),
          userName: `Artist ${i % 200}`,
          tags: ['tagA', `tag${i % 50}`],
          xRestrict: i % 10 === 0 ? 1 : 0,
          aiType: i % 7 === 0 ? 2 : 1,
          createDate: `2024-01-01T00:00:${String(i % 60).padStart(2, '0')}Z`,
        }),
      );
    }
    const emptyIndex = buildMembershipIndex([]);

    // Warm up JIT
    queryItems(many, emptyIndex, { kind: 'all' }, DEFAULT_FILTERS, 'addedDesc');

    const start = performance.now();
    const res = queryItems(
      many,
      emptyIndex,
      { kind: 'all' },
      { ...DEFAULT_FILTERS, r18: 'exclude', tags: ['tagA'] },
      'addedDesc',
    );
    const elapsed = performance.now() - start;

    expect(res.length).toBe(9000);
    expect(elapsed).toBeLessThan(50);
  });
});
