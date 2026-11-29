import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStashStateStore,
  extractIllustIdsFromKeys,
  markerText,
} from '../src/content/markers';
import type { WorkStashState } from '../src/lib/messages';

describe('markerText', () => {
  it('returns null for missing or empty states', () => {
    expect(markerText(undefined)).toBeNull();
    expect(markerText(null)).toBeNull();
    expect(markerText({ work: false, pages: [], pageCount: 5 })).toBeNull();
  });

  it('formats work-only, images-only, and combined states', () => {
    expect(markerText({ work: true, pages: [], pageCount: 1 })).toBe('★');
    expect(markerText({ work: false, pages: [0, 2, 4], pageCount: 10 })).toBe(
      '3/10',
    );
    expect(markerText({ work: false, pages: [0, 2], pageCount: 0 })).toBe('2');
    expect(markerText({ work: true, pages: [1, 3], pageCount: 10 })).toBe(
      '★ 2/10',
    );
    expect(markerText({ work: true, pages: [1], pageCount: 0 })).toBe('★ 1');
  });
});

describe('extractIllustIdsFromKeys', () => {
  it('extracts unique illust ids from work and image keys and ignores users', () => {
    expect(
      extractIllustIdsFromKeys([
        'work:100',
        'image:100:2',
        'image:200:0',
        'user:300',
      ]).sort(),
    ).toEqual(['100', '200']);
  });
});

describe('createStashStateStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces requests within 50ms, caches results, and notifies subscribers', async () => {
    const calls: string[][] = [];
    const fetchStates = vi.fn(
      async (ids: string[]): Promise<Record<string, WorkStashState>> => {
        calls.push(ids);
        return {
          '100': { work: true, pages: [], pageCount: 1 },
        };
      },
    );

    const store = createStashStateStore(fetchStates);
    const onChange = vi.fn();
    store.subscribe(onChange);

    store.request(['100', '200']);
    store.request(['200', '300']);

    expect(fetchStates).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(50);

    expect(calls).toEqual([['100', '200', '300']]);
    expect(store.get('100')).toEqual({ work: true, pages: [], pageCount: 1 });
    expect(store.get('200')).toBeNull();
    expect(store.get('300')).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);

    // Requesting already-cached ids does not trigger another fetch.
    store.request(['100', '200']);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchStates).toHaveBeenCalledTimes(1);

    // Invalidating specific id allows refetch.
    store.invalidate(['100']);
    expect(store.get('100')).toBeUndefined();
    expect(store.get('200')).toBeNull();
    store.request(['100', '200']);
    await vi.advanceTimersByTimeAsync(50);
    expect(calls[1]).toEqual(['100']);
  });

  it('chunks large requests into batches of 500', async () => {
    const chunkSizes: number[] = [];
    const fetchStates = vi.fn(async (ids: string[]) => {
      chunkSizes.push(ids.length);
      return {};
    });

    const store = createStashStateStore(fetchStates);
    const ids = Array.from({ length: 620 }, (_, i) => String(i + 1));
    store.request(ids);

    await vi.advanceTimersByTimeAsync(50);
    expect(chunkSizes).toEqual([500, 120]);
  });

  it('re-fetches ids invalidated while a request is in flight', async () => {
    let resolveFirst!: (states: Record<string, WorkStashState>) => void;
    const fetchStates = vi
      .fn<
        (ids: string[]) => Promise<Record<string, WorkStashState>>
      >()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        '100': { work: true, pages: [], pageCount: 1 },
      });

    const store = createStashStateStore(fetchStates);
    const onChange = vi.fn(() => {
      if (store.get('100') === undefined) {
        store.request(['100']);
      }
    });
    store.subscribe(onChange);

    store.request(['100']);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchStates).toHaveBeenCalledTimes(1);

    // Invalidate while the first fetch is still in flight.
    store.invalidate(['100']);

    // Stale response resolves and is discarded; a fresh fetch must follow.
    resolveFirst({ '100': { work: false, pages: [], pageCount: 1 } });
    await vi.advanceTimersByTimeAsync(50);

    expect(fetchStates).toHaveBeenCalledTimes(2);
    expect(store.get('100')).toEqual({ work: true, pages: [], pageCount: 1 });
  });
});
