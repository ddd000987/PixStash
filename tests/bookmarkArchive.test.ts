import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addFromArchive,
  clearArchive,
  deleteArchivedBookmarks,
  getArchivedBookmarks,
  getArchiveStats,
  parseArchiveLastScan,
  parseArchiveScanCheckpoint,
  parseBookmarkWorkSnapshot,
  scanBookmarks,
  type ArchiveProgress,
  type ArchiveScanCheckpoint,
  type PixivBookmarkWorkRaw,
} from '../src/lib/bookmarkArchive';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import { HttpError } from '../src/lib/pixiv/ajax';
import { createRequestQueue } from '../src/lib/requestQueue';
import {
  UNSORTED_FOLDER_ID,
  type PixivBookmark,
  type WorkItem,
} from '../src/lib/types';

function makeRawWork(
  id: string,
  overrides: Partial<PixivBookmarkWorkRaw> = {},
): PixivBookmarkWorkRaw {
  return {
    id,
    title: `Title ${id}`,
    illustType: 0,
    xRestrict: 0,
    aiType: 1,
    url: `https://i.pximg.net/c/250x250_80_a2/img-master/${id}_p0.jpg`,
    tags: ['tagA', 'tagB'],
    userId: '42',
    userName: 'Artist',
    width: 1200,
    height: 900,
    pageCount: 2,
    bookmarkData: { id: `bm-${id}`, private: false },
    isMasked: false,
    createDate: '2026-11-20T10:00:00+09:00',
    ...overrides,
  };
}

function makeMaskedRawWork(id: string, isPrivate = false): PixivBookmarkWorkRaw {
  return {
    id,
    title: '-----',
    isMasked: true,
    bookmarkData: { id: `bm-${id}`, private: isPrivate },
  };
}

