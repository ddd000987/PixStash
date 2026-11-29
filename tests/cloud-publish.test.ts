import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptBytes, isEncrypted } from '../src/lib/backup/crypto';
import {
  buildPartFile,
  partContentHash,
  partFileName,
  publishPart,
  unpublish,
  updateChangedPublications,
  updatePublication,
} from '../src/lib/cloud/publish';
import {
  CloudRequestError,
  type CloudAccount,
  type DriveClient,
  type DriveFileInfo,
} from '../src/lib/cloud/types';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type WorkItem,
} from '../src/lib/types';

class FakeDrive implements DriveClient {
  readonly files = new Map<
    string,
    { name: string; content: string | Uint8Array; version: number }
  >();
  readonly calls: string[] = [];
  private nextId = 1;
  failOn: Partial<Record<'createPartFile' | 'updateFile' | 'deleteFile', Error>> = {};

  async getAccount(): Promise<CloudAccount> {
    return { email: 'user@example.com', name: 'User' };
  }
  async findLibraryFile(): Promise<DriveFileInfo | null> {
    return null;
  }
  async getFileInfo(): Promise<DriveFileInfo | null> {
    return null;
  }
  async download(): Promise<string> {
    return '';
  }
  async createLibraryFile(): Promise<DriveFileInfo> {
    throw new Error('not used');
  }
  async createPartFile(
    name: string,
    content: string | Uint8Array,
  ): Promise<DriveFileInfo> {
    this.calls.push(`createPartFile:${name}`);
    if (this.failOn.createPartFile) throw this.failOn.createPartFile;
    const id = `part-${this.nextId++}`;
    this.files.set(id, { name, content, version: 1 });
    return {
      id,
      version: '1',
      modifiedTime: '2026-11-27T00:00:00Z',
      trashed: false,
    };
  }
  async updateFile(
    fileId: string,
    content: string | Uint8Array,
  ): Promise<DriveFileInfo> {
    this.calls.push(`updateFile:${fileId}`);
    if (this.failOn.updateFile) throw this.failOn.updateFile;
    const existing = this.files.get(fileId);
    if (!existing) throw new CloudRequestError('notFound', 404);
    existing.content = content;
    existing.version += 1;
    return {
      id: fileId,
      version: String(existing.version),
      modifiedTime: '2026-11-27T01:00:00Z',
      trashed: false,
    };
  }
  async deleteFile(fileId: string): Promise<void> {
    this.calls.push(`deleteFile:${fileId}`);
    if (this.failOn.deleteFile) throw this.failOn.deleteFile;
    this.files.delete(fileId);
  }
}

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

let dbSeq = 0;
let db: PixStashDB;
let drive: FakeDrive;

beforeEach(async () => {
  dbSeq += 1;
  db = new PixStashDB(`PixStashPublishTest_${Date.now()}_${dbSeq}`);
  await db.open();
  await ensureUnsortedFolder(db);
  drive = new FakeDrive();
});

afterEach(() => {
  db.close();
});

describe('partFileName', () => {
  it('sanitizes forbidden and control characters, trims, caps at 100, and falls back to pixstash', () => {
    expect(partFileName('  My/Fav:Folder*?  ')).toBe('My_Fav_Folder__.json');
    expect(partFileName('a\x00b\x1fc')).toBe('a_b_c.json');
    expect(partFileName('   ')).toBe('pixstash.json');
    const long = 'a'.repeat(120);
    expect(partFileName(long)).toBe(`${'a'.repeat(100)}.json`);
  });
});

