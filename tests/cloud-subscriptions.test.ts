import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bytesToBase64,
  deriveKey,
  encryptBytes,
  randomBytes,
  SALT_BYTES,
  toBufferSource,
} from '../src/lib/backup/crypto';
import { EXPORT_FORMAT, EXPORT_VERSION, type ExportFile } from '../src/lib/backup/types';
import type { DriveFileRef, FetchPublicFileResult } from '../src/lib/cloud/drive';
import {
  addFromSubscriptions,
  checkSubscriptions,
  subscribe,
  unsubscribe,
} from '../src/lib/cloud/subscriptions';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import { UNSORTED_FOLDER_ID, type Folder, type WorkItem } from '../src/lib/types';

function makeWork(id: string, note?: string): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt: 1000,
    ...(note !== undefined ? { note } : {}),
    snapshot: {
      title: `Work ${id}`,
      userId: '10',
      userName: 'Author',
      tags: ['tag1'],
      xRestrict: 0,
      aiType: 1,
      illustType: 0,
      pageCount: 1,
      width: 800,
      height: 600,
      createDate: '2026-11-25T00:00:00Z',
      thumbUrl: `https://i.pximg.net/${id}.jpg`,
      fetchedAt: 1000,
    },
  };
}

function makeFolderExport(name: string, items: WorkItem[]): ExportFile {
  const folder: Folder = {
    id: 'remote-f1',
    name,
    categoryId: null,
    order: 0,
    createdAt: 1000,
  };
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: '2026-11-27T00:00:00.000Z',
    scope: { type: 'folder' },
    categories: [],
    folders: [folder],
    items,
    folderItems: items.map((i) => ({
      folderId: folder.id,
      itemKey: i.key,
      addedAt: 1000,
    })),
  };
}

function makeCategoryExport(name: string, items: WorkItem[]): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: '2026-11-27T00:00:00.000Z',
    scope: { type: 'category' },
    categories: [{ id: 'remote-c1', name, order: 0, createdAt: 1000 }],
    folders: [
      {
        id: 'remote-f1',
        name: 'Subfolder',
        categoryId: 'remote-c1',
        order: 0,
        createdAt: 1000,
      },
    ],
    items,
    folderItems: items.map((i) => ({
      folderId: 'remote-f1',
      itemKey: i.key,
      addedAt: 1000,
    })),
  };
}

function jsonBlob(obj: unknown): Blob {
  return new Blob([JSON.stringify(obj)], { type: 'application/json' });
}

let dbSeq = 0;
let db: PixStashDB;

beforeEach(async () => {
  dbSeq += 1;
  db = new PixStashDB(`PixStashSubsTest_${Date.now()}_${dbSeq}`);
  await db.open();
  await ensureUnsortedFolder(db);
});

afterEach(() => {
  db.close();
});

