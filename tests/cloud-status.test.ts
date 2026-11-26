import { describe, expect, it, vi } from 'vitest';
import type { StorageAreaLike } from '../src/lib/cloud/auth';
import {
  SYNC_STATUS_STORAGE_KEY,
  clearSyncStatus,
  getSyncStatus,
  onSyncStatusChanged,
  setSyncStatus,
  type StorageChangeListener,
  type StorageOnChangedLike,
  type SyncStatus,
} from '../src/lib/cloud/status';

function createFakeStorage() {
  const data = new Map<string, unknown>();
  const listeners = new Set<StorageChangeListener>();

  const emit = (key: string, newValue: unknown, areaName = 'local') => {
    for (const listener of listeners) {
      listener({ [key]: { newValue } }, areaName);
    }
  };

  const area: StorageAreaLike = {
    async get(key: string) {
      return data.has(key) ? { [key]: data.get(key) } : {};
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, v);
        emit(k, v);
      }
    },
    async remove(key: string) {
      data.delete(key);
      emit(key, undefined);
    },
  };

  const onChanged: StorageOnChangedLike = {
    addListener(listener) {
      listeners.add(listener);
    },
    removeListener(listener) {
      listeners.delete(listener);
    },
  };

  return { data, area, onChanged, emit };
}

describe('cloud sync status storage', () => {
  it('returns default idle status when nothing is stored', async () => {
    const { area } = createFakeStorage();
    expect(await getSyncStatus(area)).toEqual({ running: false });
  });

  it('merges partial patches and clears optional error fields when set to undefined', async () => {
    const { area } = createFakeStorage();

    await setSyncStatus({ running: true }, area);
    expect(await getSyncStatus(area)).toEqual({ running: true });

    await setSyncStatus(
      {
        running: false,
        lastAt: 1000,
        lastError: 'network',
        lastMessage: 'offline',
      },
      area,
    );
    expect(await getSyncStatus(area)).toEqual({
      running: false,
      lastAt: 1000,
      lastError: 'network',
      lastMessage: 'offline',
    });

    await setSyncStatus({ running: true }, area);
    expect(await getSyncStatus(area)).toEqual({
      running: true,
      lastAt: 1000,
      lastError: 'network',
      lastMessage: 'offline',
    });

    await setSyncStatus(
      {
        running: false,
        lastAt: 2000,
        lastSuccessAt: 2000,
        lastError: undefined,
        lastMessage: undefined,
      },
      area,
    );
    const afterSuccess = await getSyncStatus(area);
    expect(afterSuccess).toEqual({
      running: false,
      lastAt: 2000,
      lastSuccessAt: 2000,
    });
    expect('lastError' in afterSuccess).toBe(false);
    expect('lastMessage' in afterSuccess).toBe(false);

    // Subsequent failure keeps lastSuccessAt.
    await setSyncStatus(
      { running: false, lastAt: 3000, lastError: 'authRequired' },
      area,
    );
    expect(await getSyncStatus(area)).toEqual({
      running: false,
      lastAt: 3000,
      lastSuccessAt: 2000,
      lastError: 'authRequired',
    });
  });

  it('notifies listeners only for local cloudSyncStatus changes and unsubscribes cleanly', async () => {
    const { area, onChanged, emit } = createFakeStorage();
    const received: SyncStatus[] = [];
    const listener = vi.fn((status: SyncStatus) => received.push(status));

    const unsubscribe = onSyncStatusChanged(listener, onChanged);

    emit('otherKey', { running: true }, 'local');
    emit(SYNC_STATUS_STORAGE_KEY, { running: true }, 'session');
    expect(listener).not.toHaveBeenCalled();

    await setSyncStatus({ running: true }, area);
    await clearSyncStatus(area);

    expect(received).toEqual([{ running: true }, { running: false }]);

    unsubscribe();
    await setSyncStatus({ running: true }, area);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('resets to default status after clearSyncStatus', async () => {
    const { area, data } = createFakeStorage();
    await setSyncStatus({ running: false, lastAt: 500, lastSuccessAt: 500 }, area);
    expect(data.has(SYNC_STATUS_STORAGE_KEY)).toBe(true);

    await clearSyncStatus(area);
    expect(data.has(SYNC_STATUS_STORAGE_KEY)).toBe(false);
    expect(await getSyncStatus(area)).toEqual({ running: false });
  });
});
