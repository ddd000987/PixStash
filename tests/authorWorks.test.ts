import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addItemsToFolder, MAX_ADD_ITEMS } from '../src/lib/authorWorks';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import {
  AUTHOR_PAGE_SIZE,
  authorPageCount,
  authorPageIds,
  authorTabIds,
  pagerItems,
  parseUserProfileAll,
  parseUserProfileTop,
  parseUserWorks,
  userWorksUrl,
} from '../src/lib/pixiv/userWorks';
import {
  UNSORTED_FOLDER_ID,
  type Item,
  type UserItem,
  type WorkItem,
} from '../src/lib/types';

function makeWork(id: string): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt: 0,
    snapshot: {
      title: `Work ${id}`,
      userId: '10',
      userName: 'Author',
      tags: [],
      xRestrict: 0,
      aiType: 1,
      illustType: 0,
      pageCount: 1,
      width: 800,
      height: 600,
      createDate: '2026-11-25T00:00:00Z',
      thumbUrl: `https://i.pximg.net/${id}.jpg`,
      fetchedAt: 1000,
    },
  };
}

describe('author works parsing', () => {
  it('reads illust and manga ids newest first, accepting [] for none', () => {
    expect(
      parseUserProfileAll({
        illusts: { '9': null, '100': null, '25': null },
        manga: [],
        novels: { '7': null },
      }),
    ).toEqual({ illustIds: ['100', '25', '9'], mangaIds: [] });
  });

  it('throws on a non-object profile body', () => {
    expect(() => parseUserProfileAll(null)).toThrow();
  });

  it('maps works to snapshots and skips masked ones', () => {
    const works = parseUserWorks(
      {
        works: {
          '5': {
            id: '5',
            title: 'Five',
            illustType: 1,
            xRestrict: 1,
            url: 'https://i.pximg.net/c/250x250/5.jpg',
            tags: ['a', 3],
            userId: '10',
            userName: 'Author',
            width: 100,
            height: 200,
            pageCount: 3,
            createDate: '2026-01-01T00:00:00+09:00',
            aiType: 2,
          },
          '6': { id: 6, isMasked: true },
        },
      },
      42,
    );
    expect(Object.keys(works)).toEqual(['5']);
    expect(works['5']).toMatchObject({
      title: 'Five',
      illustType: 1,
      xRestrict: 1,
      tags: ['a'],
      pageCount: 3,
      thumbUrl: 'https://i.pximg.net/c/250x250/5.jpg',
      fetchedAt: 42,
    });
  });

  it('builds the works URL with each id', () => {
    expect(userWorksUrl('10', ['1', '2'])).toBe(
      'https://www.pixiv.net/ajax/user/10/profile/illusts?ids[]=1&ids[]=2&work_category=illustManga&is_first_page=0&lang=en',
    );
  });
});

describe('author tabs and pages', () => {
  const ids = { illustIds: ['30', '10'], mangaIds: ['100', '20'] };

  it('merges illust and manga for All', () => {
    expect(authorTabIds(ids, 'all')).toEqual(['100', '30', '20', '10']);
    expect(authorTabIds(ids, 'illust')).toEqual(['30', '10']);
    expect(authorTabIds(ids, 'manga')).toEqual(['100', '20']);
  });

  it('pages by 48', () => {
    const many = Array.from({ length: 100 }, (_, i) => String(1000 - i));
    expect(authorPageCount(0)).toBe(1);
    expect(authorPageCount(100)).toBe(3);
    expect(authorPageIds(many, 1)).toHaveLength(AUTHOR_PAGE_SIZE);
    expect(authorPageIds(many, 3)).toEqual(['904', '903', '902', '901']);
  });

  it('shows first, last and nearby pages with gaps', () => {
    expect(pagerItems(1, 1)).toEqual([1]);
    expect(pagerItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pagerItems(1, 10)).toEqual([1, 2, 3, null, 10]);
    expect(pagerItems(6, 12)).toEqual([1, null, 4, 5, 6, 7, 8, null, 12]);
    // A gap of one page shows that page instead.
    expect(pagerItems(4, 10)).toEqual([1, 2, 3, 4, 5, 6, null, 10]);
  });
});