function imageResponse(bytes = 'img-data', status = 200): Response {
  return new Response(new Blob([bytes], { type: 'image/jpeg' }), { status });
}

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashArchiveTest_${Date.now()}_${seq}`);
  await db.open();
  await ensureUnsortedFolder(db);
});

afterEach(async () => {
  await db.delete();
});

describe('parseBookmarkWorkSnapshot', () => {
  it('maps ArtworkCommonData fields into WorkSnapshot', () => {
    const snap = parseBookmarkWorkSnapshot(
      makeRawWork('101', {
        illustType: 2,
        xRestrict: 1,
        aiType: 2,
        tags: ['a', '', 'b', 123 as unknown as string],
      }),
      5555,
    );
    expect(snap).toEqual({
      title: 'Title 101',
      userId: '42',
      userName: 'Artist',
      tags: ['a', 'b'],
      xRestrict: 1,
      aiType: 2,
      illustType: 2,
      pageCount: 2,
      width: 1200,
      height: 900,
      createDate: '2026-11-20T10:00:00+09:00',
      thumbUrl: 'https://i.pximg.net/c/250x250_80_a2/img-master/101_p0.jpg',
      fetchedAt: 5555,
    });
  });

  it('clamps unknown xRestrict / illustType and handles missing fields', () => {
    const snap = parseBookmarkWorkSnapshot({ id: '9' }, 100);
    expect(snap).toEqual({
      title: '',
      userId: '',
      userName: '',
      tags: [],
      xRestrict: 0,
      aiType: 0,
      illustType: 0,
      pageCount: 0,
      width: 0,
      height: 0,
      createDate: '',
      thumbUrl: '',
      fetchedAt: 100,
    });
  });
});

describe('scanBookmarks', () => {
  it('scans show and hide lists, saves records & thumbs, and updates existing records', async () => {
    const urls: string[] = [];
    const progress: ArchiveProgress[] = [];
    const getJson = vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('rest=show')) {
        return { works: [makeRawWork('1')], total: 1 };
      }
      return {
        works: [
          makeRawWork('2', {
            bookmarkData: { id: 'bm-2', private: true },
          }),
        ],
        total: 1,
      };
    });
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('thumb'));
    const resize = vi.fn(async (b: Blob) => b);
    const queue = createRequestQueue(() => 0);

    const res1 = await scanBookmarks('777', {
      db,
      getJson,
      queue,
      thumbFetch,
      resize,
      now: () => 1000,
      onProgress: (p) => progress.push(p),
    });

    expect(res1).toEqual({
      ok: true,
      mode: 'full',
      complete: true,
      cancelled: false,
      counts: {
        saved: 2,
        updated: 0,
        newlyDeleted: 0,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 2,
        thumbsFailed: 0,
      },
      changedOwnKeys: [],
    });
    expect(urls[0]).toContain('/ajax/user/777/illusts/bookmarks?');
    expect(urls[0]).toContain('offset=0&limit=100&rest=show');
    expect(urls[1]).toContain('offset=0&limit=100&rest=hide');
    expect(progress.some((p) => p.phase === 'list')).toBe(true);
    expect(progress.some((p) => p.phase === 'thumbs')).toBe(true);

    const rec1 = await db.pixivBookmarks.get('1');
    const rec2 = await db.pixivBookmarks.get('2');
    expect(rec1?.private).toBe(false);
    expect(rec2?.private).toBe(true);
    expect(rec1?.firstSeenAt).toBe(1000);
    expect(await db.pixivBookmarkThumbs.get('1')).toBeDefined();
    expect(await db.pixivBookmarkThumbs.get('2')).toBeDefined();

    // Second scan updates records, keeps firstSeenAt, and skips already-cached unchanged thumbs.
    thumbFetch.mockClear();
    const res2 = await scanBookmarks('777', {
      db,
      getJson,
      queue,
      thumbFetch,
      resize,
      now: () => 2000,
    });
    expect(res2).toEqual({
      ok: true,
      mode: 'full',
      complete: true,
      cancelled: false,
      counts: {
        saved: 0,
        updated: 2,
        newlyDeleted: 0,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 0,
        thumbsFailed: 0,
      },
      changedOwnKeys: [],
    });
    expect(thumbFetch).not.toHaveBeenCalled();
    expect((await db.pixivBookmarks.get('1'))?.firstSeenAt).toBe(1000);
    expect((await db.pixivBookmarks.get('1'))?.lastSeenAt).toBe(2000);
  });

  it('handles masked works (with and without existing record) and come-back clearing deletedAt', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t1'));
    const resize = async (b: Blob) => b;

    // Scan 1: work 10 is live.
    await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 1000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeRawWork('10', { title: 'Original' })], total: 1 }
          : { works: [], total: 0 },
    });

    // Scan 2: work 10 is masked, work 99 is masked without prior record.
    const res2 = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 2000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? {
              works: [makeMaskedRawWork('10'), makeMaskedRawWork('99')],
              total: 2,
            }
          : { works: [], total: 0 },
    });

    expect(res2).toEqual({
      ok: true,
      mode: 'full',
      complete: true,
      cancelled: false,
      counts: {
        saved: 0,
        updated: 0,
        newlyDeleted: 1,
        deletedBeforeArchived: 1,
        removed: 0,
        thumbsSaved: 0,
        thumbsFailed: 0,
      },
      changedOwnKeys: [],
    });
    const rec10 = await db.pixivBookmarks.get('10');
    expect(rec10?.snapshot.title).toBe('Original');
    expect(rec10?.deletedAt).toBe(2000);
    expect(rec10?.lastSeenAt).toBe(2000);
    expect(await db.pixivBookmarks.get('99')).toBeUndefined();
    expect(await db.pixivBookmarkThumbs.get('10')).toBeDefined();

    // Scan 3: work 10 comes back unmasked -> deletedAt cleared.
    const res3 = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 3000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeRawWork('10', { title: 'Returned' })], total: 1 }
          : { works: [], total: 0 },
    });
    expect(res3.ok && res3.counts.updated).toBe(1);
    const rec10Back = await db.pixivBookmarks.get('10');
    expect(rec10Back?.snapshot.title).toBe('Returned');
    expect(rec10Back?.deletedAt).toBeUndefined();
  });

  it('sets removedAt only on a complete scan, never on cancel or error', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    // Seed works 1 and 2 at t=1000.
    await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 1000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeRawWork('1'), makeRawWork('2')], total: 2 }
          : { works: [], total: 0 },
    });

    // Scan fails on rest=hide -> work 2 must NOT be marked removed.
    const failed = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 2000,
      getJson: async (url) => {
        if (url.includes('rest=show')) {
          return { works: [makeRawWork('1')], total: 1 };
        }
        throw new Error('HTTP 403');
      },
    });
    expect(failed).toEqual({
      ok: false,
      error: 'fetchFailed',
      message: 'HTTP 403',
      changedOwnKeys: [],
    });
    expect((await db.pixivBookmarks.get('2'))?.removedAt).toBeUndefined();

    // Scan cancelled after rest=show -> work 2 must NOT be marked removed.
    const controller = new AbortController();
    const cancelled = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      signal: controller.signal,
      now: () => 3000,
      getJson: async (url) => {
        if (url.includes('rest=show')) {
          controller.abort();
          return { works: [makeRawWork('1')], total: 1 };
        }
        return { works: [], total: 0 };
      },
    });
    expect(cancelled).toMatchObject({
      ok: true,
      complete: false,
      cancelled: true,
    });
    expect((await db.pixivBookmarks.get('2'))?.removedAt).toBeUndefined();

    // Complete scan without work 2 -> work 2 gets removedAt.
    const done = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 4000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeRawWork('1')], total: 1 }
          : { works: [], total: 0 },
    });
    expect(done).toMatchObject({
      ok: true,
      complete: true,
      cancelled: false,
      counts: { removed: 1 },
    });
    expect((await db.pixivBookmarks.get('2'))?.removedAt).toBe(4000);
  });

  it('skips failed thumbnails and retries them on the next scan', async () => {
    const queue = createRequestQueue(() => 0);
    const resize = async (b: Blob) => b;
    let failWork2 = true;
    const thumbFetch = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes('/2_p0.jpg') && failWork2) {
        return new Response(null, { status: 404 });
      }
      return imageResponse('ok-img');
    });

    const getJson = async (url: string) =>
      url.includes('rest=show')
        ? { works: [makeRawWork('1'), makeRawWork('2')], total: 2 }
        : { works: [], total: 0 };

    const res1 = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      now: () => 1000,
    });
    expect(res1.ok && res1.counts.thumbsSaved).toBe(1);
    expect(res1.ok && res1.counts.thumbsFailed).toBe(1);
    expect(await db.pixivBookmarkThumbs.get('1')).toBeDefined();
    expect(await db.pixivBookmarkThumbs.get('2')).toBeUndefined();

    // Next scan retries only work 2's missing thumb.
    failWork2 = false;
    thumbFetch.mockClear();
    const res2 = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      now: () => 2000,
    });
    expect(res2.ok && res2.counts.thumbsSaved).toBe(1);
    expect(res2.ok && res2.counts.thumbsFailed).toBe(0);
    expect(thumbFetch).toHaveBeenCalledTimes(1);
    expect(await db.pixivBookmarkThumbs.get('2')).toBeDefined();
  });

  it('quick scan stops after the page with a known work and never sets removedAt', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    // Seed archived works: 10 (show), 20 (hide), and 99 (no longer bookmarked).
    await db.pixivBookmarks.bulkPut([
      {
        illustId: '10',
        bookmarkId: 'bm-10',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('10'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
      {
        illustId: '20',
        bookmarkId: 'bm-20',
        private: true,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('20'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
      {
        illustId: '99',
        bookmarkId: 'bm-99',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('99'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
    ]);

    const requested: string[] = [];
    const getJson = vi.fn(async (url: string) => {
      requested.push(url);
      if (url.includes('rest=show')) {
        if (url.includes('offset=0')) {
          return { works: [makeRawWork('101'), makeRawWork('102')], total: 6 };
        }
        if (url.includes('offset=2')) {
          // Contains known work 10 with matching bookmarkId -> should stop after this page.
          return { works: [makeRawWork('103'), makeRawWork('10')], total: 6 };
        }
        return { works: [makeRawWork('104'), makeRawWork('105')], total: 6 };
      }
      // rest=hide
      if (url.includes('offset=0')) {
        return {
          works: [
            makeRawWork('201', {
              bookmarkData: { id: 'bm-201', private: true },
            }),
            makeRawWork('20', {
              bookmarkData: { id: 'bm-20', private: true },
            }),
          ],
          total: 4,
        };
      }
      return {
        works: [
          makeRawWork('202', {
            bookmarkData: { id: 'bm-202', private: true },
          }),
          makeRawWork('203', {
            bookmarkData: { id: 'bm-203', private: true },
          }),
        ],
        total: 4,
      };
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      mode: 'quick',
      now: () => 2000,
    });

    expect(res).toEqual({
      ok: true,
      mode: 'quick',
      complete: true,
      cancelled: false,
      counts: {
        saved: 4,
        updated: 2,
        newlyDeleted: 0,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 7,
        thumbsFailed: 0,
      },
      changedOwnKeys: [],
    });
    // Should have requested show offset=0, show offset=2, hide offset=0 only.
    expect(requested).toHaveLength(3);
    expect(requested[0]).toContain('offset=0&limit=100&rest=show');
    expect(requested[1]).toContain('offset=2&limit=100&rest=show');
    expect(requested[2]).toContain('offset=0&limit=100&rest=hide');

    // Unread pages were not saved.
    expect(await db.pixivBookmarks.get('104')).toBeUndefined();
    expect(await db.pixivBookmarks.get('202')).toBeUndefined();
    // Unseen archived work 99 must NOT be marked removed.
    expect((await db.pixivBookmarks.get('99'))?.removedAt).toBeUndefined();
  });

  it('quick scan does not stop on a re-bookmarked work with a different bookmarkId', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    await db.pixivBookmarks.bulkPut([
      {
        illustId: '10',
        bookmarkId: 'bm-10-old',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('10'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
      {
        illustId: '20',
        bookmarkId: 'bm-20',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('20'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
    ]);

    const requested: string[] = [];
    const getJson = vi.fn(async (url: string) => {
      requested.push(url);
      if (url.includes('rest=show')) {
        if (url.includes('offset=0')) {
          // Work 10 has a new bookmarkId -> NOT known, must continue to offset=1.
          return {
            works: [
              makeRawWork('10', {
                bookmarkData: { id: 'bm-10-new', private: false },
              }),
            ],
            total: 3,
          };
        }
        if (url.includes('offset=1')) {
          // Work 20 has matching bookmarkId -> known, stop here.
          return { works: [makeRawWork('20')], total: 3 };
        }
        return { works: [makeRawWork('30')], total: 3 };
      }
      return { works: [], total: 0 };
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      mode: 'quick',
      now: () => 2000,
    });

    expect(res.ok && res.mode).toBe('quick');
    expect(res.ok && res.complete).toBe(true);
    expect(requested).toHaveLength(3);
    expect(requested[0]).toContain('offset=0&limit=100&rest=show');
    expect(requested[1]).toContain('offset=1&limit=100&rest=show');
    expect(requested[2]).toContain('offset=0&limit=100&rest=hide');
    expect((await db.pixivBookmarks.get('10'))?.bookmarkId).toBe('bm-10-new');
    expect(await db.pixivBookmarks.get('30')).toBeUndefined();
  });

  it('quick scan marks a masked known work deletedAt and stops after that page', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    await db.pixivBookmarks.put({
      illustId: '10',
      bookmarkId: 'bm-10',
      private: false,
      snapshot: parseBookmarkWorkSnapshot(
        makeRawWork('10', { title: 'Saved Title' }),
        1000,
      ),
      firstSeenAt: 1000,
      lastSeenAt: 1000,
    });

    const requested: string[] = [];
    const getJson = vi.fn(async (url: string) => {
      requested.push(url);
      if (url.includes('rest=show')) {
        if (url.includes('offset=0')) {
          return {
            works: [makeRawWork('11'), makeMaskedRawWork('10')],
            total: 4,
          };
        }
        return { works: [makeRawWork('12'), makeRawWork('13')], total: 4 };
      }
      return { works: [], total: 0 };
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      mode: 'quick',
      now: () => 2000,
    });

    expect(res).toEqual({
      ok: true,
      mode: 'quick',
      complete: true,
      cancelled: false,
      counts: {
        saved: 1,
        updated: 0,
        newlyDeleted: 1,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 1,
        thumbsFailed: 0,
      },
      changedOwnKeys: [],
    });
    expect(requested).toHaveLength(2);
    expect(requested[0]).toContain('offset=0&limit=100&rest=show');
    expect(requested[1]).toContain('offset=0&limit=100&rest=hide');
    const rec10 = await db.pixivBookmarks.get('10');
    expect(rec10?.deletedAt).toBe(2000);
    expect(rec10?.snapshot.title).toBe('Saved Title');
    expect(await db.pixivBookmarks.get('12')).toBeUndefined();
  });

  it('quick scan reads all pages when the archive is empty', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    const requested: string[] = [];
    const getJson = vi.fn(async (url: string) => {
      requested.push(url);
      if (url.includes('rest=show')) {
        if (url.includes('offset=0')) {
          return { works: [makeRawWork('1'), makeRawWork('2')], total: 3 };
        }
        return { works: [makeRawWork('3')], total: 3 };
      }
      return {
        works: [
          makeRawWork('4', { bookmarkData: { id: 'bm-4', private: true } }),
        ],
        total: 1,
      };
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      mode: 'quick',
      now: () => 2000,
    });

    expect(res).toEqual({
      ok: true,
      mode: 'quick',
      complete: true,
      cancelled: false,
      counts: {
        saved: 4,
        updated: 0,
        newlyDeleted: 0,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 4,
        thumbsFailed: 0,
      },
      changedOwnKeys: [],
    });
    expect(requested).toHaveLength(3);
    expect(await db.pixivBookmarks.count()).toBe(4);
  });

  it('cross-checks own work/image items: masked sets goneAt, unmasked clears goneAt, returns changed keys', async () => {
    const queue = createRequestQueue(() => 0);
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    const snap10 = parseBookmarkWorkSnapshot(makeRawWork('10'), 1000);
    const snap20 = parseBookmarkWorkSnapshot(makeRawWork('20'), 1000);

    await db.items.bulkPut([
      {
        key: 'work:10',
        type: 'work',
        pixivId: '10',
        addedAt: 500,
        snapshot: snap10,
      },
      {
        key: 'image:10:1',
        type: 'image',
        pixivId: '10',
        page: 1,
        isUgoira: false,
        addedAt: 501,
        snapshot: snap10,
      },
      {
        key: 'user:10',
        type: 'user',
        pixivId: '10',
        addedAt: 502,
        snapshot: { name: 'SameIdUser', avatarUrl: '', fetchedAt: 502 },
      },
      {
        key: 'work:20',
        type: 'work',
        pixivId: '20',
        addedAt: 600,
        goneAt: 1500,
        snapshot: snap20,
      },
      {
        key: 'image:20:0',
        type: 'image',
        pixivId: '20',
        page: 0,
        isUgoira: false,
        addedAt: 601,
        goneAt: 1500,
        snapshot: snap20,
      },
    ]);

    const res1 = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 2000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeMaskedRawWork('10'), makeRawWork('20')], total: 2 }
          : { works: [], total: 0 },
    });

    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect([...res1.changedOwnKeys].sort()).toEqual([
        'image:10:1',
        'image:20:0',
        'work:10',
        'work:20',
      ]);
    }
    expect((await db.items.get('work:10'))?.goneAt).toBe(2000);
    expect((await db.items.get('image:10:1'))?.goneAt).toBe(2000);
    expect((await db.items.get('user:10'))?.goneAt).toBeUndefined();
    expect((await db.items.get('work:20'))?.goneAt).toBeUndefined();
    expect((await db.items.get('image:20:0'))?.goneAt).toBeUndefined();

    // Scanning again with the same state makes no own-item changes and keeps goneAt.
    const res2 = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 3000,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeMaskedRawWork('10'), makeRawWork('20')], total: 2 }
          : { works: [], total: 0 },
    });
    expect(res2.ok && res2.changedOwnKeys).toEqual([]);
    expect((await db.items.get('work:10'))?.goneAt).toBe(2000);
  });

  it('retries list 429 and completes when a later attempt succeeds', async () => {
    const queue = createRequestQueue(() => 0);
    const pauseSpy = vi.spyOn(queue, 'pauseUntil');
    const sleeps: number[] = [];
    const sleep = vi.fn(async (ms: number) => {
      sleeps.push(ms);
    });
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    let attempts = 0;
    const getJson = vi.fn(async (url: string) => {
      if (url.includes('rest=show')) {
        attempts += 1;
        if (attempts === 1) {
          throw new HttpError('HTTP 429', 429, 5000);
        }
        return { works: [makeRawWork('1')], total: 1 };
      }
      return { works: [], total: 0 };
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      now: () => 1000,
      sleep,
    });

    expect(res).toMatchObject({
      ok: true,
      complete: true,
      cancelled: false,
      counts: { saved: 1, thumbsSaved: 1 },
    });
    expect(attempts).toBe(2);
    expect(sleeps).toEqual([5000]);
    expect(pauseSpy).toHaveBeenCalledWith(6000);
  });

  it('returns rateLimited after 4 consecutive list 429 responses', async () => {
    const queue = createRequestQueue(() => 0);
    const sleeps: number[] = [];
    const sleep = vi.fn(async (ms: number) => {
      sleeps.push(ms);
    });
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const resize = async (b: Blob) => b;

    let attempts = 0;
    const getJson = vi.fn(async () => {
      attempts += 1;
      throw new HttpError('HTTP 429', 429, null);
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      now: () => 1000,
      sleep,
    });

    expect(res).toEqual({
      ok: false,
      error: 'rateLimited',
      message: 'HTTP 429',
      changedOwnKeys: [],
    });
    expect(attempts).toBe(4);
    expect(sleeps).toEqual([30_000, 60_000, 120_000]);
  });

  it('retries thumb 429 and completes when a later attempt succeeds', async () => {
    const queue = createRequestQueue(() => 0);
    const sleeps: number[] = [];
    const sleep = vi.fn(async (ms: number) => {
      sleeps.push(ms);
    });
    const resize = async (b: Blob) => b;

    let thumbAttempts = 0;
    const thumbFetch = vi.fn<typeof fetch>(async () => {
      thumbAttempts += 1;
      if (thumbAttempts === 1) {
        return new Response(null, {
          status: 429,
          headers: { 'Retry-After': '12' },
        });
      }
      return imageResponse('ok');
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeRawWork('1')], total: 1 }
          : { works: [], total: 0 },
      thumbFetch,
      resize,
      now: () => 1000,
      sleep,
    });

    expect(res).toMatchObject({
      ok: true,
      complete: true,
      counts: { saved: 1, thumbsSaved: 1, thumbsFailed: 0 },
    });
    expect(thumbAttempts).toBe(2);
    expect(sleeps).toEqual([12_000]);
  });

  it('returns rateLimited when thumb 429 retries are exhausted', async () => {
    const queue = createRequestQueue(() => 0);
    const sleeps: number[] = [];
    const sleep = vi.fn(async (ms: number) => {
      sleeps.push(ms);
    });
    const resize = async (b: Blob) => b;

    let thumbAttempts = 0;
    const thumbFetch = vi.fn<typeof fetch>(async () => {
      thumbAttempts += 1;
      return new Response(null, { status: 429 });
    });

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works: [makeRawWork('1')], total: 1 }
          : { works: [], total: 0 },
      thumbFetch,
      resize,
      now: () => 1000,
      sleep,
    });

    expect(res).toEqual({
      ok: false,
      error: 'rateLimited',
      message: 'HTTP 429',
      changedOwnKeys: [],
    });
    expect(thumbAttempts).toBe(4);
    expect(sleeps).toEqual([30_000, 60_000, 120_000]);
  });

  it('stops with fetchFailed after 10 consecutive thumb 404 failures', async () => {
    const queue = createRequestQueue(() => 0);
    const resize = async (b: Blob) => b;
    const works = Array.from({ length: 12 }, (_, i) => makeRawWork(String(i + 1)));
    const thumbFetch = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 404 }),
    );

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson: async (url) =>
        url.includes('rest=show')
          ? { works, total: works.length }
          : { works: [], total: 0 },
      thumbFetch,
      resize,
      now: () => 1000,
      sleep: async () => {},
    });

    expect(res).toEqual({
      ok: false,
      error: 'fetchFailed',
      message: 'Too many thumbnail failures in a row',
      changedOwnKeys: [],
    });
    expect(thumbFetch).toHaveBeenCalledTimes(10);
  });

  it('saves checkpoints before first request, after each list page, on show->hide, and before thumbs', async () => {
    const queue = createRequestQueue(() => 0);
    const resize = async (b: Blob) => b;
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const checkpoints: ArchiveScanCheckpoint[] = [];

    const res = await scanBookmarks('777', {
      db,
      queue,
      thumbFetch,
      resize,
      now: () => 5000,
      saveCheckpoint: async (cp) => {
        checkpoints.push(cp);
      },
      getJson: async (url) => {
        if (url.includes('rest=show')) {
          if (url.includes('offset=0')) {
            return { works: [makeRawWork('1'), makeRawWork('2')], total: 3 };
          }
          return { works: [makeRawWork('3')], total: 3 };
        }
        return {
          works: [
            makeRawWork('4', { bookmarkData: { id: 'bm-4', private: true } }),
          ],
          total: 1,
        };
      },
    });

    expect(res.ok && res.complete).toBe(true);
    expect(
      checkpoints.map((c) => ({
        phase: c.phase,
        rest: c.rest,
        offset: c.offset,
        saved: c.counts.saved,
      })),
    ).toEqual([
      { phase: 'list', rest: 'show', offset: 0, saved: 0 },
      { phase: 'list', rest: 'show', offset: 2, saved: 2 },
      { phase: 'list', rest: 'hide', offset: 0, saved: 3 },
      { phase: 'list', rest: 'hide', offset: 1, saved: 4 },
      { phase: 'thumbs', rest: 'hide', offset: 0, saved: 4 },
    ]);
  });

  it('resumes from checkpoint with rest=hide, skips show, and preserves original startedAt for removedAt', async () => {
    const queue = createRequestQueue(() => 0);
    const resize = async (b: Blob) => b;
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));

    // Work 1 was seen in the earlier segment of this scan (lastSeenAt = 1000 === startedAt).
    // Work 2 was only seen in an older scan (lastSeenAt = 500 < startedAt) -> should be marked removed.
    await db.pixivBookmarks.bulkPut([
      {
        illustId: '1',
        bookmarkId: 'bm-1',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('1'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
      {
        illustId: '2',
        bookmarkId: 'bm-2',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('2'), 500),
        firstSeenAt: 500,
        lastSeenAt: 500,
      },
    ]);

    const requested: string[] = [];
    const getJson = vi.fn(async (url: string) => {
      requested.push(url);
      return {
        works: [
          makeRawWork('3', { bookmarkData: { id: 'bm-3', private: true } }),
        ],
        total: 1,
      };
    });

    const checkpoint: ArchiveScanCheckpoint = {
      userId: '777',
      mode: 'full',
      startedAt: 1000,
      phase: 'list',
      rest: 'hide',
      offset: 0,
      counts: {
        saved: 1,
        updated: 0,
        newlyDeleted: 0,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 0,
        thumbsFailed: 0,
      },
      updatedAt: 1500,
    };

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      now: () => 2000,
      resumeFrom: checkpoint,
    });

    expect(res).toMatchObject({
      ok: true,
      mode: 'full',
      complete: true,
      cancelled: false,
      counts: {
        saved: 2,
        removed: 1,
      },
    });
    expect(requested).toHaveLength(1);
    expect(requested[0]).toContain('rest=hide');
    expect(requested[0]).toContain('offset=0');
    expect((await db.pixivBookmarks.get('1'))?.removedAt).toBeUndefined();
    expect((await db.pixivBookmarks.get('2'))?.removedAt).toBe(2000);
  });

  it('resumes in phase thumbs: skips list requests and fetches missing thumbs from DB', async () => {
    const queue = createRequestQueue(() => 0);
    const resize = async (b: Blob) => b;
    const thumbFetch = vi.fn<typeof fetch>(async () => imageResponse('t'));
    const getJson = vi.fn(async () => {
      throw new Error('list should not be called');
    });

    // Work 1 already has a thumb; work 2 is live without a thumb; work 3 is deleted without a thumb.
    await db.pixivBookmarks.bulkPut([
      {
        illustId: '1',
        bookmarkId: 'bm-1',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('1'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
      {
        illustId: '2',
        bookmarkId: 'bm-2',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('2'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
      },
      {
        illustId: '3',
        bookmarkId: 'bm-3',
        private: false,
        snapshot: parseBookmarkWorkSnapshot(makeRawWork('3'), 1000),
        firstSeenAt: 1000,
        lastSeenAt: 1000,
        deletedAt: 1000,
      },
    ]);
    await db.pixivBookmarkThumbs.put({
      illustId: '1',
      blob: new Blob(['existing'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      savedAt: 1000,
    });

    const checkpoint: ArchiveScanCheckpoint = {
      userId: '777',
      mode: 'full',
      startedAt: 1000,
      phase: 'thumbs',
      rest: 'hide',
      offset: 0,
      counts: {
        saved: 2,
        updated: 0,
        newlyDeleted: 1,
        deletedBeforeArchived: 0,
        removed: 0,
        thumbsSaved: 1,
        thumbsFailed: 0,
      },
      updatedAt: 1500,
    };

    const res = await scanBookmarks('777', {
      db,
      queue,
      getJson,
      thumbFetch,
      resize,
      now: () => 2000,
      resumeFrom: checkpoint,
    });

    expect(res).toMatchObject({
      ok: true,
      mode: 'full',
      complete: true,
      cancelled: false,
      counts: {
        saved: 2,
        newlyDeleted: 1,
        thumbsSaved: 2,
        thumbsFailed: 0,
      },
    });
    expect(getJson).not.toHaveBeenCalled();
    expect(thumbFetch).toHaveBeenCalledTimes(1);
    expect(String(thumbFetch.mock.calls[0]?.[0])).toContain('/2_p0.jpg');
    expect(await db.pixivBookmarkThumbs.get('2')).toBeDefined();
    expect(await db.pixivBookmarkThumbs.get('3')).toBeUndefined();
  });
});

describe('parseArchiveScanCheckpoint', () => {
  const valid: ArchiveScanCheckpoint = {
    userId: '777',
    mode: 'full',
    startedAt: 1000,
    phase: 'list',
    rest: 'show',
    offset: 100,
    counts: {
      saved: 10,
      updated: 2,
      newlyDeleted: 1,
      deletedBeforeArchived: 0,
      removed: 0,
      thumbsSaved: 0,
      thumbsFailed: 0,
    },
    updatedAt: 2000,
  };

  it('accepts valid checkpoints and rejects malformed inputs', () => {
    expect(parseArchiveScanCheckpoint(valid)).toEqual(valid);
    expect(parseArchiveScanCheckpoint(null)).toBeNull();
    expect(parseArchiveScanCheckpoint({})).toBeNull();
    expect(parseArchiveScanCheckpoint({ ...valid, userId: '' })).toBeNull();
    expect(parseArchiveScanCheckpoint({ ...valid, mode: 'other' })).toBeNull();
    expect(parseArchiveScanCheckpoint({ ...valid, phase: 'done' })).toBeNull();
    expect(parseArchiveScanCheckpoint({ ...valid, rest: 'all' })).toBeNull();
    expect(parseArchiveScanCheckpoint({ ...valid, offset: -1 })).toBeNull();
    expect(
      parseArchiveScanCheckpoint({ ...valid, counts: { saved: 1 } }),
    ).toBeNull();
  });
});

describe('parseArchiveLastScan', () => {
  const counts = {
    saved: 1,
    updated: 0,
    newlyDeleted: 0,
    deletedBeforeArchived: 0,
    removed: 0,
    thumbsSaved: 1,
    thumbsFailed: 0,
  };

  it('preserves stored mode and defaults legacy records without mode to full', () => {
    expect(
      parseArchiveLastScan({ at: 1000, mode: 'quick', complete: false, counts }),
    ).toEqual({ at: 1000, mode: 'quick', complete: false, counts });

    expect(
      parseArchiveLastScan({ at: 1000, mode: 'full', complete: true, counts }),
    ).toEqual({ at: 1000, mode: 'full', complete: true, counts });

    // Older stored lastScan without `mode`
    expect(
      parseArchiveLastScan({ at: 1000, complete: true, counts }),
    ).toEqual({ at: 1000, mode: 'full', complete: true, counts });

    expect(parseArchiveLastScan(null)).toBeNull();
    expect(parseArchiveLastScan({})).toBeNull();
  });
});

describe('addFromArchive and archive helpers', () => {
  async function seedBookmark(id: string, withThumb: boolean): Promise<void> {
    const rec: PixivBookmark = {
      illustId: id,
      bookmarkId: `bm-${id}`,
      private: false,
      snapshot: parseBookmarkWorkSnapshot(makeRawWork(id), 1000),
      firstSeenAt: 1000,
      lastSeenAt: 1000,
    };
    await db.pixivBookmarks.put(rec);
    if (withThumb) {
      await db.pixivBookmarkThumbs.put({
        illustId: id,
        blob: new Blob([`thumb-${id}`], { type: 'image/webp' }),
        mime: 'image/webp',
        savedAt: 1000,
      });
    }
  }

  it('copies archived works with thumbs, respects existing own items and Unsorted rule', async () => {
    await db.folders.add({
      id: 'f1',
      name: 'Favorites',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });

    // Own item work:1 already in Unsorted with a personal note.
    const ownWork: WorkItem = {
      key: 'work:1',
      type: 'work',
      pixivId: '1',
      addedAt: 500,
      note: 'my note',
      snapshot: parseBookmarkWorkSnapshot(
        makeRawWork('1', { title: 'Own Title' }),
        500,
      ),
    };
    await db.items.add(ownWork);
    await db.folderItems.add({
      folderId: UNSORTED_FOLDER_ID,
      itemKey: 'work:1',
      addedAt: 500,
    });

    await seedBookmark('1', true);
    await seedBookmark('2', true);
    await seedBookmark('3', false);

    expect(await addFromArchive(db, 'missing-folder', ['1'])).toEqual({
      ok: false,
      error: 'unknownFolder',
    });

    const res = await addFromArchive(db, 'f1', ['1', '2', '3', '999'], 5000);
    expect(res).toEqual({
      ok: true,
      added: 2,
      existing: 1,
      addedKeys: ['work:2', 'work:3'],
      missingThumbKeys: ['work:3'],
      targetKeys: ['work:1', 'work:2', 'work:3'],
    });

    // work:1 kept its own snapshot & note, gained f1, dropped Unsorted.
    const item1 = await db.items.get('work:1');
    expect(item1?.note).toBe('my note');
    expect(item1?.type === 'work' && item1.snapshot.title).toBe('Own Title');
    expect(
      await db.folderItems.get([UNSORTED_FOLDER_ID, 'work:1']),
    ).toBeUndefined();
    expect(await db.folderItems.get(['f1', 'work:1'])).toBeDefined();

    // work:2 added with snapshot + copied thumb into db.thumbs.
    const item2 = await db.items.get('work:2');
    expect(item2?.addedAt).toBe(5000);
    expect(item2?.type === 'work' && item2.snapshot.title).toBe('Title 2');
    const thumb2 = await db.thumbs.get('work:2');
    expect(thumb2?.mime).toBe('image/webp');
    expect(thumb2?.blob.size).toBe('thumb-2'.length);

    // work:3 added without thumb -> listed in missingThumbKeys.
    expect(await db.items.get('work:3')).toBeDefined();
    expect(await db.thumbs.get('work:3')).toBeUndefined();
  });

  it('computes stats, fetches by ids, deletes selected, and clears all', async () => {
    await seedBookmark('1', true);
    await seedBookmark('2', false);
    await db.pixivBookmarks.update('1', { deletedAt: 2000 });
    await db.pixivBookmarks.update('2', { removedAt: 3000 });

    const stats = await getArchiveStats(db);
    expect(stats).toEqual({
      archived: 2,
      deleted: 1,
      removed: 1,
      thumbCount: 1,
      thumbBytes: 'thumb-1'.length,
    });

    const fetched = await getArchivedBookmarks(db, ['1', '2', 'missing']);
    expect(Object.keys(fetched.records).sort()).toEqual(['1', '2']);
    expect(Object.keys(fetched.thumbs)).toEqual(['1']);

    expect(await deleteArchivedBookmarks(db, ['1', 'missing'])).toEqual({
      removed: 1,
    });
    expect(await db.pixivBookmarks.get('1')).toBeUndefined();
    expect(await db.pixivBookmarkThumbs.get('1')).toBeUndefined();
    expect(await db.pixivBookmarks.get('2')).toBeDefined();

    await clearArchive(db);
    expect(await db.pixivBookmarks.count()).toBe(0);
    expect(await db.pixivBookmarkThumbs.count()).toBe(0);
  });
});
