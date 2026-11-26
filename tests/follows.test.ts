import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PixStashDB } from '../src/lib/db';
import {
  checkFollow,
  fetchFeedWorks,
  followUser,
  getFollowState,
  markFollowsSeen,
  restoreFollow,
  setBaselineIfMissing,
  unfollowUser,
} from '../src/lib/follows';
import { MAX_FEED_WORKS } from '../src/lib/pixiv/feed';
import type { RequestQueue } from '../src/lib/requestQueue';
import type { UserSnapshot } from '../src/lib/types';

function makeUserSnapshot(name = 'Author'): UserSnapshot {
  return {
    name,
    avatarUrl: 'https://i.pximg.net/user-profile/img/avatar.jpg',
    fetchedAt: 1000,
  };
}

const immediateQueue: RequestQueue = {
  run: (fn) => fn(),
};

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashFollowsTest_${Date.now()}_${seq}`);
  await db.open();
});

afterEach(async () => {
  await db.delete();
});

describe('follow CRUD', () => {
  it('validates userId across CRUD functions', async () => {
    expect(await getFollowState(db, 'abc')).toEqual({
      ok: false,
      error: 'invalidUser',
    });
    expect(await followUser(db, '', makeUserSnapshot())).toEqual({
      ok: false,
      error: 'invalidUser',
    });
    expect(await unfollowUser(db, '12a')).toEqual({
      ok: false,
      error: 'invalidUser',
    });
    expect(
      await restoreFollow(db, {
        userId: 'bad',
        snapshot: makeUserSnapshot(),
        followedAt: 1,
      }),
    ).toEqual({
      ok: false,
      error: 'invalidUser',
    });
  });

  it('creates a follow, returns existing unchanged, unfollows with removed record, and restores', async () => {
    expect(await getFollowState(db, '100')).toEqual({
      ok: true,
      following: false,
    });

    const first = await followUser(db, '100', makeUserSnapshot('First'), 5000);
    expect(first).toEqual({
      ok: true,
      created: true,
      follow: {
        userId: '100',
        snapshot: makeUserSnapshot('First'),
        followedAt: 5000,
      },
    });

    expect(await getFollowState(db, '100')).toEqual({
      ok: true,
      following: true,
    });

    const second = await followUser(db, '100', makeUserSnapshot('Second'), 9000);
    expect(second).toEqual({
      ok: true,
      created: false,
      follow: {
        userId: '100',
        snapshot: makeUserSnapshot('First'),
        followedAt: 5000,
      },
    });

    await setBaselineIfMissing(db, '100', '555');
    await setBaselineIfMissing(db, '100', '999'); // should not overwrite

    const removed = await unfollowUser(db, '100');
    expect(removed).toEqual({
      ok: true,
      removed: {
        userId: '100',
        snapshot: makeUserSnapshot('First'),
        followedAt: 5000,
        lastSeenWorkId: '555',
      },
    });

    expect(await unfollowUser(db, '100')).toEqual({
      ok: true,
      removed: null,
    });

    if (!removed.ok || !removed.removed) throw new Error('expected removed');
    expect(await restoreFollow(db, removed.removed)).toEqual({ ok: true });
    expect(await db.follows.get('100')).toEqual(removed.removed);
  });
});

describe('markFollowsSeen', () => {
  it('sets missing lastSeenWorkId, advances forward, never moves backwards, and ignores invalid entries', async () => {
    await followUser(db, '1', makeUserSnapshot('A'), 100);
    await followUser(db, '2', makeUserSnapshot('B'), 100);
    await setBaselineIfMissing(db, '2', '1000');

    const res = await markFollowsSeen(db, {
      '1': '500',
      '2': '999', // backwards -> ignored
      '999': '100', // unknown user -> ignored
      bad: '100', // invalid user -> ignored
    });
    expect(res).toEqual({ ok: true });

    expect((await db.follows.get('1'))?.lastSeenWorkId).toBe('500');
    expect((await db.follows.get('2'))?.lastSeenWorkId).toBe('1000');

    await markFollowsSeen(db, {
      '1': 'not-numeric',
      '2': '2000',
    });
    expect((await db.follows.get('1'))?.lastSeenWorkId).toBe('500');
    expect((await db.follows.get('2'))?.lastSeenWorkId).toBe('2000');
  });
});

describe('checkFollow', () => {
  it('returns notFound for unknown follow and invalidUser for bad id', async () => {
    const getJson = vi.fn();
    expect(
      await checkFollow(db, 'bad', { getJson, queue: immediateQueue }),
    ).toEqual({ ok: false, error: 'invalidUser' });
    expect(
      await checkFollow(db, '404', { getJson, queue: immediateQueue }),
    ).toEqual({ ok: false, error: 'notFound' });
    expect(getJson).not.toHaveBeenCalled();
  });

  it('sets baseline silently when lastSeenWorkId is missing without fetching works', async () => {
    await followUser(db, '10', makeUserSnapshot('A'), 1000);

    const getJson = vi.fn(async () => ({
      illusts: { '50': null, '200': null },
      manga: { '100': null },
    }));

    const res = await checkFollow(db, '10', {
      getJson,
      queue: immediateQueue,
      now: () => 5000,
    });

    expect(getJson).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      ok: true,
      follow: {
        userId: '10',
        snapshot: makeUserSnapshot('A'),
        followedAt: 1000,
        lastCheckedAt: 5000,
        lastSeenWorkId: '200',
      },
      workIds: ['200', '100', '50'],
      newWorkIds: [],
      works: [],
    });
  });

  it('fetches details for new works capped at MAX_FEED_WORKS and updates lastCheckedAt only', async () => {
    await followUser(db, '20', makeUserSnapshot('B'), 1000);
    await setBaselineIfMissing(db, '20', '100');

    const illusts: Record<string, null> = { '50': null, '100': null };
    for (let i = 101; i <= 160; i++) {
      illusts[String(i)] = null;
    }

    const calls: string[] = [];
    const getJson = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes('/profile/all')) {
        return { illusts, manga: [] };
      }
      return {
        works: {
          '160': {
            id: '160',
            title: 'Latest',
            illustType: 0,
            xRestrict: 0,
            url: 'https://i.pximg.net/160.jpg',
            tags: ['art'],
            userId: '20',
            userName: 'B',
            width: 500,
            height: 500,
            pageCount: 1,
            createDate: '2026-11-26T00:00:00Z',
            aiType: 1,
          },
        },
      };
    });

    const res = await checkFollow(db, '20', {
      getJson,
      queue: immediateQueue,
      now: () => 7000,
    });

    expect(calls).toHaveLength(2);
    const parsedUrl = new URL(calls[1]!);
    expect(parsedUrl.searchParams.getAll('ids[]')).toHaveLength(MAX_FEED_WORKS);
    expect(parsedUrl.searchParams.getAll('ids[]')[0]).toBe('160');

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.follow.lastCheckedAt).toBe(7000);
      expect(res.follow.lastSeenWorkId).toBe('100');
      expect(res.newWorkIds).toHaveLength(60);
      expect(res.works).toHaveLength(1);
      expect(res.works[0]?.illustId).toBe('160');
    }
  });

  it('returns fetchFailed on network/parse errors', async () => {
    await followUser(db, '30', makeUserSnapshot('C'), 1000);
    const getJson = vi.fn(async () => {
      throw new Error('HTTP 403');
    });

    const res = await checkFollow(db, '30', {
      getJson,
      queue: immediateQueue,
    });
    expect(res).toEqual({
      ok: false,
      error: 'fetchFailed',
      message: 'HTTP 403',
    });
  });

  it('returns notFound when follow is removed mid-check', async () => {
    await followUser(db, '40', makeUserSnapshot('D'), 1000);
    const getJson = vi.fn(async () => {
      await db.follows.delete('40');
      return { illusts: { '1': null }, manga: [] };
    });

    const res = await checkFollow(db, '40', {
      getJson,
      queue: immediateQueue,
    });
    expect(res).toEqual({ ok: false, error: 'notFound' });
    expect(await db.follows.get('40')).toBeUndefined();
  });
});

describe('fetchFeedWorks', () => {
  it('validates userId, empty ids, non-numeric filtering, MAX_FEED_WORKS limit, and errors', async () => {
    const getJson = vi.fn(async () => ({
      works: {
        '2': {
          id: '2',
          title: 'Two',
          illustType: 0,
          xRestrict: 0,
          url: '',
          tags: [],
          userId: '10',
          userName: 'U',
          width: 100,
          height: 100,
          pageCount: 1,
          createDate: '',
          aiType: 1,
        },
      },
    }));

    expect(
      await fetchFeedWorks('bad', ['1'], { getJson, queue: immediateQueue }),
    ).toEqual({ ok: false, error: 'invalidUser' });

    expect(
      await fetchFeedWorks('10', [], { getJson, queue: immediateQueue }),
    ).toEqual({ ok: true, works: [] });

    expect(
      await fetchFeedWorks('10', ['abc', ''], { getJson, queue: immediateQueue }),
    ).toEqual({ ok: true, works: [] });
    expect(getJson).not.toHaveBeenCalled();

    const tooMany = Array.from({ length: MAX_FEED_WORKS + 1 }, (_, i) =>
      String(i + 1),
    );
    expect(
      await fetchFeedWorks('10', tooMany, { getJson, queue: immediateQueue }),
    ).toEqual({ ok: false, error: 'tooMany' });
    expect(getJson).not.toHaveBeenCalled();

    const ok = await fetchFeedWorks('10', ['2', 'nope'], {
      getJson,
      queue: immediateQueue,
      now: () => 42,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.works).toHaveLength(1);
      expect(ok.works[0]?.illustId).toBe('2');
      expect(ok.works[0]?.snapshot.fetchedAt).toBe(42);
    }

    const fail = await fetchFeedWorks('10', ['2'], {
      getJson: async () => {
        throw new Error('offline');
      },
      queue: immediateQueue,
    });
    expect(fail).toEqual({
      ok: false,
      error: 'fetchFailed',
      message: 'offline',
    });
  });
});