describe('subscribe and unsubscribe', () => {
  it('subscribes to a folder or category link, rejects invalid/non-part/duplicate links, and unsubscribes', async () => {
    const files = new Map<string, FetchPublicFileResult>([
      [
        'file-folder-1111111111',
        { ok: true, name: 'fav.json', blob: jsonBlob(makeFolderExport('Shared Favs', [makeWork('1')])) },
      ],
      [
        'file-all-222222222222',
        {
          ok: true,
          name: 'lib.json',
          blob: jsonBlob({
            format: EXPORT_FORMAT,
            version: EXPORT_VERSION,
            exportedAt: '2026-11-27T00:00:00.000Z',
            scope: { type: 'all' },
            categories: [],
            folders: [],
            items: [],
            folderItems: [],
          }),
        },
      ],
    ]);

    let downloadCount = 0;
    const fetchFile = async (ref: DriveFileRef): Promise<FetchPublicFileResult> => {
      downloadCount += 1;
      return files.get(ref.fileId) ?? { ok: false, error: 'notFound' };
    };

    expect(await subscribe({ db, fetchFile }, 'not a link')).toEqual({
      ok: false,
      error: 'invalidLink',
    });

    expect(
      await subscribe(
        { db, fetchFile },
        'https://drive.google.com/file/d/file-all-222222222222/view',
      ),
    ).toEqual({ ok: false, error: 'notPart' });

    const res = await subscribe(
      { db, fetchFile, now: () => 5000 },
      'https://drive.google.com/file/d/file-folder-1111111111/view?resourcekey=rk1',
    );
    expect(res).toEqual({
      ok: true,
      id: 'file-folder-1111111111',
      name: 'Shared Favs',
      kind: 'folder',
    });

    const stored = await db.subscriptions.get('file-folder-1111111111');
    expect(stored).toMatchObject({
      id: 'file-folder-1111111111',
      resourceKey: 'rk1',
      kind: 'folder',
      name: 'Shared Favs',
      status: 'ok',
      addedAt: 5000,
      checkedAt: 5000,
      updatedAt: 5000,
      order: 0,
    });
    expect(stored?.contentHash).toMatch(/^[0-9a-f]{64}$/);

    // Duplicate check happens before downloading.
    const callsBeforeDup = downloadCount;
    expect(
      await subscribe(
        { db, fetchFile },
        'https://drive.google.com/file/d/file-folder-1111111111/view',
      ),
    ).toEqual({ ok: false, error: 'alreadySubscribed' });
    expect(downloadCount).toBe(callsBeforeDup);

    // Unsubscribe
    expect(await unsubscribe({ db }, 'missing')).toEqual({
      ok: false,
      error: 'notFound',
    });
    expect(await unsubscribe({ db }, 'file-folder-1111111111')).toEqual({
      ok: true,
    });
    expect(await db.subscriptions.get('file-folder-1111111111')).toBeUndefined();
  });
});

describe('checkSubscriptions', () => {
  it('updates changed files, keeps data on gone/error/wrong-kind, and skips unchanged hashes', async () => {
    const id1 = 'file-sub-111111111111';
    const id2 = 'file-sub-222222222222';
    let current1: FetchPublicFileResult = {
      ok: true,
      name: 'a.json',
      blob: jsonBlob(makeFolderExport('Alpha', [makeWork('1')])),
    };
    let current2: FetchPublicFileResult = {
      ok: true,
      name: 'b.json',
      blob: jsonBlob(makeCategoryExport('Beta', [makeWork('2')])),
    };

    const fetchFile = async (ref: DriveFileRef): Promise<FetchPublicFileResult> => {
      if (ref.fileId === id1) return current1;
      if (ref.fileId === id2) return current2;
      return { ok: false, error: 'notFound' };
    };

    await subscribe({ db, fetchFile, now: () => 1000 }, id1);
    await subscribe({ db, fetchFile, now: () => 1000 }, id2);

    // Unchanged check
    const r1 = await checkSubscriptions({ db, fetchFile, now: () => 2000 });
    expect(r1).toEqual({ checked: 2, updated: 0, failed: 0 });
    expect((await db.subscriptions.get(id1))?.checkedAt).toBe(2000);
    expect((await db.subscriptions.get(id1))?.updatedAt).toBe(1000);

    // id1 updates, id2 goes gone (404)
    current1 = {
      ok: true,
      name: 'a.json',
      blob: jsonBlob(makeFolderExport('Alpha v2', [makeWork('1'), makeWork('3')])),
    };
    current2 = { ok: false, error: 'notFound' };

    const r2 = await checkSubscriptions({ db, fetchFile, now: () => 3000 });
    expect(r2).toEqual({ checked: 2, updated: 1, failed: 1 });

    const sub1 = await db.subscriptions.get(id1);
    expect(sub1?.status).toBe('ok');
    expect(sub1?.name).toBe('Alpha v2');
    expect(sub1?.updatedAt).toBe(3000);
    expect(sub1?.data?.items.map((i) => i.key)).toEqual(['work:1', 'work:3']);

    const sub2 = await db.subscriptions.get(id2);
    expect(sub2?.status).toBe('gone');
    expect(sub2?.data?.items.map((i) => i.key)).toEqual(['work:2']); // data preserved

    // id1 returns wrong scope kind (category instead of folder) -> error, data preserved
    current1 = {
      ok: true,
      name: 'a.json',
      blob: jsonBlob(makeCategoryExport('Wrong Kind', [makeWork('9')])),
    };
    const r3 = await checkSubscriptions({ db, fetchFile, now: () => 4000 }, [id1]);
    expect(r3).toEqual({ checked: 1, updated: 0, failed: 1 });
    const sub1After = await db.subscriptions.get(id1);
    expect(sub1After?.status).toBe('error');
    expect(sub1After?.name).toBe('Alpha v2');
    expect(sub1After?.data?.items.map((i) => i.key)).toEqual(['work:1', 'work:3']);
  });
});

