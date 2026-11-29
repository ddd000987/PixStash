import type { PixStashDB } from './db';

const MAX_THUMB_SIDE = 480;
const THUMB_WEBP_QUALITY = 0.82;
const DEFAULT_CONCURRENCY = 2;

export interface ThumbCacheDeps {
  db: PixStashDB;
  fetchFn: typeof fetch;
  isEnabled: () => Promise<boolean>;
  resize?: (blob: Blob) => Promise<Blob>;
  concurrency?: number;
}

export interface ClearThumbCacheCounts {
  removed: number;
  kept: number;
}

export interface ThumbCache {
  enqueue(keys: string[], opts?: { force?: boolean }): number;
  enqueueMissing(): Promise<number>;
  clear(): Promise<ClearThumbCacheCounts>;
  pending(): number;
  idle(): Promise<void>;
}

interface QueueEntry {
  key: string;
  force: boolean;
}

export async function resizeThumb(blob: Blob): Promise<Blob> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas === 'undefined'
  ) {
    return blob;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    if (width <= 0 || height <= 0) {
      return blob;
    }

    const longest = Math.max(width, height);
    const scale = longest > MAX_THUMB_SIDE ? MAX_THUMB_SIDE / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return blob;
    }

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    const encoded = await canvas.convertToBlob({
      type: 'image/webp',
      quality: THUMB_WEBP_QUALITY,
    });
    return encoded.size < blob.size ? encoded : blob;
  } catch {
    return blob;
  } finally {
    bitmap?.close();
  }
}

function isPximgUrl(url: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname === 'i.pximg.net';
  } catch {
    return false;
  }
}

export function createThumbCache(deps: ThumbCacheDeps): ThumbCache {
  const { db, fetchFn, isEnabled } = deps;
  const resizeFn = deps.resize ?? resizeThumb;
  const concurrency = Math.max(1, deps.concurrency ?? DEFAULT_CONCURRENCY);

  const queue: QueueEntry[] = [];
  const queuedByKey = new Map<string, QueueEntry>();
  const inProgress = new Set<string>();
  const failed = new Set<string>();
  const idleWaiters: Array<() => void> = [];
  let activeWorkers = 0;
  let generation = 0;

  function notifyIdleIfDone(): void {
    if (queue.length === 0 && activeWorkers === 0) {
      while (idleWaiters.length > 0) {
        idleWaiters.shift()?.();
      }
    }
  }

  async function processEntry(entry: QueueEntry, myGen: number): Promise<void> {
    const { key, force } = entry;
    try {
      if (myGen !== generation) return;
      if (!(await isEnabled())) return;
      if (myGen !== generation) return;

      if (!force) {
        const existingThumb = await db.thumbs.get(key);
        if (existingThumb) return;
      }

      const item = await db.items.get(key);
      if (!item || item.goneAt !== undefined) return;

      const url =
        item.type === 'user' ? item.snapshot.avatarUrl : item.snapshot.thumbUrl;
      if (!isPximgUrl(url)) return;

      const res = await fetchFn(url, { credentials: 'omit' });
      if (myGen !== generation) return;
      if (!res.ok) {
        failed.add(key);
        return;
      }

      const rawBlob = await res.blob();
      if (myGen !== generation) return;

      let blob = rawBlob;
      try {
        blob = await resizeFn(rawBlob);
      } catch {
        blob = rawBlob;
      }

      if (myGen !== generation) return;

      await db.transaction('rw', db.items, db.thumbs, async () => {
        if (myGen !== generation) return;
        const stillExists = await db.items.get(key);
        if (!stillExists || stillExists.goneAt !== undefined) return;
        await db.thumbs.put({
          itemKey: key,
          blob,
          mime: blob.type,
          savedAt: Date.now(),
        });
      });
    } catch {
      if (myGen === generation) {
        failed.add(key);
      }
    }
  }

  function pump(): void {
    while (activeWorkers < concurrency && queue.length > 0) {
      const entry = queue.shift()!;
      queuedByKey.delete(entry.key);
      inProgress.add(entry.key);
      activeWorkers += 1;
      const myGen = generation;

      void processEntry(entry, myGen).finally(() => {
        inProgress.delete(entry.key);
        activeWorkers -= 1;
        pump();
        notifyIdleIfDone();
      });
    }
  }

  function enqueue(keys: string[], opts?: { force?: boolean }): number {
    const force = opts?.force === true;
    let added = 0;

    for (const key of keys) {
      if (force) {
        failed.delete(key);
      } else if (failed.has(key)) {
        continue;
      }

      const existingQueued = queuedByKey.get(key);
      if (existingQueued) {
        if (force) {
          existingQueued.force = true;
        }
        continue;
      }
      if (inProgress.has(key)) {
        continue;
      }

      const entry: QueueEntry = { key, force };
      queue.push(entry);
      queuedByKey.set(key, entry);
      added += 1;
    }

    if (added > 0) {
      pump();
    }
    return added;
  }

  async function enqueueMissing(): Promise<number> {
    const [items, thumbKeys] = await Promise.all([
      db.items.toArray(),
      db.thumbs.toCollection().primaryKeys(),
    ]);
    const thumbSet = new Set(thumbKeys);
    const missing = items
      .filter((item) => item.goneAt === undefined && !thumbSet.has(item.key))
      .map((item) => item.key);
    return enqueue(missing);
  }

  async function clear(): Promise<ClearThumbCacheCounts> {
    generation += 1;
    queue.length = 0;
    queuedByKey.clear();
    failed.clear();

    const result = await db.transaction(
      'rw',
      db.items,
      db.thumbs,
      async () => {
        const [items, thumbKeys] = await Promise.all([
          db.items.toArray(),
          db.thumbs.toCollection().primaryKeys(),
        ]);
        const protectedKeys = new Set<string>();
        for (const item of items) {
          if (item.goneAt !== undefined) {
            protectedKeys.add(item.key);
          }
        }
        const toDelete: string[] = [];
        let kept = 0;
        for (const key of thumbKeys) {
          if (protectedKeys.has(key)) {
            kept += 1;
          } else {
            toDelete.push(key);
          }
        }
        if (toDelete.length > 0) {
          await db.thumbs.bulkDelete(toDelete);
        }
        return { removed: toDelete.length, kept };
      },
    );

    notifyIdleIfDone();
    return result;
  }

  function pending(): number {
    return queue.length + inProgress.size;
  }

  function idle(): Promise<void> {
    if (queue.length === 0 && activeWorkers === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      idleWaiters.push(resolve);
    });
  }

  return {
    enqueue,
    enqueueMissing,
    clear,
    pending,
    idle,
  };
}