describe('buildPartFile and partContentHash', () => {
  it('strips item notes when includeNotes is false and ignores exportedAt in hash', async () => {
    const folder: Folder = {
      id: 'f1',
      name: 'Favorites',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    };
    await db.folders.add(folder);
    await db.items.add(makeWork('1', 'secret note'));
    await db.folderItems.add({ folderId: 'f1', itemKey: 'work:1', addedAt: 1000 });

    const withoutNotes = await buildPartFile(db, 'folder', 'f1', false, new Date(1000));
    expect(withoutNotes).not.toBeNull();
    expect(withoutNotes!.items[0]!.note).toBeUndefined();
    expect('note' in withoutNotes!.items[0]!).toBe(false);

    const withNotes = await buildPartFile(db, 'folder', 'f1', true, new Date(2000));
    expect(withNotes!.items[0]!.note).toBe('secret note');

    const laterWithoutNotes = await buildPartFile(db, 'folder', 'f1', false, new Date(999999));
    expect(await partContentHash(withoutNotes!)).toBe(
      await partContentHash(laterWithoutNotes!),
    );
    expect(await partContentHash(withoutNotes!)).not.toBe(
      await partContentHash(withNotes!),
    );

    expect(await buildPartFile(db, 'folder', 'missing', false, new Date())).toBeNull();
  });

  it('strips item ratings unless includeRatings is true and preserves choice on update', async () => {
    await db.folders.add({
      id: 'f1',
      name: 'Rated',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });
    await db.items.add({ ...makeWork('1', 'a note'), rating: 5 });
    await db.folderItems.add({ folderId: 'f1', itemKey: 'work:1', addedAt: 1000 });

    const withoutRatings = await buildPartFile(
      db,
      'folder',
      'f1',
      false,
      new Date(1000),
      false,
    );
    expect(withoutRatings!.items[0]!.rating).toBeUndefined();
    expect('rating' in withoutRatings!.items[0]!).toBe(false);

    const withRatings = await buildPartFile(
      db,
      'folder',
      'f1',
      false,
      new Date(1000),
      true,
    );
    expect(withRatings!.items[0]!.rating).toBe(5);
    expect('note' in withRatings!.items[0]!).toBe(false);

    // Publish with includeRatings: true -> uploaded JSON has rating and stored pub records it
    const pubRes = await publishPart(
      { db, drive, now: () => 1000 },
      { kind: 'folder', sourceId: 'f1', includeNotes: false, includeRatings: true },
    );
    expect(pubRes.ok).toBe(true);
    if (!pubRes.ok) return;
    expect(pubRes.publication.includeRatings).toBe(true);
    const uploaded1 = JSON.parse(
      drive.files.get(pubRes.publication.id)!.content as string,
    );
    expect(uploaded1.items[0].rating).toBe(5);

    // Change rating -> updatePublication uses stored includeRatings: true and uploads new rating
    await db.items.update('work:1', { rating: 2 });
    const upd = await updatePublication(
      { db, drive, now: () => 2000 },
      pubRes.publication.id,
    );
    expect(upd).toEqual({ ok: true, changed: true });
    const uploaded2 = JSON.parse(
      drive.files.get(pubRes.publication.id)!.content as string,
    );
    expect(uploaded2.items[0].rating).toBe(2);

    // Legacy publication without includeRatings defaults to false and strips rating on update
    await db.publications.update(pubRes.publication.id, {
      includeRatings: undefined,
    });
    const updLegacy = await updatePublication(
      { db, drive, now: () => 3000 },
      pubRes.publication.id,
    );
    expect(updLegacy).toEqual({ ok: true, changed: true });
    const uploaded3 = JSON.parse(
      drive.files.get(pubRes.publication.id)!.content as string,
    );
    expect('rating' in uploaded3.items[0]).toBe(false);
  });
});