describe('addFromSubscriptions', () => {
  it('copies missing items without notes from first subscription by order, adds memberships, drops Unsorted, and skips unknown keys', async () => {
    await db.folders.add({
      id: 'my-folder',
      name: 'My Folder',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });
    // Own item in Unsorted
    await db.items.add({ ...makeWork('1', 'my own note'), rating: 4 });
    await db.folderItems.add({
      folderId: UNSORTED_FOLDER_ID,
      itemKey: 'work:1',
      addedAt: 1000,
    });

    // Two subscriptions in order 0 and 1, both containing work:2 with different titles/notes
    await db.subscriptions.bulkAdd([
      {
        id: 'sub-a',
        kind: 'folder',
        name: 'First',
        data: makeFolderExport('First', [
          {
            ...makeWork('2', 'publisher note'),
            rating: 5,
            snapshot: { ...makeWork('2').snapshot, title: 'From First' },
          },
        ]),
        contentHash: 'h1',
        checkedAt: 1000,
        updatedAt: 1000,
        status: 'ok',
        addedAt: 1000,
        order: 0,
      },
      {
        id: 'sub-b',
        kind: 'folder',
        name: 'Second',
        data: makeFolderExport('Second', [
          {
            ...makeWork('2', 'other note'),
            snapshot: { ...makeWork('2').snapshot, title: 'From Second' },
          },
          makeWork('3', 'note 3'),
        ]),
        contentHash: 'h2',
        checkedAt: 1000,
        updatedAt: 1000,
        status: 'ok',
        addedAt: 1000,
        order: 1,
      },
    ]);

    expect(
      await addFromSubscriptions(db, ['work:1'], 'missing-folder', 5000),
    ).toEqual({ ok: false, error: 'unknownFolder' });

    const res = await addFromSubscriptions(
      db,
      ['work:1', 'work:2', 'work:3', 'work:missing'],
      'my-folder',
      5000,
    );
    expect(res).toEqual({
      ok: true,
      added: 2,
      existing: 1,
      addedKeys: ['work:2', 'work:3'],
    });

    // Own item kept its note and rating and was dropped from Unsorted.
    const own1 = await db.items.get('work:1');
    expect(own1?.note).toBe('my own note');
    expect(own1?.rating).toBe(4);
    expect(await db.folderItems.get([UNSORTED_FOLDER_ID, 'work:1'])).toBeUndefined();
    expect(await db.folderItems.get(['my-folder', 'work:1'])).toEqual({
      folderId: 'my-folder',
      itemKey: 'work:1',
      addedAt: 5000,
    });

    // work:2 came from sub-a (order 0), without note or rating, with addedAt = 5000.
    const copied2 = await db.items.get('work:2');
    expect(copied2?.type === 'work' && copied2.snapshot.title).toBe('From First');
    expect(copied2?.note).toBeUndefined();
    expect('note' in copied2!).toBe(false);
    expect(copied2?.rating).toBeUndefined();
    expect('rating' in copied2!).toBe(false);
    expect(copied2?.addedAt).toBe(5000);

    // work:3 came from sub-b, without note.
    const copied3 = await db.items.get('work:3');
    expect(copied3?.note).toBeUndefined();
    expect(await db.folderItems.get(['my-folder', 'work:3'])).toEqual({
      folderId: 'my-folder',
      itemKey: 'work:3',
      addedAt: 5000,
    });

    // work:missing was skipped.
    expect(await db.items.get('work:missing')).toBeUndefined();
  });
});

