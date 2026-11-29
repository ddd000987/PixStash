import { describe, expect, it } from 'vitest';
import {
  bookmarkToWorkItem,
  compareNumericIdAsc,
  DEFAULT_ARCHIVE_FILTERS,
  hasActiveArchiveFilters,
  queryArchiveBookmarks,
} from '../src/lib/library/archiveQuery';
import { DEFAULT_FILTERS } from '../src/lib/library/query';
import type { Item, PixivBookmark, WorkItem, WorkSnapshot } from '../src/lib/types';

function makeSnapshot(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    title: 'Sample Work',
    userId: '100',
    userName: 'Alice',
    tags: ['landscape', 'sky'],
    xRestrict: 0,
    aiType: 1,
    illustType: 0,
    pageCount: 1,
    width: 800,
    height: 600,
    createDate: '2026-01-10T00:00:00Z',
    thumbUrl: 'https://i.pximg.net/c/250x250_80_a2/img-master/img/1_p0.jpg',
    fetchedAt: 1000,
    ...overrides,
  };
}

function makeBookmark(
  illustId: string,
  bookmarkId: string,
  overrides: Partial<PixivBookmark> = {},
  snapOverrides: Partial<WorkSnapshot> = {},
): PixivBookmark {
  return {
    illustId,
    bookmarkId,
    private: false,
    snapshot: makeSnapshot(snapOverrides),
    firstSeenAt: 1000,
    lastSeenAt: 2000,
    ...overrides,
  };
}

