// Subscriptions to published Google Drive categories and folders. See docs/SPEC.md section 13.6.

import {
  bytesToBase64,
  decryptBytes,
  isEncrypted,
  toBufferSource,
} from '../backup/crypto';
import type { ExportFile } from '../backup/types';
import { readBackupFile } from '../backup/zip';
import type { PixStashDB } from '../db';
import type { OkResult, SubscribeResult } from '../messages';
import { dropUnsortedIfFiled } from '../repo';
import type { FolderItem, Item } from '../types';
import { fetchPublicFile, parseDriveLink, type DriveError } from './drive';
import type {
  CloudEncryption,
  PartKind,
  Subscription,
  SubscriptionStatus,
} from './types';

export interface SubscriptionDeps {
  db: PixStashDB;
  fetchFile?: typeof fetchPublicFile;
  now?: () => number;
}

const GONE_ERRORS = new Set<DriveError>([
  'notFound',
  'unavailable',
  'forbidden',
]);

async function sha256HexBytes(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

function partNameFromFile(kind: PartKind, file: ExportFile): string {
  if (kind === 'category') {
    return file.categories[0]?.name ?? '';
  }
  return file.folders[0]?.name ?? '';
}

export async function subscribe(
  deps: SubscriptionDeps,
  link: string,
  password?: string,
): Promise<SubscribeResult> {
  const { db } = deps;
  const fetchFile = deps.fetchFile ?? fetchPublicFile;
  const nowFn = deps.now ?? Date.now;

  const ref = parseDriveLink(link);
  if (!ref) {
    return { ok: false, error: 'invalidLink' };
  }

  const already = await db.subscriptions.get(ref.fileId);
  if (already) {
    return { ok: false, error: 'alreadySubscribed' };
  }

  const fetched = await fetchFile(ref);
  if (!fetched.ok) {
    return {
      ok: false,
      error: fetched.error,
      ...(fetched.message ? { message: fetched.message } : {}),
    };
  }

  const rawBuffer = await fetched.blob.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuffer);
  let encryption: CloudEncryption | undefined;
  let parseBlob: Blob = fetched.blob;

  if (isEncrypted(rawBytes)) {
    const dec = await decryptBytes(
      rawBytes,
      password !== undefined ? { password } : undefined,
    );
    if (!dec.ok) {
      return { ok: false, error: dec.error };
    }
    encryption = {
      salt: dec.header.salt,
      key: bytesToBase64(dec.rawKey),
    };
    parseBlob = new Blob([toBufferSource(dec.plaintext)]);
  }

  const parsed = await readBackupFile(parseBlob);
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      ...(parsed.message ? { message: parsed.message } : {}),
    };
  }

  const file = parsed.data.file;
  if (file.scope.type !== 'category' && file.scope.type !== 'folder') {
    return { ok: false, error: 'notPart' };
  }

  const kind: PartKind = file.scope.type;
  const name = partNameFromFile(kind, file);
  const contentHash = await sha256HexBytes(rawBuffer);

  return db.transaction('rw', db.subscriptions, async () => {
    const existing = await db.subscriptions.get(ref.fileId);
    if (existing) {
      return { ok: false, error: 'alreadySubscribed' };
    }

    const all = await db.subscriptions.toArray();
    const order =
      all.length > 0 ? Math.max(...all.map((s) => s.order)) + 1 : 0;
    const nowTs = nowFn();

    const record: Subscription = {
      id: ref.fileId,
      ...(ref.resourceKey ? { resourceKey: ref.resourceKey } : {}),
      kind,
      name,
      data: file,
      contentHash,
      checkedAt: nowTs,
      updatedAt: nowTs,
      status: 'ok',
      addedAt: nowTs,
      order,
      ...(encryption ? { encryption } : {}),
    };
    await db.subscriptions.add(record);
    return { ok: true, id: record.id, name: record.name, kind: record.kind };
  });
}