describe('password-protected subscriptions', () => {
  it('requires password, rejects wrong password without storing, stores encryption, decrypts updates, handles salt mismatch, and accepts plain file', async () => {
    const id = 'file-enc-sub-11111111';
    const salt1 = randomBytes(SALT_BYTES);
    const rawKey1 = await deriveKey('open-sesame', salt1, 1000);
    const encBlob = async (
      obj: unknown,
      salt: Uint8Array,
      rawKey: Uint8Array,
    ): Promise<Blob> => {
      const bytes = await encryptBytes(
        new TextEncoder().encode(JSON.stringify(obj)),
        { salt, rawKey, iterations: 1000 },
      );
      return new Blob([toBufferSource(bytes)], {
        type: 'application/octet-stream',
      });
    };

    let current: FetchPublicFileResult = {
      ok: true,
      name: 'pixstash.pixstash',
      blob: await encBlob(makeFolderExport('Locked v1', [makeWork('1')]), salt1, rawKey1),
    };
    const fetchFile = async (ref: DriveFileRef): Promise<FetchPublicFileResult> =>
      ref.fileId === id ? current : { ok: false, error: 'notFound' };

    // Without password -> passwordRequired, nothing stored.
    expect(await subscribe({ db, fetchFile }, id)).toEqual({
      ok: false,
      error: 'passwordRequired',
    });
    expect(await db.subscriptions.get(id)).toBeUndefined();

    // Wrong password -> wrongPassword, nothing stored.
    expect(await subscribe({ db, fetchFile }, id, 'nope')).toEqual({
      ok: false,
      error: 'wrongPassword',
    });
    expect(await db.subscriptions.get(id)).toBeUndefined();

    // Correct password -> succeeds and stores encryption.
    const subRes = await subscribe({ db, fetchFile, now: () => 1000 }, id, 'open-sesame');
    expect(subRes).toEqual({ ok: true, id, name: 'Locked v1', kind: 'folder' });

    const stored = await db.subscriptions.get(id);
    expect(stored?.encryption).toEqual({
      salt: bytesToBase64(salt1),
      key: bytesToBase64(rawKey1),
    });

    // Later update encrypted with same salt/key (new iv) decrypts without password.
    current = {
      ok: true,
      name: 'pixstash.pixstash',
      blob: await encBlob(
        makeFolderExport('Locked v2', [makeWork('1'), makeWork('2')]),
        salt1,
        rawKey1,
      ),
    };
    const r1 = await checkSubscriptions({ db, fetchFile, now: () => 2000 });
    expect(r1).toEqual({ checked: 1, updated: 1, failed: 0 });
    const afterUpdate = await db.subscriptions.get(id);
    expect(afterUpdate?.status).toBe('ok');
    expect(afterUpdate?.name).toBe('Locked v2');
    expect(afterUpdate?.data?.items.map((i) => i.key)).toEqual(['work:1', 'work:2']);

    // Different salt in header -> status 'error', keeps last data.
    const salt2 = randomBytes(SALT_BYTES);
    const rawKey2 = await deriveKey('open-sesame', salt2, 1000);
    current = {
      ok: true,
      name: 'pixstash.pixstash',
      blob: await encBlob(makeFolderExport('Different Salt', [makeWork('9')]), salt2, rawKey2),
    };
    const r2 = await checkSubscriptions({ db, fetchFile, now: () => 3000 });
    expect(r2).toEqual({ checked: 1, updated: 0, failed: 1 });
    const afterMismatch = await db.subscriptions.get(id);
    expect(afterMismatch?.status).toBe('error');
    expect(afterMismatch?.name).toBe('Locked v2');
    expect(afterMismatch?.data?.items.map((i) => i.key)).toEqual(['work:1', 'work:2']);

    // Protected subscription receiving a plain file -> accepted, keeps encryption.
    current = {
      ok: true,
      name: 'plain.json',
      blob: jsonBlob(makeFolderExport('Plain Now', [makeWork('3')])),
    };
    const r3 = await checkSubscriptions({ db, fetchFile, now: () => 4000 });
    expect(r3).toEqual({ checked: 1, updated: 1, failed: 0 });
    const afterPlain = await db.subscriptions.get(id);
    expect(afterPlain?.status).toBe('ok');
    expect(afterPlain?.name).toBe('Plain Now');
    expect(afterPlain?.data?.items.map((i) => i.key)).toEqual(['work:3']);
    expect(afterPlain?.encryption).toEqual({
      salt: bytesToBase64(salt1),
      key: bytesToBase64(rawKey1),
    });
  });
});