describe('publishPart, updatePublication, unpublish, updateChangedPublications', () => {
  it('publishes a folder, rejects Unsorted, missing source, and duplicates', async () => {
    await expect(
      publishPart(
        { db, drive, now: () => 5000 },
        { kind: 'folder', sourceId: UNSORTED_FOLDER_ID, includeNotes: false },
      ),
    ).resolves.toEqual({ ok: false, error: 'builtinFolder' });

    await expect(
      publishPart(
        { db, drive, now: () => 5000 },
        { kind: 'folder', sourceId: 'nope', includeNotes: false },
      ),
    ).resolves.toEqual({ ok: false, error: 'notFound' });

    await db.folders.add({
      id: 'f1',
      name: 'Sketches',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });
    await db.items.add(makeWork('1', 'private'));
    await db.folderItems.add({ folderId: 'f1', itemKey: 'work:1', addedAt: 1000 });

    const res = await publishPart(
      { db, drive, now: () => 5000 },
      { kind: 'folder', sourceId: 'f1', includeNotes: false },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.publication).toMatchObject({
      id: 'part-1',
      kind: 'folder',
      sourceId: 'f1',
      name: 'Sketches',
      includeNotes: false,
      publishedAt: 5000,
      updatedAt: 5000,
    });
    expect(res.link).toBe('https://drive.google.com/file/d/part-1/view?usp=sharing');

    const stored = await db.publications.get('part-1');
    expect(stored).toEqual(res.publication);

    const dup = await publishPart(
      { db, drive, now: () => 6000 },
      { kind: 'folder', sourceId: 'f1', includeNotes: true },
    );
    expect(dup).toEqual({ ok: false, error: 'alreadyPublished' });
  });

  it('skips upload when hash is unchanged, uploads on change or force, and handles sourceDeleted', async () => {
    const cat: Category = { id: 'c1', name: 'Art', order: 0, createdAt: 1000 };
    const folder: Folder = {
      id: 'f1',
      name: 'Favs',
      categoryId: 'c1',
      order: 0,
      createdAt: 1000,
    };
    await db.categories.add(cat);
    await db.folders.add(folder);
    await db.items.add(makeWork('1'));
    await db.folderItems.add({ folderId: 'f1', itemKey: 'work:1', addedAt: 1000 });

    const pub = await publishPart(
      { db, drive, now: () => 1000 },
      { kind: 'category', sourceId: 'c1', includeNotes: true },
    );
    expect(pub.ok).toBe(true);
    if (!pub.ok) return;

    drive.calls.length = 0;
    const unchanged = await updatePublication({ db, drive, now: () => 2000 }, pub.publication.id);
    expect(unchanged).toEqual({ ok: true, changed: false });
    expect(drive.calls).toEqual([]);

    const forced = await updatePublication(
      { db, drive, now: () => 2500 },
      pub.publication.id,
      { force: true },
    );
    expect(forced).toEqual({ ok: true, changed: true });
    expect(drive.calls).toEqual([`updateFile:${pub.publication.id}`]);

    // Rename category -> content hash changes -> uploads and updates name/updatedAt.
    await db.categories.update('c1', { name: 'Best Art' });
    const changed = await updatePublication({ db, drive, now: () => 3000 }, pub.publication.id);
    expect(changed).toEqual({ ok: true, changed: true });
    const updatedRec = await db.publications.get(pub.publication.id);
    expect(updatedRec?.name).toBe('Best Art');
    expect(updatedRec?.updatedAt).toBe(3000);

    // Delete source -> sourceDeleted.
    await db.categories.delete('c1');
    const deleted = await updatePublication({ db, drive, now: () => 4000 }, pub.publication.id);
    expect(deleted).toEqual({ ok: false, error: 'sourceDeleted' });

    // Missing publication -> notFound.
    expect(await updatePublication({ db, drive }, 'missing')).toEqual({
      ok: false,
      error: 'notFound',
    });
  });

  it('unpublishes by deleting Drive file and DB record', async () => {
    await db.folders.add({
      id: 'f1',
      name: 'Temp',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });
    const pub = await publishPart(
      { db, drive, now: () => 1000 },
      { kind: 'folder', sourceId: 'f1', includeNotes: false },
    );
    if (!pub.ok) throw new Error('expected ok');

    expect(await unpublish({ db, drive }, 'missing')).toEqual({
      ok: false,
      error: 'notFound',
    });

    const res = await unpublish({ db, drive }, pub.publication.id);
    expect(res).toEqual({ ok: true });
    expect(drive.files.has(pub.publication.id)).toBe(false);
    expect(await db.publications.get(pub.publication.id)).toBeUndefined();
  });

  it('updateChangedPublications updates changed existing sources, skips deleted sources, and records failures without throwing', async () => {
    await db.folders.bulkAdd([
      { id: 'f1', name: 'One', categoryId: null, order: 1, createdAt: 1000 },
      { id: 'f2', name: 'Two', categoryId: null, order: 2, createdAt: 1000 },
      { id: 'f3', name: 'Three', categoryId: null, order: 3, createdAt: 1000 },
    ]);
    const p1 = await publishPart({ db, drive, now: () => 1000 }, { kind: 'folder', sourceId: 'f1', includeNotes: false });
    const p2 = await publishPart({ db, drive, now: () => 1000 }, { kind: 'folder', sourceId: 'f2', includeNotes: false });
    await publishPart({ db, drive, now: () => 1000 }, { kind: 'folder', sourceId: 'f3', includeNotes: false });
    if (!p1.ok || !p2.ok) throw new Error('expected ok');

    // f1 changed, f2 unchanged, f3 deleted.
    await db.folders.update('f1', { name: 'One Renamed' });
    await db.folders.delete('f3');

    const res = await updateChangedPublications({ db, drive, now: () => 2000 });
    expect(res).toEqual({ updated: 1, failed: 0 });

    // Simulate Drive error on next change.
    await db.folders.update('f2', { name: 'Two Renamed' });
    drive.failOn.updateFile = new CloudRequestError('rateLimited', 429);
    const failRes = await updateChangedPublications({ db, drive, now: () => 3000 });
    expect(failRes).toEqual({ updated: 0, failed: 1, lastError: 'rateLimited' });
  });

  it('publishes and updates a password-protected folder as pixstash.pixstash with reused salt/key and new IV', async () => {
    await db.folders.add({
      id: 'f1',
      name: 'Secret Folder',
      categoryId: null,
      order: 1,
      createdAt: 1000,
    });
    await db.items.add(makeWork('1'));
    await db.folderItems.add({ folderId: 'f1', itemKey: 'work:1', addedAt: 1000 });

    const pub = await publishPart(
      { db, drive, now: () => 1000, pbkdf2Iterations: 1000 },
      { kind: 'folder', sourceId: 'f1', includeNotes: false, password: 'secret!' },
    );
    expect(pub.ok).toBe(true);
    if (!pub.ok) return;

    expect(pub.publication.encryption).toBeDefined();
    expect(pub.publication.encryption!.salt.length).toBeGreaterThan(0);
    expect(pub.publication.encryption!.key.length).toBeGreaterThan(0);

    const uploaded1 = drive.files.get(pub.publication.id);
    expect(uploaded1?.name).toBe('pixstash.pixstash');
    expect(uploaded1?.content).toBeInstanceOf(Uint8Array);
    const bytes1 = uploaded1!.content as Uint8Array;
    expect(isEncrypted(bytes1)).toBe(true);

    const dec1 = await decryptBytes(bytes1, { password: 'secret!' });
    expect(dec1.ok).toBe(true);
    if (!dec1.ok) return;
    expect(dec1.header.salt).toBe(pub.publication.encryption!.salt);
    const parsed1 = JSON.parse(new TextDecoder().decode(dec1.plaintext));
    expect(parsed1.folders[0].name).toBe('Secret Folder');

    // Update after renaming folder: reuses salt/key, writes new IV.
    await db.folders.update('f1', { name: 'Secret Folder v2' });
    const upd = await updatePublication(
      { db, drive, now: () => 2000, pbkdf2Iterations: 1000 },
      pub.publication.id,
    );
    expect(upd).toEqual({ ok: true, changed: true });

    const bytes2 = drive.files.get(pub.publication.id)!.content as Uint8Array;
    expect(isEncrypted(bytes2)).toBe(true);
    const dec2 = await decryptBytes(bytes2, {
      salt: pub.publication.encryption!.salt,
      rawKey: pub.publication.encryption!.key,
    });
    expect(dec2.ok).toBe(true);
    if (!dec2.ok) return;
    expect(dec2.header.salt).toBe(dec1.header.salt);
    expect(dec2.header.iv).not.toBe(dec1.header.iv);
    const parsed2 = JSON.parse(new TextDecoder().decode(dec2.plaintext));
    expect(parsed2.folders[0].name).toBe('Secret Folder v2');
  });
});