export async function checkSubscriptions(
  deps: SubscriptionDeps,
  ids?: string[],
): Promise<{ checked: number; updated: number; failed: number }> {
  const { db } = deps;
  const fetchFile = deps.fetchFile ?? fetchPublicFile;
  const nowFn = deps.now ?? Date.now;

  const all = await db.subscriptions.orderBy('order').toArray();
  const idSet = ids ? new Set(ids) : null;
  const targets = idSet ? all.filter((s) => idSet.has(s.id)) : all;

  let checked = 0;
  let updated = 0;
  let failed = 0;

  for (const sub of targets) {
    checked += 1;
    const nowTs = nowFn();

    const fetched = await fetchFile({
      fileId: sub.id,
      ...(sub.resourceKey ? { resourceKey: sub.resourceKey } : {}),
    });

    if (!fetched.ok) {
      const status: SubscriptionStatus = GONE_ERRORS.has(fetched.error)
        ? 'gone'
        : 'error';
      await db.subscriptions.update(sub.id, { status, checkedAt: nowTs });
      failed += 1;
      continue;
    }

    const hash = await sha256HexBytes(await fetched.blob.arrayBuffer());
    if (hash === sub.contentHash && sub.data !== null) {
      await db.subscriptions.update(sub.id, {
        status: 'ok',
        checkedAt: nowTs,
      });
      continue;
    }

    const parsed = await readBackupFile(
      fetched.blob,
      sub.encryption ? { key: sub.encryption } : undefined,
    );
    if (!parsed.ok || parsed.data.file.scope.type !== sub.kind) {
      await db.subscriptions.update(sub.id, {
        status: 'error',
        checkedAt: nowTs,
      });
      failed += 1;
      continue;
    }

    const file = parsed.data.file;
    const name = partNameFromFile(sub.kind, file);
    await db.subscriptions.update(sub.id, {
      data: file,
      name,
      contentHash: hash,
      checkedAt: nowTs,
      updatedAt: nowTs,
      status: 'ok',
    });
    updated += 1;
  }

  return { checked, updated, failed };
}

export async function unsubscribe(
  deps: { db: PixStashDB },
  id: string,
): Promise<OkResult> {
  const existing = await deps.db.subscriptions.get(id);
  if (!existing) {
    return { ok: false, error: 'notFound' };
  }
  await deps.db.subscriptions.delete(id);
  return { ok: true };
}

export async function addFromSubscriptions(
  db: PixStashDB,
  keys: string[],
  folderId: string,
  now = Date.now(),
): Promise<
  | { ok: true; added: number; existing: number; addedKeys: string[] }
  | { ok: false; error: 'unknownFolder' }
> {
  const uniqueKeys = [...new Set(keys)];

  return db.transaction(
    'rw',
    [db.items, db.folderItems, db.folders, db.subscriptions],
    async () => {
      const folder = await db.folders.get(folderId);
      if (!folder) {
        return { ok: false, error: 'unknownFolder' };
      }

      if (uniqueKeys.length === 0) {
        return { ok: true, added: 0, existing: 0, addedKeys: [] };
      }

      const existingItems = await db.items.bulkGet(uniqueKeys);
      const ownKeys: string[] = [];
      const missingKeys: string[] = [];
      for (let i = 0; i < uniqueKeys.length; i += 1) {
        if (existingItems[i] !== undefined) {
          ownKeys.push(uniqueKeys[i]!);
        } else {
          missingKeys.push(uniqueKeys[i]!);
        }
      }

      const addedItems: Item[] = [];
      const addedKeys: string[] = [];
      if (missingKeys.length > 0) {
        const missingSet = new Set(missingKeys);
        const found = new Map<string, Item>();
        const subs = await db.subscriptions.orderBy('order').toArray();
        for (const sub of subs) {
          if (!sub.data) continue;
          for (const item of sub.data.items) {
            if (missingSet.has(item.key) && !found.has(item.key)) {
              const copy: Item = { ...item, addedAt: now };
              delete copy.note;
              delete copy.rating;
              found.set(item.key, copy);
            }
          }
          if (found.size === missingSet.size) break;
        }

        for (const key of missingKeys) {
          const item = found.get(key);
          if (item) {
            addedItems.push(item);
            addedKeys.push(key);
          }
        }

        if (addedItems.length > 0) {
          await db.items.bulkAdd(addedItems);
        }
      }

      const targetKeys = [...ownKeys, ...addedKeys];
      if (targetKeys.length > 0) {
        const existingMemberships = await db.folderItems.bulkGet(
          targetKeys.map((k): [string, string] => [folderId, k]),
        );
        const toAdd: FolderItem[] = [];
        for (let i = 0; i < targetKeys.length; i += 1) {
          if (existingMemberships[i] === undefined) {
            toAdd.push({
              folderId,
              itemKey: targetKeys[i]!,
              addedAt: now,
            });
          }
        }
        if (toAdd.length > 0) {
          await db.folderItems.bulkAdd(toAdd);
        }

        await dropUnsortedIfFiled(db, targetKeys);
      }

      return {
        ok: true,
        added: addedKeys.length,
        existing: ownKeys.length,
        addedKeys,
      };
    },
  );
}
