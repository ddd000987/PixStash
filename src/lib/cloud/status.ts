// Sync status persisted in chrome.storage.local. See docs/SPEC.md section 13.4.

import type { StorageAreaLike } from './auth';

export const SYNC_STATUS_STORAGE_KEY = 'cloudSyncStatus';

export interface SyncStatus {
  running: boolean;
  /** Last finished attempt. */
  lastAt?: number;
  lastSuccessAt?: number;
  /** Error code of the last attempt; absent after a success. */
  lastError?: string;
  lastMessage?: string;
  /** Error code from automatic publication updates after sync; absent on success. */
  publishError?: string;
}

export interface StorageChangeListener {
  (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ): void;
}

export interface StorageOnChangedLike {
  addListener(listener: StorageChangeListener): void;
  removeListener(listener: StorageChangeListener): void;
}

function defaultStorage(): StorageAreaLike {
  return browser.storage.local;
}

function defaultOnChanged(): StorageOnChangedLike {
  return browser.storage.onChanged;
}

function parseSyncStatus(raw: unknown): SyncStatus {
  if (!raw || typeof raw !== 'object') {
    return { running: false };
  }
  const rec = raw as Record<string, unknown>;
  const status: SyncStatus = {
    running: rec.running === true,
  };
  if (typeof rec.lastAt === 'number' && Number.isFinite(rec.lastAt)) {
    status.lastAt = rec.lastAt;
  }
  if (
    typeof rec.lastSuccessAt === 'number' &&
    Number.isFinite(rec.lastSuccessAt)
  ) {
    status.lastSuccessAt = rec.lastSuccessAt;
  }
  if (typeof rec.lastError === 'string' && rec.lastError.length > 0) {
    status.lastError = rec.lastError;
  }
  if (typeof rec.lastMessage === 'string' && rec.lastMessage.length > 0) {
    status.lastMessage = rec.lastMessage;
  }
  if (typeof rec.publishError === 'string' && rec.publishError.length > 0) {
    status.publishError = rec.publishError;
  }
  return status;
}

export async function getSyncStatus(
  storage: StorageAreaLike = defaultStorage(),
): Promise<SyncStatus> {
  const res = await storage.get(SYNC_STATUS_STORAGE_KEY);
  return parseSyncStatus(res[SYNC_STATUS_STORAGE_KEY]);
}

export async function setSyncStatus(
  patch: Partial<SyncStatus>,
  storage: StorageAreaLike = defaultStorage(),
): Promise<void> {
  const current = await getSyncStatus(storage);
  const next: SyncStatus = {
    running: patch.running !== undefined ? patch.running : current.running,
  };

  const lastAt = 'lastAt' in patch ? patch.lastAt : current.lastAt;
  if (typeof lastAt === 'number' && Number.isFinite(lastAt)) {
    next.lastAt = lastAt;
  }

  const lastSuccessAt =
    'lastSuccessAt' in patch ? patch.lastSuccessAt : current.lastSuccessAt;
  if (typeof lastSuccessAt === 'number' && Number.isFinite(lastSuccessAt)) {
    next.lastSuccessAt = lastSuccessAt;
  }

  const lastError = 'lastError' in patch ? patch.lastError : current.lastError;
  if (typeof lastError === 'string' && lastError.length > 0) {
    next.lastError = lastError;
  }

  const lastMessage =
    'lastMessage' in patch ? patch.lastMessage : current.lastMessage;
  if (typeof lastMessage === 'string' && lastMessage.length > 0) {
    next.lastMessage = lastMessage;
  }

  const publishError =
    'publishError' in patch ? patch.publishError : current.publishError;
  if (typeof publishError === 'string' && publishError.length > 0) {
    next.publishError = publishError;
  }

  await storage.set({ [SYNC_STATUS_STORAGE_KEY]: next });
}

export function onSyncStatusChanged(
  listener: (s: SyncStatus) => void,
  onChanged: StorageOnChangedLike = defaultOnChanged(),
): () => void {
  const handler: StorageChangeListener = (changes, areaName) => {
    if (areaName !== 'local') return;
    const change = changes[SYNC_STATUS_STORAGE_KEY];
    if (!change) return;
    listener(parseSyncStatus(change.newValue));
  };
  onChanged.addListener(handler);
  return () => {
    onChanged.removeListener(handler);
  };
}

export async function clearSyncStatus(
  storage: StorageAreaLike = defaultStorage(),
): Promise<void> {
  await storage.remove(SYNC_STATUS_STORAGE_KEY);
}
