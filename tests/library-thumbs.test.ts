import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PixStashDB } from '../src/lib/db';
import { createThumbLoader } from '../src/lib/library/thumbs';

describe('createThumbLoader', () => {
  let db: PixStashDB;
  let urlCounter = 0;
  let createSpy: ReturnType<typeof vi.spyOn>;
  let revokeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    db = new PixStashDB(`thumb-test-${Math.random().toString(36).slice(2)}`);
    urlCounter = 0;
    createSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation(() => `blob:test-${++urlCounter}`);
    revokeSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
  });

  afterEach(async () => {
    createSpy.mockRestore();
    revokeSpy.mockRestore();
    await db.delete();
  });

  it('batches requests, caches URLs and missing results, and notifies subscribers', async () => {
    await db.thumbs.put({
      itemKey: 'work:1',
      blob: new Blob(['img1'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      savedAt: 1,
    });

    const bulkSpy = vi.spyOn(db.thumbs, 'bulkGet');
    const loader = createThumbLoader(db, { max: 10 });
    const notify = vi.fn();
    loader.subscribe(notify);

    expect(loader.get('work:1')).toBeUndefined();
    loader.request(['work:1']);
    loader.request(['work:2']);

    await new Promise((r) => setTimeout(r, 30));

    expect(bulkSpy).toHaveBeenCalledTimes(1);
    expect(loader.get('work:1')).toBe('blob:test-1');
    expect(loader.get('work:2')).toBeNull();
    expect(notify).toHaveBeenCalledTimes(1);

    // invalidateMissing forgets null entries so newly cached thumbs can load
    await db.thumbs.put({
      itemKey: 'work:2',
      blob: new Blob(['img2'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      savedAt: 2,
    });
    loader.invalidateMissing();
    expect(loader.get('work:2')).toBeUndefined();
    expect(loader.get('work:1')).toBe('blob:test-1');

    loader.request(['work:2']);
    await new Promise((r) => setTimeout(r, 30));
    expect(loader.get('work:2')).toBe('blob:test-2');

    loader.dispose();
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-1');
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-2');
  });

  it('evicts least-recently-used entries and revokes their object URLs', async () => {
    for (const id of ['1', '2', '3']) {
      await db.thumbs.put({
        itemKey: `work:${id}`,
        blob: new Blob([id], { type: 'image/jpeg' }),
        mime: 'image/jpeg',
        savedAt: Number(id),
      });
    }

    const loader = createThumbLoader(db, { max: 2 });
    loader.request(['work:1', 'work:2']);
    await new Promise((r) => setTimeout(r, 30));

    const url1 = loader.get('work:1');
    expect(url1).toBe('blob:test-1');
    // Accessing work:1 makes work:2 the oldest entry.

    loader.request(['work:3']);
    await new Promise((r) => setTimeout(r, 30));

    expect(loader.get('work:1')).toBe('blob:test-1');
    expect(loader.get('work:2')).toBeUndefined();
    expect(loader.get('work:3')).toBe('blob:test-3');
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-2');

    loader.dispose();
  });

  it('falls back to pixivBookmarkThumbs for work:* keys missing from thumbs', async () => {
    await db.pixivBookmarkThumbs.put({
      illustId: '777',
      blob: new Blob(['archive-img'], { type: 'image/jpeg' }),
      mime: 'image/jpeg',
      savedAt: 10,
    });

    const loader = createThumbLoader(db, { max: 10 });
    loader.request(['work:777', 'work:888', 'user:1']);
    await new Promise((r) => setTimeout(r, 30));

    expect(loader.get('work:777')).toBe('blob:test-1');
    expect(loader.get('work:888')).toBeNull();
    expect(loader.get('user:1')).toBeNull();

    loader.dispose();
  });
});
