import type { Thumb } from '../types';

export interface ThumbTableLike {
  bulkGet(keys: string[]): Promise<(Thumb | undefined)[]>;
}

export interface ThumbDbLike {
  thumbs: ThumbTableLike;
}

export interface ThumbLoaderOptions {
  max?: number;
}

export interface ThumbLoader {
  /** undefined = not loaded yet, null = missing in DB, string = object URL */
  get(key: string): string | null | undefined;
  request(keys: readonly string[]): void;
  subscribe(cb: () => void): () => void;
  invalidateMissing(): void;
  dispose(): void;
}

export function createThumbLoader(
  db: ThumbDbLike,
  options: ThumbLoaderOptions = {},
): ThumbLoader {
  const max = Math.max(1, options.max ?? 800);
  // Map preserves insertion order; oldest entries are first (LRU).
  const cache = new Map<string, string | null>();
  const pending = new Set<string>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  let scheduled = false;
  let disposed = false;

  function notify(): void {
    for (const cb of listeners) {
      cb();
    }
  }

  function touch(key: string, value: string | null): void {
    cache.delete(key);
    cache.set(key, value);
    evictIfNeeded();
  }

  function evictIfNeeded(): void {
    while (cache.size > max) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (typeof oldestVal === 'string') {
        URL.revokeObjectURL(oldestVal);
      }
    }
  }

  function flush(): void {
    scheduled = false;
    if (disposed || pending.size === 0) return;

    const batch = Array.from(pending);
    pending.clear();
    for (const key of batch) {
      inFlight.add(key);
    }

    void db.thumbs
      .bulkGet(batch)
      .then((rows) => {
        if (disposed) return;

        let changed = false;
        for (let i = 0; i < batch.length; i++) {
          const key = batch[i]!;
          inFlight.delete(key);
          const row = rows[i];

          // If key already got a URL while in flight, keep it.
          const existing = cache.get(key);
          if (typeof existing === 'string') continue;

          if (row && row.blob) {
            const url = URL.createObjectURL(row.blob);
            touch(key, url);
            changed = true;
          } else {
            touch(key, null);
            changed = true;
          }
        }

        if (changed) notify();
      })
      .catch((err) => {
        for (const key of batch) {
          inFlight.delete(key);
        }
        console.error('Failed to load thumbnails:', err);
      });
  }

  return {
    get(key: string): string | null | undefined {
      if (!cache.has(key)) return undefined;
      const val = cache.get(key)!;
      // Refresh LRU order.
      cache.delete(key);
      cache.set(key, val);
      return val;
    },

    request(keys: readonly string[]): void {
      if (disposed) return;
      let added = false;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        if (cache.has(key) || pending.has(key) || inFlight.has(key)) continue;
        pending.add(key);
        added = true;
      }
      if (added && !scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    },

    subscribe(cb: () => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    invalidateMissing(): void {
      if (disposed) return;
      let removed = false;
      for (const [key, val] of cache) {
        if (val === null) {
          cache.delete(key);
          removed = true;
        }
      }
      if (removed) notify();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const val of cache.values()) {
        if (typeof val === 'string') {
          URL.revokeObjectURL(val);
        }
      }
      cache.clear();
      pending.clear();
      inFlight.clear();
      listeners.clear();
    },
  };
}