describe('archiveQuery', () => {
  it('compares numeric string IDs numerically, including large IDs', () => {
    expect(compareNumericIdAsc('9', '10')).toBeLessThan(0);
    expect(compareNumericIdAsc('100000000000000001', '100000000000000002')).toBeLessThan(0);
    expect(compareNumericIdAsc('', '10')).toBeLessThan(0);
    expect(compareNumericIdAsc('42', '42')).toBe(0);
  });

  it('sorts newest bookmark first (bookmarkId numeric desc) by default', () => {
    const bookmarks = [
      makeBookmark('1', '9'),
      makeBookmark('2', '100'),
      makeBookmark('3', '20'),
    ];
    const result = queryArchiveBookmarks(
      bookmarks,
      new Map(),
      DEFAULT_FILTERS,
      DEFAULT_ARCHIVE_FILTERS,
    );
    expect(result.map((i) => i.pixivId)).toEqual(['2', '3', '1']);
  });

  it('maps bookmarks to virtual WorkItems and prefers own library items', () => {
    const b1 = makeBookmark('10', '100', { firstSeenAt: 5555 });
    const b2 = makeBookmark('20', '200', { firstSeenAt: 6666 });
    const ownItem: WorkItem = {
      key: 'work:20',
      type: 'work',
      pixivId: '20',
      addedAt: 9999,
      note: 'my personal note',
      snapshot: makeSnapshot({ title: 'Own Title' }),
    };
    const ownMap = new Map<string, Item>([['work:20', ownItem]]);

    const result = queryArchiveBookmarks(
      [b1, b2],
      ownMap,
      DEFAULT_FILTERS,
      DEFAULT_ARCHIVE_FILTERS,
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toBe(ownItem);
    expect(result[1]).toEqual(bookmarkToWorkItem(b1));
    expect(result[1]?.addedAt).toBe(5555);
  });

  it('filters by status (all / deleted / removed)', () => {
    const bookmarks = [
      makeBookmark('1', '10'),
      makeBookmark('2', '20', { deletedAt: 3000 }),
      makeBookmark('3', '30', { removedAt: 4000 }),
      makeBookmark('4', '40', { deletedAt: 3000, removedAt: 4000 }),
    ];

    expect(
      queryArchiveBookmarks(bookmarks, new Map(), DEFAULT_FILTERS, {
        status: 'all',
        visibility: 'all',
      }).map((i) => i.pixivId),
    ).toEqual(['4', '3', '2', '1']);

    expect(
      queryArchiveBookmarks(bookmarks, new Map(), DEFAULT_FILTERS, {
        status: 'deleted',
        visibility: 'all',
      }).map((i) => i.pixivId),
    ).toEqual(['4', '2']);

    expect(
      queryArchiveBookmarks(bookmarks, new Map(), DEFAULT_FILTERS, {
        status: 'removed',
        visibility: 'all',
      }).map((i) => i.pixivId),
    ).toEqual(['4', '3']);
  });

  it('filters by visibility (all / public / private)', () => {
    const bookmarks = [
      makeBookmark('1', '10', { private: false }),
      makeBookmark('2', '20', { private: true }),
      makeBookmark('3', '30', { private: false }),
    ];

    expect(
      queryArchiveBookmarks(bookmarks, new Map(), DEFAULT_FILTERS, {
        status: 'all',
        visibility: 'public',
      }).map((i) => i.pixivId),
    ).toEqual(['3', '1']);

    expect(
      queryArchiveBookmarks(bookmarks, new Map(), DEFAULT_FILTERS, {
        status: 'all',
        visibility: 'private',
      }).map((i) => i.pixivId),
    ).toEqual(['2']);
  });

  it('applies search, kind, AI, R-18, tag, and author filters', () => {
    const bookmarks = [
      makeBookmark('1', '10', {}, { title: 'Blue Sky', userId: '1', userName: 'Alice', tags: ['sky', 'day'], aiType: 1, xRestrict: 0, illustType: 0 }),
      makeBookmark('2', '20', {}, { title: 'Neon City', userId: '2', userName: 'Bob', tags: ['city', 'night'], aiType: 2, xRestrict: 1, illustType: 0 }),
      makeBookmark('3', '30', {}, { title: 'Dancing Cat', userId: '1', userName: 'Alice', tags: ['cat', 'sky'], aiType: 1, xRestrict: 0, illustType: 2 }),
    ];

    // Text search on title / author / tags
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, text: 'alice cat' },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['3']);

    // Kind filter: ugoira
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, kinds: ['ugoira'] },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['3']);

    // Kind filter: work excludes ugoira
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, kinds: ['work'] },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['2', '1']);

    // AI filter
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, ai: 'only' },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['2']);
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, ai: 'exclude' },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['3', '1']);

    // R-18 filter
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, r18: 'only' },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['2']);

    // Tags and author
    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        { ...DEFAULT_FILTERS, tags: ['sky'], authorId: '1' },
        DEFAULT_ARCHIVE_FILTERS,
      ).map((i) => i.pixivId),
    ).toEqual(['3', '1']);
  });

  it('supports createdDesc and addedAsc sorting', () => {
    const bookmarks = [
      makeBookmark('1', '10', {}, { createDate: '2026-01-03T00:00:00Z' }),
      makeBookmark('2', '20', {}, { createDate: '2026-01-01T00:00:00Z' }),
      makeBookmark('3', '30', {}, { createDate: '2026-01-02T00:00:00Z' }),
    ];

    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        DEFAULT_FILTERS,
        DEFAULT_ARCHIVE_FILTERS,
        'addedAsc',
      ).map((i) => i.pixivId),
    ).toEqual(['1', '2', '3']);

    expect(
      queryArchiveBookmarks(
        bookmarks,
        new Map(),
        DEFAULT_FILTERS,
        DEFAULT_ARCHIVE_FILTERS,
        'createdDesc',
      ).map((i) => i.pixivId),
    ).toEqual(['1', '3', '2']);
  });

  it('reports whether archive filters are active', () => {
    expect(hasActiveArchiveFilters(DEFAULT_ARCHIVE_FILTERS)).toBe(false);
    expect(hasActiveArchiveFilters({ status: 'deleted', visibility: 'all' })).toBe(true);
    expect(hasActiveArchiveFilters({ status: 'all', visibility: 'private' })).toBe(true);
  });
});
