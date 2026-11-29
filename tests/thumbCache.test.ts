import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import type { NewItem } from '../src/lib/messages';
import { stashItem } from '../src/lib/stash';
import { createThumbCache } from '../src/lib/thumbCache';
import { itemKey, UNSORTED_FOLDER_ID } from '../src/lib/types';

function makeWork(illustId: string, thumbUrl: string): NewItem {
  return {
    key: itemKey.work(illustId),
    type: 'work',
    pixivId: illustId,
    snapshot: {
      title: `Work ${illustId}`,
      userId: '10',
      userName: 'Author',
      tags: [],
      xRestrict: 0,
      aiType: 1,
      illustType: 0,
      pageCount: 1,
      width: 800,
      height: 600,
      createDate: '2026-11-26T00:00:00Z',
      thumbUrl,
      fetchedAt: 1000,
    },
  };
}

function makeUser(userId: string, avatarUrl: string): NewItem {
  return {
    key: itemKey.user(userId),
    type: 'user',
    pixivId: userId,
    snapshot: {
      name: `User ${userId}`,
      avatarUrl,
      fetchedAt: 1000,
    },
  };
}

function imageResponse(content = 'jpeg-bytes', type = 'image/jpeg'): Response {
  return new Response(new Blob([content], { type }), { status: 200 });
}

let db: PixStashDB;
let seq = 0;

beforeEach(async () => {
  seq += 1;
  db = new PixStashDB(`PixStashThumbTest_${Date.now()}_${seq}`);
  await db.open();
  await ensureUnsortedFolder(db);
});

afterEach(async () => {
  await db.delete();
});

describe('createThumbCache', () => {
  it('caches a work and a user thumbnail', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );
    await stashItem(
      db,
      makeUser('2', 'https://i.pximg.net/user-profile/img/2.jpg'),
      [UNSORTED_FOLDER_ID],
    );

    const fetchFn = vi.fn<typeof fetch>(async () => imageResponse());
    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    const added = cache.enqueue(['work:1', 'user:2']);
    expect(added).toBe(2);
    await cache.idle();

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(cache.pending()).toBe(0);

    const t1 = await db.thumbs.get('work:1');
    const t2 = await db.thumbs.get('user:2');
    expect(t1?.mime).toBe('image/jpeg');
    expect(t2?.mime).toBe('image/jpeg');
  });

  it('skips non-pximg and empty urls', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://example.com/1.jpg'),
      [UNSORTED_FOLDER_ID],
    );
    await stashItem(db, makeWork('2', ''), [UNSORTED_FOLDER_ID]);

    const fetchFn = vi.fn<typeof fetch>(async () => imageResponse());
    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    cache.enqueue(['work:1', 'work:2']);
    await cache.idle();

    expect(fetchFn).not.toHaveBeenCalled();
    expect(await db.thumbs.count()).toBe(0);
  });

  it('skips fetching when disabled', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );

    const fetchFn = vi.fn<typeof fetch>(async () => imageResponse());
    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => false,
      resize: async (b) => b,
    });

    cache.enqueue(['work:1']);
    await cache.idle();

    expect(fetchFn).not.toHaveBeenCalled();
    expect(await db.thumbs.count()).toBe(0);
  });

  it('does not refetch existing thumbnails unless force is true', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );

    let count = 0;
    const fetchFn = vi.fn<typeof fetch>(async () => {
      count += 1;
      return imageResponse(`img-${count}`);
    });
    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    cache.enqueue(['work:1']);
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    cache.enqueue(['work:1']);
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    cache.enqueue(['work:1'], { force: true });
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not retry failed keys without force', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );

    let shouldFail = true;
    const fetchFn = vi.fn<typeof fetch>(async () => {
      if (shouldFail) {
        return new Response('nope', { status: 404 });
      }
      return imageResponse();
    });

    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    cache.enqueue(['work:1']);
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await db.thumbs.get('work:1')).toBeUndefined();

    shouldFail = false;
    expect(cache.enqueue(['work:1'])).toBe(0);
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    expect(cache.enqueue(['work:1'], { force: true })).toBe(1);
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(await db.thumbs.get('work:1')).toBeDefined();
  });

  it('does not write a thumb for an item deleted while fetching', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );

    const fetchFn = vi.fn<typeof fetch>(async () => {
      await db.items.delete('work:1');
      return imageResponse();
    });

    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    cache.enqueue(['work:1']);
    await cache.idle();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await db.thumbs.get('work:1')).toBeUndefined();
  });

  it('enqueueMissing queues only items without cached thumbs and clear removes all thumbs', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );
    await stashItem(
      db,
      makeWork('2', 'https://i.pximg.net/c/540x540/2_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );
    await db.thumbs.add({
      itemKey: 'work:1',
      blob: new Blob(['existing'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      savedAt: 1,
    });

    const fetchFn = vi.fn<typeof fetch>(async () => imageResponse());
    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    const queued = await cache.enqueueMissing();
    expect(queued).toBe(1);
    await cache.idle();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await db.thumbs.count()).toBe(2);

    const cleared = await cache.clear();
    expect(cleared).toEqual({ removed: 2, kept: 0 });
    expect(await db.thumbs.count()).toBe(0);
  });

  it('skips gone items in enqueue and enqueueMissing, and protects their thumbs on clear', async () => {
    await stashItem(
      db,
      makeWork('1', 'https://i.pximg.net/c/540x540/1_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );
    await stashItem(
      db,
      makeWork('2', 'https://i.pximg.net/c/540x540/2_p0.jpg'),
      [UNSORTED_FOLDER_ID],
    );
    await db.items.update('work:2', { goneAt: 5000 });

    const fetchFn = vi.fn<typeof fetch>(async () => imageResponse());
    const cache = createThumbCache({
      db,
      fetchFn,
      isEnabled: async () => true,
      resize: async (b) => b,
    });

    // Direct enqueue skips gone items (no fetch).
    cache.enqueue(['work:2'], { force: true });
    await cache.idle();
    expect(fetchFn).not.toHaveBeenCalled();

    // enqueueMissing only queues non-gone items.
    const queued = await cache.enqueueMissing();
    expect(queued).toBe(1);
    await cache.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await db.thumbs.get('work:1')).toBeDefined();
    expect(await db.thumbs.get('work:2')).toBeUndefined();

    // Put a cached thumb for the gone item and clear cache.
    await db.thumbs.put({
      itemKey: 'work:2',
      blob: new Blob(['kept-thumb'], { type: 'image/webp' }),
      mime: 'image/webp',
      savedAt: 1000,
    });

    const cleared = await cache.clear();
    expect(cleared).toEqual({ removed: 1, kept: 1 });
    expect(await db.thumbs.get('work:1')).toBeUndefined();
    expect(await db.thumbs.get('work:2')).toBeDefined();
  });
});
