import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import type { NewItem } from '../src/lib/messages';
import { refreshItem, refreshItems } from '../src/lib/refresh';
import { createRequestQueue } from '../src/lib/requestQueue';
import { stashItem } from '../src/lib/stash';
import { itemKey, UNSORTED_FOLDER_ID } from '../src/lib/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makePartialWork(illustId: string): NewItem {
  return {
    key: itemKey.work(illustId),
    type: 'work',
    pixivId: illustId,
    needsRefresh: true,
    snapshot: {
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
    },
  };
}

function makePartialImage(illustId: string, page: number): NewItem {
  return {
    key: itemKey.image(illustId, page),
    type: 'image',
    pixivId: illustId,
    page,
    isUgoira: false,
    needsRefresh: true,
    snapshot: {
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
    },
  };
}

function makePartialUser(userId: string): NewItem {
  return {
    key: itemKey.user(userId),
    type: 'user',
    pixivId: userId,
    needsRefresh: true,
    snapshot: {
      name: '',
      avatarUrl: '',
      fetchedAt: 100,
    },
  };
}

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashRefreshTest_${Date.now()}_${seq}`);
  await db.open();
  await ensureUnsortedFolder(db);
});

afterEach(async () => {
  await db.delete();
});

describe('refreshItem', () => {
  it('returns notFound when item does not exist', async () => {
    const queue = createRequestQueue(() => 0);
    const fetchFn = vi.fn<typeof fetch>();
    const res = await refreshItem(db, 'work:999', { fetchFn, queue });
    expect(res).toEqual({ ok: false, error: 'notFound' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refreshes a work item, preserves addedAt and note, and removes needsRefresh', async () => {
    await stashItem(db, makePartialWork('123'), [UNSORTED_FOLDER_ID], 5000);
    await db.items.update('work:123', { note: 'keep me' });

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe('https://www.pixiv.net/ajax/illust/123');
      return jsonResponse({
        error: false,
        message: '',
        body: {
          illustId: '123',
          illustTitle: 'Fresh Title',
          userId: '77',
          userName: 'Artist',
          tags: { tags: [{ tag: 'landscape' }] },
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 3,
          width: 1200,
          height: 900,
          createDate: '2026-11-26T00:00:00Z',
          urls: {
            small: 'https://i.pximg.net/c/540x540/123_p0_master1200.jpg',
          },
        },
      });
    });

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'work:123', { fetchFn, queue });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.item.addedAt).toBe(5000);
      expect(res.item.note).toBe('keep me');
      expect('needsRefresh' in res.item).toBe(false);
      expect(res.item.type).toBe('work');
      if (res.item.type === 'work') {
        expect(res.item.snapshot.title).toBe('Fresh Title');
        expect(res.item.snapshot.tags).toEqual(['landscape']);
      }
    }
  });

  it('preserves rating on a successful metadata refresh', async () => {
    await stashItem(db, makePartialWork('124'), [UNSORTED_FOLDER_ID], 5000);
    await db.items.update('work:124', { rating: 5 });

    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        error: false,
        message: '',
        body: {
          illustId: '124',
          illustTitle: 'Refreshed Title',
          userId: '77',
          userName: 'Artist',
          tags: { tags: [] },
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 1,
          width: 1200,
          height: 900,
          createDate: '2026-11-26T00:00:00Z',
          urls: {
            small: 'https://i.pximg.net/c/540x540/124_p0_master1200.jpg',
          },
        },
      }),
    );

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'work:124', { fetchFn, queue });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.item.rating).toBe(5);
    }
    const stored = await db.items.get('work:124');
    expect(stored?.rating).toBe(5);
  });

  it('refreshes an image with page > 0 using the pages endpoint and updates isUgoira', async () => {
    await stashItem(db, makePartialImage('456', 2), [UNSORTED_FOLDER_ID], 1000);

    const calls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/pages')) {
        return jsonResponse({
          error: false,
          message: '',
          body: [
            { width: 800, height: 600, urls: { small: 'https://i.pximg.net/p0.jpg' } },
            { width: 900, height: 700, urls: { small: 'https://i.pximg.net/p1.jpg' } },
            { width: 1000, height: 1500, urls: { small: 'https://i.pximg.net/p2.jpg' } },
          ],
        });
      }
      return jsonResponse({
        error: false,
        message: '',
        body: {
          illustId: '456',
          illustTitle: 'Multi',
          userId: '88',
          userName: 'Author',
          tags: { tags: [] },
          xRestrict: 0,
          aiType: 1,
          illustType: 2,
          pageCount: 3,
          width: 800,
          height: 600,
          createDate: '2026-11-26T00:00:00Z',
          urls: {
            small: 'https://i.pximg.net/456_p0_master1200.jpg',
          },
        },
      });
    });

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'image:456:2', { fetchFn, queue });
    expect(calls).toEqual([
      'https://www.pixiv.net/ajax/illust/456',
      'https://www.pixiv.net/ajax/illust/456/pages',
    ]);
    expect(res.ok).toBe(true);
    if (res.ok && res.item.type === 'image') {
      expect(res.item.page).toBe(2);
      expect(res.item.isUgoira).toBe(true);
      expect(res.item.snapshot.width).toBe(1000);
      expect(res.item.snapshot.height).toBe(1500);
      expect(res.item.snapshot.thumbUrl).toBe('https://i.pximg.net/p2.jpg');
    }
  });

  it('refreshes a user item', async () => {
    await stashItem(db, makePartialUser('900'), [UNSORTED_FOLDER_ID], 2000);

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe('https://www.pixiv.net/ajax/user/900?full=1');
      return jsonResponse({
        error: false,
        message: '',
        body: {
          name: 'Pixiv Artist',
          imageBig: 'https://i.pximg.net/user-profile/img/900.jpg',
          comment: 'Hello',
        },
      });
    });

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'user:900', { fetchFn, queue });
    expect(res.ok).toBe(true);
    if (res.ok && res.item.type === 'user') {
      expect(res.item.snapshot.name).toBe('Pixiv Artist');
      expect(res.item.snapshot.avatarUrl).toBe(
        'https://i.pximg.net/user-profile/img/900.jpg',
      );
    }
  });

  it('falls back to fetchInTab when direct fetch fails', async () => {
    await stashItem(db, makePartialWork('777'), [UNSORTED_FOLDER_ID], 3000);

    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: true, message: 'Login required', body: null }, 403),
    );

    const fetchInTab = vi.fn(async (msg) => {
      expect(msg).toEqual({
        type: 'fetchSnapshotInTab',
        kind: 'work',
        id: '777',
      });
      return {
        ok: true as const,
        item: {
          key: 'work:777',
          type: 'work' as const,
          pixivId: '777',
          snapshot: {
            title: 'From Tab',
            userId: '12',
            userName: 'TabAuthor',
            tags: ['r18'],
            xRestrict: 1 as const,
            aiType: 1,
            illustType: 0 as const,
            pageCount: 1,
            width: 1000,
            height: 1000,
            createDate: '2026-11-26T00:00:00Z',
            thumbUrl: 'https://i.pximg.net/777_p0.jpg',
            fetchedAt: 9999,
          },
        },
      };
    });

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'work:777', {
      fetchFn,
      queue,
      fetchInTab,
    });
    expect(fetchInTab).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    if (res.ok && res.item.type === 'work') {
      expect(res.item.snapshot.title).toBe('From Tab');
    }
  });

  it('returns fetchFailed with last error message when both primary and fallback fail', async () => {
    await stashItem(db, makePartialWork('778'), [UNSORTED_FOLDER_ID], 3000);

    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new Error('primary failed');
    });
    const fetchInTab = vi.fn(async () => {
      throw new Error('tab failed');
    });

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'work:778', {
      fetchFn,
      queue,
      fetchInTab,
    });
    expect(res).toEqual({
      ok: false,
      error: 'fetchFailed',
      message: 'tab failed',
    });
  });

  it('returns notFound if item is deleted while fetching', async () => {
    await stashItem(db, makePartialWork('888'), [UNSORTED_FOLDER_ID], 3000);

    const fetchFn = vi.fn<typeof fetch>(async () => {
      await db.items.delete('work:888');
      return jsonResponse({
        error: false,
        message: '',
        body: {
          illustId: '888',
          illustTitle: 'Gone',
          userId: '1',
          userName: 'A',
          tags: { tags: [] },
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 1,
          width: 100,
          height: 100,
          createDate: '2026-11-26T00:00:00Z',
          urls: { small: '' },
        },
      });
    });

    const queue = createRequestQueue(() => 0);
    const res = await refreshItem(db, 'work:888', { fetchFn, queue });
    expect(res).toEqual({ ok: false, error: 'notFound' });
    expect(await db.items.get('work:888')).toBeUndefined();
  });

  it('marks goneAt on 404 error:true, preserves snapshot/note/existing goneAt, and skips tab fallback', async () => {
    await stashItem(
      db,
      {
        ...makePartialWork('501'),
        needsRefresh: undefined,
        snapshot: {
          ...makePartialWork('501').snapshot,
          title: 'Kept Title',
          userId: '7',
          userName: 'Artist',
        },
      } as NewItem,
      [UNSORTED_FOLDER_ID],
      1000,
    );
    await db.items.update('work:501', { note: 'my note' });

    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: true, message: '', body: [] }, 404),
    );
    const fetchInTab = vi.fn();
    const queue = createRequestQueue(() => 0);

    const res1 = await refreshItem(db, 'work:501', {
      fetchFn,
      queue,
      fetchInTab,
      now: () => 5000,
    });
    expect(fetchInTab).not.toHaveBeenCalled();
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error).toBe('gone');
    }
    const after1 = await db.items.get('work:501');
    expect(after1?.goneAt).toBe(5000);
    expect(after1?.note).toBe('my note');
    expect(after1?.type === 'work' && after1.snapshot.title).toBe('Kept Title');

    // Second 404 keeps the original goneAt timestamp.
    const res2 = await refreshItem(db, 'work:501', {
      fetchFn,
      queue,
      fetchInTab,
      now: () => 9000,
    });
    expect(res2.ok).toBe(false);
    expect((await db.items.get('work:501'))?.goneAt).toBe(5000);
  });

  it('marks goneAt when tab fallback reports notFound', async () => {
    await stashItem(db, makePartialWork('502'), [UNSORTED_FOLDER_ID], 1000);

    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: true, message: 'Forbidden', body: [] }, 403),
    );
    const fetchInTab = vi.fn(async () => ({
      ok: false as const,
      error: 'notFound',
    }));
    const queue = createRequestQueue(() => 0);

    const res = await refreshItem(db, 'work:502', {
      fetchFn,
      queue,
      fetchInTab,
      now: () => 6000,
    });
    expect(fetchInTab).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe('gone');
    }
    expect((await db.items.get('work:502'))?.goneAt).toBe(6000);
  });

  it('clears goneAt on a later successful refresh', async () => {
    await stashItem(db, makePartialWork('503'), [UNSORTED_FOLDER_ID], 1000);
    await db.items.update('work:503', { goneAt: 2000 });

    const fetchFn = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        error: false,
        message: '',
        body: {
          illustId: '503',
          illustTitle: 'Back',
          userId: '1',
          userName: 'U',
          tags: { tags: [] },
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 1,
          width: 100,
          height: 100,
          createDate: '2026-11-26T00:00:00Z',
          urls: { small: '' },
        },
      }),
    );
    const queue = createRequestQueue(() => 0);

    const res = await refreshItem(db, 'work:503', { fetchFn, queue });
    expect(res.ok).toBe(true);
    const saved = await db.items.get('work:503');
    expect(saved?.goneAt).toBeUndefined();
    expect('goneAt' in (saved ?? {})).toBe(false);
  });

  it('does not mark goneAt on non-404 errors or user items', async () => {
    await stashItem(db, makePartialWork('504'), [UNSORTED_FOLDER_ID], 1000);
    await stashItem(db, makePartialUser('505'), [UNSORTED_FOLDER_ID], 1000);

    const queue = createRequestQueue(() => 0);
    const errRes = await refreshItem(db, 'work:504', {
      fetchFn: vi.fn<typeof fetch>(async () =>
        jsonResponse({ error: true, message: 'Server', body: [] }, 500),
      ),
      queue,
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) expect(errRes.error).toBe('fetchFailed');
    expect((await db.items.get('work:504'))?.goneAt).toBeUndefined();

    const userRes = await refreshItem(db, 'user:505', {
      fetchFn: vi.fn<typeof fetch>(async () =>
        jsonResponse({ error: true, message: '', body: [] }, 404),
      ),
      queue,
    });
    expect(userRes.ok).toBe(false);
    if (!userRes.ok) expect(userRes.error).toBe('fetchFailed');
    expect((await db.items.get('user:505'))?.goneAt).toBeUndefined();
  });
});

describe('refreshItems', () => {
  it('rejects more than 200 keys with tooMany', async () => {
    const queue = createRequestQueue(() => 0);
    const fetchFn = vi.fn<typeof fetch>();
    const keys = Array.from({ length: 201 }, (_, i) => `work:${i}`);
    const res = await refreshItems(db, keys, { fetchFn, queue });
    expect(res).toEqual({ ok: false, error: 'tooMany' });
  });

  it('refreshes sequentially and returns refreshed, gone, and failed counts', async () => {
    await stashItem(db, makePartialWork('1'), [UNSORTED_FOLDER_ID]);
    await stashItem(db, makePartialWork('2'), [UNSORTED_FOLDER_ID]);

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/1')) {
        return jsonResponse({
          error: false,
          message: '',
          body: {
            illustId: '1',
            illustTitle: 'One',
            userId: '1',
            userName: 'U',
            tags: { tags: [] },
            xRestrict: 0,
            aiType: 1,
            illustType: 0,
            pageCount: 1,
            width: 100,
            height: 100,
            createDate: '2026-11-26T00:00:00Z',
            urls: { small: '' },
          },
        });
      }
      return jsonResponse({ error: true, message: 'Not found', body: null }, 404);
    });

    const refreshedKeys: string[] = [];
    const goneKeys: string[] = [];
    const queue = createRequestQueue(() => 0);
    const res = await refreshItems(db, ['work:1', 'work:2', 'work:missing'], {
      fetchFn,
      queue,
      onRefreshed: (item) => refreshedKeys.push(item.key),
      onGone: (item) => goneKeys.push(item.key),
    });

    expect(res).toEqual({ ok: true, refreshed: 1, gone: 1, failed: 1 });
    expect(refreshedKeys).toEqual(['work:1']);
    expect(goneKeys).toEqual(['work:2']);
  });
});