describe('addItemsToFolder', () => {
  let db: PixStashDB;
  let seq = 0;

  beforeEach(async () => {
    seq += 1;
    db = new PixStashDB(`PixStashAuthorTest_${Date.now()}_${seq}`);
    await db.open();
    await ensureUnsortedFolder(db);
    await db.folders.add({
      id: 'f1',
      name: 'F1',
      categoryId: null,
      order: 1,
      createdAt: 1,
    });
  });

  afterEach(() => {
    db.close();
  });

  it('creates new items, keeps own ones, adds memberships and drops Unsorted', async () => {
    await db.items.add({ ...makeWork('1'), addedAt: 5, note: 'mine' });
    await db.folderItems.add({
      folderId: UNSORTED_FOLDER_ID,
      itemKey: 'work:1',
      addedAt: 5,
    });
    const user: UserItem = {
      key: 'user:10',
      type: 'user',
      pixivId: '10',
      addedAt: 0,
      snapshot: { name: 'Author', avatarUrl: '', fetchedAt: 1 },
    };

    const res = await addItemsToFolder(
      db,
      'f1',
      [makeWork('1'), { ...makeWork('2'), note: 'x', rating: 3 }, user],
      9000,
    );

    expect(res).toMatchObject({ ok: true, added: 2, existing: 1 });
    expect((await db.items.get('work:1'))?.note).toBe('mine');
    const added = await db.items.get('work:2');
    expect(added).toMatchObject({ addedAt: 9000, snapshot: { title: 'Work 2' } });
    expect(added?.note).toBeUndefined();
    expect(added?.rating).toBeUndefined();
    expect(await db.items.get('user:10')).toBeDefined();
    const rows = await db.folderItems.toArray();
    expect(rows.filter((r) => r.folderId === UNSORTED_FOLDER_ID)).toEqual([]);
    expect(rows.filter((r) => r.folderId === 'f1')).toHaveLength(3);
  });

  it('ignores image items and bad ids, and rejects unknown folders', async () => {
    const bad = [
      { ...makeWork('x'), pixivId: 'abc' },
      { ...makeWork('3'), type: 'image', page: 0, isUgoira: false } as Item,
    ];
    expect(await addItemsToFolder(db, 'f1', bad)).toMatchObject({
      ok: true,
      added: 0,
    });
    expect(await addItemsToFolder(db, 'nope', [makeWork('1')])).toEqual({
      ok: false,
      error: 'unknownFolder',
    });
    const many = Array.from({ length: MAX_ADD_ITEMS + 1 }, (_, i) =>
      makeWork(String(i + 1)),
    );
    expect(await addItemsToFolder(db, 'f1', many)).toEqual({
      ok: false,
      error: 'tooMany',
    });
  });
});

describe("parseUserProfileTop", () => {
  const work = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: "W" + id,
    userId: "10",
    userName: "A",
    url: "https://i.pximg.net/c/250x250_80_a2/" + id + ".jpg",
    tags: [],
    illustType: 0,
    xRestrict: 0,
    aiType: 1,
    pageCount: 1,
    width: 100,
    height: 100,
    isMasked: false,
    createDate: "2026-01-01T00:00:00+09:00",
    ...extra,
  });

  it("merges illusts and manga, skips masked works, newest first, up to limit", () => {
    const works = parseUserProfileTop(
      {
        illusts: { "100": work("100"), "1000": work("1000"), "300": work("300", { isMasked: true }) },
        manga: { "200": work("200"), "999": work("999") },
      },
      3,
      1,
    );
    expect(works.map((w) => w.id)).toEqual(["1000", "999", "200"]);
    expect(works[0]?.snapshot.thumbUrl).toBe("https://i.pximg.net/c/250x250_80_a2/1000.jpg");
  });

  it("accepts [] for empty groups and rejects a bad body", () => {
    expect(parseUserProfileTop({ illusts: [], manga: [] }, 3)).toEqual([]);
    expect(() => parseUserProfileTop(null, 3)).toThrow();
  });
});
