import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXPORT_FORMAT, EXPORT_VERSION } from '../src/lib/backup/types';
import { contentEquals, type SyncContent } from '../src/lib/cloud/merge';
import {
  clearSyncState,
  contentToJson,
  getSyncState,
  parseRemote,
  readLocalContent,
  syncLibrary,
} from '../src/lib/cloud/sync';
import {
  CloudRequestError,
  type CloudAccount,
  type DriveClient,
  type DriveFileInfo,
  type Publication,
  type SubscriptionRef,
} from '../src/lib/cloud/types';
import { ensureUnsortedFolder, PixStashDB } from '../src/lib/db';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type FolderItem,
  type WorkItem,
  type WorkSnapshot,
} from '../src/lib/types';

interface FakeFile {
  content: string;
  version: string;
  trashed: boolean;
  modifiedTime: string;
}

class FakeDrive implements DriveClient {
  readonly files = new Map<string, FakeFile>();
  readonly calls: string[] = [];
  private nextId = 1;
  private bumpAfterDownloadRemaining = 0;
  private bumpTransform?: (content: string) => string;
  failWith: Error | null = null;
  delayDownloadMs = 0;

  seedFile(
    content: string,
    opts?: { id?: string; version?: string; trashed?: boolean },
  ): DriveFileInfo {
    const id = opts?.id ?? `file-${this.nextId++}`;
    const version = opts?.version ?? '1';
    const trashed = opts?.trashed ?? false;
    const modifiedTime = '2026-11-26T00:00:00.000Z';
    this.files.set(id, { content, version, trashed, modifiedTime });
    return { id, version, trashed, modifiedTime };
  }

  /** Bump a file's version right after download (before pre-upload check). */
  bumpAfterDownload(
    times: number,
    transform?: (content: string) => string,
  ): void {
    this.bumpAfterDownloadRemaining = times;
    this.bumpTransform = transform;
  }

  private checkFailure(): void {
    if (this.failWith) throw this.failWith;
  }

  async getAccount(): Promise<CloudAccount> {
    this.calls.push('getAccount');
    this.checkFailure();
    return { email: 'user@example.com', name: 'Test User' };
  }

  async findLibraryFile(): Promise<DriveFileInfo | null> {
    this.calls.push('findLibraryFile');
    this.checkFailure();
    let newest: DriveFileInfo | null = null;
    for (const [id, f] of this.files) {
      if (f.trashed) continue;
      newest = {
        id,
        version: f.version,
        modifiedTime: f.modifiedTime,
        trashed: f.trashed,
      };
    }
    return newest;
  }

  async getFileInfo(fileId: string): Promise<DriveFileInfo | null> {
    this.calls.push(`getFileInfo:${fileId}`);
    this.checkFailure();
    const f = this.files.get(fileId);
    if (!f) return null;
    return {
      id: fileId,
      version: f.version,
      modifiedTime: f.modifiedTime,
      trashed: f.trashed,
    };
  }

  async download(fileId: string): Promise<string> {
    this.calls.push(`download:${fileId}`);
    this.checkFailure();
    if (this.delayDownloadMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayDownloadMs));
    }
    const f = this.files.get(fileId);
    if (!f) throw new CloudRequestError('notFound', 404);
    const snapshot = f.content;
    if (this.bumpAfterDownloadRemaining > 0) {
      this.bumpAfterDownloadRemaining -= 1;
      f.version = String(Number(f.version) + 1);
      if (this.bumpTransform) {
        f.content = this.bumpTransform(f.content);
      }
    }
    return snapshot;
  }

  async createLibraryFile(json: string): Promise<DriveFileInfo> {
    this.calls.push('createLibraryFile');
    this.checkFailure();
    return this.seedFile(json);
  }

  async updateFile(fileId: string, json: string): Promise<DriveFileInfo> {
    this.calls.push(`updateFile:${fileId}`);
    this.checkFailure();
    const f = this.files.get(fileId);
    if (!f) throw new CloudRequestError('notFound', 404);
    f.content = json;
    f.version = String(Number(f.version) + 1);
    f.modifiedTime = '2026-11-26T01:00:00.000Z';
    return {
      id: fileId,
      version: f.version,
      modifiedTime: f.modifiedTime,
      trashed: f.trashed,
    };
  }

  async createPartFile(name: string, json: string): Promise<DriveFileInfo> {
    this.calls.push(`createPartFile:${name}`);
    this.checkFailure();
    return this.seedFile(json);
  }

  async deleteFile(fileId: string): Promise<void> {
    this.calls.push(`deleteFile:${fileId}`);
    this.checkFailure();
    this.files.delete(fileId);
  }
}

function makeSnapshot(overrides: Partial<WorkSnapshot> = {}): WorkSnapshot {
  return {
    title: 'Sample',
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
    thumbUrl: 'https://i.pximg.net/sample.jpg',
    fetchedAt: 1000,
    ...overrides,
  };
}

function makeWork(id: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    key: `work:${id}`,
    type: 'work',
    pixivId: id,
    addedAt: 1000,
    snapshot: makeSnapshot({ title: `Work ${id}` }),
    ...overrides,
  };
}

function makeCategory(
  id: string,
  name: string,
  order = 0,
  createdAt = 1000,
): Category {
  return { id, name, order, createdAt };
}

function makeFolder(
  id: string,
  name: string,
  categoryId: string | null = null,
  order = 1,
  createdAt = 1000,
): Folder {
  return { id, name, categoryId, order, createdAt };
}

function makeUnsorted(createdAt = 1000): Folder {
  return {
    id: UNSORTED_FOLDER_ID,
    name: '',
    categoryId: null,
    order: 0,
    createdAt,
  };
}

function makeMembership(
  folderId: string,
  itemKey: string,
  addedAt = 1000,
): FolderItem {
  return { folderId, itemKey, addedAt };
}

let dbSeq = 0;
const openedDbs: PixStashDB[] = [];

async function openFreshDb(prefix = 'PixStashSyncTest'): Promise<PixStashDB> {
  dbSeq += 1;
  const database = new PixStashDB(`${prefix}_${Date.now()}_${dbSeq}`);
  await database.open();
  await ensureUnsortedFolder(database);
  openedDbs.push(database);
  return database;
}

function makeContent(partial: Partial<SyncContent> = {}): SyncContent {
  return {
    categories: [],
    folders: [],
    items: [],
    folderItems: [],
    publications: [],
    subscriptions: [],
    ...partial,
  };
}

async function seedDb(
  db: PixStashDB,
  partial: Partial<SyncContent>,
): Promise<void> {
  const content = makeContent(partial);
  await db.transaction(
    'rw',
    [
      db.categories,
      db.folders,
      db.items,
      db.folderItems,
      db.publications,
      db.subscriptions,
    ],
    async () => {
      await Promise.all([
        db.categories.clear(),
        db.folders.clear(),
        db.items.clear(),
        db.folderItems.clear(),
        db.publications.clear(),
        db.subscriptions.clear(),
      ]);
      if (content.categories.length) await db.categories.bulkAdd(content.categories);
      if (content.folders.length) await db.folders.bulkAdd(content.folders);
      if (content.items.length) await db.items.bulkAdd(content.items);
      if (content.folderItems.length) {
        await db.folderItems.bulkAdd(content.folderItems);
      }
      if (content.publications.length) {
        await db.publications.bulkAdd(content.publications);
      }
      if (content.subscriptions.length) {
        await db.subscriptions.bulkAdd(
          content.subscriptions.map((ref) => ({
            ...ref,
            data: null,
            contentHash: '',
            checkedAt: 0,
            updatedAt: 0,
            status: 'pending' as const,
          })),
        );
      }
    },
  );
}

function parseFakeRemote(drive: FakeDrive, fileId: string): SyncContent {
  const file = drive.files.get(fileId);
  if (!file) throw new Error(`Missing fake file ${fileId}`);
  const parsed = parseRemote(file.content);
  if (!parsed.ok) throw new Error(`Invalid remote: ${parsed.error}`);
  return parsed.content;
}

let db: PixStashDB;
let drive: FakeDrive;

beforeEach(async () => {
  db = await openFreshDb();
  drive = new FakeDrive();
});

afterEach(async () => {
  while (openedDbs.length > 0) {
    const d = openedDbs.pop()!;
    d.close();
  }
});

describe('parseRemote', () => {
  it('returns invalidRemote on malformed JSON and non-all scope', () => {
    expect(parseRemote('{not json')).toMatchObject({
      ok: false,
      error: 'invalidRemote',
    });

    const folderScope = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'folder' },
      categories: [],
      folders: [makeFolder('f1', 'Folder 1')],
      items: [],
      folderItems: [],
    });
    expect(parseRemote(folderScope)).toMatchObject({
      ok: false,
      error: 'invalidRemote',
    });
  });

  it('returns newerVersion when file version exceeds supported version', () => {
    const newer = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION + 1,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'all' },
      categories: [],
      folders: [],
      items: [],
      folderItems: [],
    });
    expect(parseRemote(newer)).toMatchObject({
      ok: false,
      error: 'newerVersion',
    });
  });
});

describe('syncLibrary', () => {
  it('first sync with no remote creates the remote file with local content', async () => {
    const localData = makeContent({
      categories: [makeCategory('c1', 'Art')],
      folders: [makeUnsorted(), makeFolder('f1', 'Favorites', 'c1')],
      items: [makeWork('1')],
      folderItems: [makeMembership('f1', 'work:1')],
    });
    await seedDb(db, localData);

    const res = await syncLibrary({ db, drive, now: () => 5000 });
    expect(res).toEqual({
      ok: true,
      outcome: 'created',
      localChanged: false,
      changedKeys: [],
      syncedAt: 5000,
      pendingSubscriptions: false,
    });

    const state = await getSyncState(db);
    expect(state).toBeDefined();
    expect(state?.syncedAt).toBe(5000);

    const remoteContent = parseFakeRemote(drive, state!.fileId);
    const localAfter = await readLocalContent(db);
    expect(contentEquals(remoteContent, localAfter)).toBe(true);
  });

  it('first sync with remote present and local empty downloads remote content', async () => {
    const remoteData = makeContent({
      categories: [makeCategory('c1', 'Art')],
      folders: [makeUnsorted(900), makeFolder('f1', 'Favorites', 'c1')],
      items: [makeWork('1'), makeWork('2')],
      folderItems: [
        makeMembership('f1', 'work:1'),
        makeMembership(UNSORTED_FOLDER_ID, 'work:2'),
      ],
    });
    drive.seedFile(contentToJson(remoteData, new Date(1000)));

    const res = await syncLibrary({ db, drive, now: () => 6000 });
    expect(res).toEqual({
      ok: true,
      outcome: 'downloaded',
      localChanged: true,
      changedKeys: ['work:1', 'work:2'],
      syncedAt: 6000,
      pendingSubscriptions: false,
    });

    const localAfter = await readLocalContent(db);
    expect(contentEquals(localAfter, remoteData)).toBe(true);
    expect(drive.calls.some((c) => c.startsWith('updateFile'))).toBe(false);
  });

  it('first sync with both non-empty requires a choice and respects useCloud, useLocal, merge', async () => {
    const localData = makeContent({
      categories: [makeCategory('c-local', 'Illustrations')],
      folders: [
        makeUnsorted(1000),
        makeFolder('f-local', 'Best', 'c-local'),
      ],
      items: [makeWork('1')],
      folderItems: [makeMembership('f-local', 'work:1')],
    });
    const remoteData = makeContent({
      categories: [makeCategory('c-remote', 'Illustrations')],
      folders: [
        makeUnsorted(900),
        makeFolder('f-remote', 'Best', 'c-remote'),
      ],
      items: [makeWork('2')],
      folderItems: [makeMembership('f-remote', 'work:2')],
    });

    // 1. No choice -> needsChoice, nothing written locally or remotely.
    await seedDb(db, localData);
    const seeded = drive.seedFile(contentToJson(remoteData, new Date(1000)));
    const needRes = await syncLibrary({ db, drive, now: () => 2000 });
    expect(needRes).toEqual({ ok: false, error: 'needsChoice' });
    expect(await getSyncState(db)).toBeUndefined();
    expect(contentEquals(await readLocalContent(db), localData)).toBe(true);
    expect(drive.files.get(seeded.id)?.version).toBe('1');

    // 2. useCloud -> replaces local with remote, no upload.
    const cloudDb = await openFreshDb('CloudChoice');
    await seedDb(cloudDb, localData);
    const cloudDrive = new FakeDrive();
    const cloudFile = cloudDrive.seedFile(
      contentToJson(remoteData, new Date(1000)),
    );
    const cloudRes = await syncLibrary(
      { db: cloudDb, drive: cloudDrive, now: () => 2100 },
      { choice: 'useCloud' },
    );
    expect(cloudRes).toEqual({
      ok: true,
      outcome: 'downloaded',
      localChanged: true,
      changedKeys: ['work:1', 'work:2'],
      syncedAt: 2100,
      pendingSubscriptions: false,
    });
    expect(contentEquals(await readLocalContent(cloudDb), remoteData)).toBe(
      true,
    );
    expect(cloudDrive.files.get(cloudFile.id)?.version).toBe('1');

    // 3. useLocal -> uploads local, overwrites remote.
    const localDb = await openFreshDb('LocalChoice');
    await seedDb(localDb, localData);
    const localDrive = new FakeDrive();
    const localFile = localDrive.seedFile(
      contentToJson(remoteData, new Date(1000)),
    );
    const localRes = await syncLibrary(
      { db: localDb, drive: localDrive, now: () => 2200 },
      { choice: 'useLocal' },
    );
    expect(localRes).toEqual({
      ok: true,
      outcome: 'uploaded',
      localChanged: false,
      changedKeys: [],
      syncedAt: 2200,
      pendingSubscriptions: false,
    });
    expect(
      contentEquals(parseFakeRemote(localDrive, localFile.id), localData),
    ).toBe(true);

    // 4. merge -> aligns same-named category & folder, keeps items from both.
    const mergeRes = await syncLibrary(
      { db, drive, now: () => 2300 },
      { choice: 'merge' },
    );
    expect(mergeRes).toEqual({
      ok: true,
      outcome: 'merged',
      localChanged: true,
      changedKeys: ['work:2'],
      syncedAt: 2300,
      pendingSubscriptions: false,
    });
    const mergedLocal = await readLocalContent(db);
    expect(mergedLocal.categories).toHaveLength(1);
    expect(mergedLocal.categories[0]!.id).toBe('c-local');
    const nonUnsorted = mergedLocal.folders.filter(
      (f) => f.id !== UNSORTED_FOLDER_ID,
    );
    expect(nonUnsorted).toHaveLength(1);
    expect(nonUnsorted[0]!.id).toBe('f-local');
    expect(mergedLocal.items.map((i) => i.key).sort()).toEqual([
      'work:1',
      'work:2',
    ]);
    expect(mergedLocal.folderItems.map((fi) => fi.folderId)).toEqual([
      'f-local',
      'f-local',
    ]);
    expect(
      contentEquals(parseFakeRemote(drive, seeded.id), mergedLocal),
    ).toBe(true);
  });

  it('second sync with no changes is upToDate with no download and no upload', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });

    const first = await syncLibrary({ db, drive, now: () => 1000 });
    expect(first.ok).toBe(true);

    drive.calls.length = 0;
    const second = await syncLibrary({ db, drive, now: () => 2000 });
    expect(second).toEqual({
      ok: true,
      outcome: 'upToDate',
      localChanged: false,
      changedKeys: [],
      syncedAt: 2000,
      pendingSubscriptions: false,
    });
    expect(drive.calls.some((c) => c.startsWith('download'))).toBe(false);
    expect(drive.calls.some((c) => c.startsWith('updateFile'))).toBe(false);
    expect((await getSyncState(db))?.syncedAt).toBe(2000);
  });

  it('handles local-only change (uploaded), remote-only change (downloaded), and both sides (merged)', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    await syncLibrary({ db, drive, now: () => 1000 });
    const fileId = (await getSyncState(db))!.fileId;

    // Local change only -> uploaded (no download).
    drive.calls.length = 0;
    await db.items.add(makeWork('2'));
    await db.folderItems.add(makeMembership(UNSORTED_FOLDER_ID, 'work:2'));
    const upRes = await syncLibrary({ db, drive, now: () => 2000 });
    expect(upRes).toEqual({
      ok: true,
      outcome: 'uploaded',
      localChanged: false,
      changedKeys: [],
      syncedAt: 2000,
      pendingSubscriptions: false,
    });
    expect(drive.calls.some((c) => c.startsWith('download'))).toBe(false);
    expect(
      parseFakeRemote(drive, fileId)
        .items.map((i) => i.key)
        .sort(),
    ).toEqual(['work:1', 'work:2']);

    // Remote change only -> downloaded (no upload).
    const remoteCurrent = parseFakeRemote(drive, fileId);
    remoteCurrent.items.push(makeWork('3'));
    remoteCurrent.folderItems.push(makeMembership(UNSORTED_FOLDER_ID, 'work:3'));
    await drive.updateFile(fileId, contentToJson(remoteCurrent, new Date(2500)));

    drive.calls.length = 0;
    const downRes = await syncLibrary({ db, drive, now: () => 3000 });
    expect(downRes).toEqual({
      ok: true,
      outcome: 'downloaded',
      localChanged: true,
      changedKeys: ['work:3'],
      syncedAt: 3000,
      pendingSubscriptions: false,
    });
    expect(drive.calls.some((c) => c.startsWith('updateFile'))).toBe(false);

    // Changes on both sides to different records -> merged.
    await db.items.add(makeWork('4'));
    await db.folderItems.add(makeMembership(UNSORTED_FOLDER_ID, 'work:4'));

    const remoteBeforeMerge = parseFakeRemote(drive, fileId);
    remoteBeforeMerge.items.push(makeWork('5'));
    remoteBeforeMerge.folderItems.push(
      makeMembership(UNSORTED_FOLDER_ID, 'work:5'),
    );
    await drive.updateFile(
      fileId,
      contentToJson(remoteBeforeMerge, new Date(3500)),
    );

    const mergeRes = await syncLibrary({ db, drive, now: () => 4000 });
    expect(mergeRes).toEqual({
      ok: true,
      outcome: 'merged',
      localChanged: true,
      changedKeys: ['work:5'],
      syncedAt: 4000,
      pendingSubscriptions: false,
    });

    const localFinal = await readLocalContent(db);
    const remoteFinal = parseFakeRemote(drive, fileId);
    expect(localFinal.items.map((i) => i.key).sort()).toEqual([
      'work:1',
      'work:2',
      'work:3',
      'work:4',
      'work:5',
    ]);
    expect(contentEquals(localFinal, remoteFinal)).toBe(true);
  });

  it('syncs two devices sharing one drive and converges both changes', async () => {
    const dbA = await openFreshDb('DeviceA');
    const dbB = await openFreshDb('DeviceB');

    await seedDb(dbA, {
      categories: [],
      folders: [makeUnsorted(), makeFolder('f1', 'Old Name')],
      items: [makeWork('1')],
      folderItems: [makeMembership('f1', 'work:1')],
    });

    // A creates remote; B downloads it.
    expect((await syncLibrary({ db: dbA, drive, now: () => 1000 })).ok).toBe(
      true,
    );
    expect((await syncLibrary({ db: dbB, drive, now: () => 1100 })).ok).toBe(
      true,
    );

    // Device A adds an item and syncs.
    await dbA.items.add(makeWork('2'));
    await dbA.folderItems.add(makeMembership('f1', 'work:2'));
    const resA1 = await syncLibrary({ db: dbA, drive, now: () => 2000 });
    expect(resA1).toMatchObject({ ok: true, outcome: 'uploaded' });

    // Device B renames the folder and syncs.
    await dbB.folders.update('f1', { name: 'New Name' });
    const resB = await syncLibrary({ db: dbB, drive, now: () => 2100 });
    expect(resB).toMatchObject({ ok: true, outcome: 'merged' });

    // Device A syncs again.
    const resA2 = await syncLibrary({ db: dbA, drive, now: () => 2200 });
    expect(resA2).toMatchObject({ ok: true, outcome: 'downloaded' });

    const contentA = await readLocalContent(dbA);
    const contentB = await readLocalContent(dbB);
    expect(contentEquals(contentA, contentB)).toBe(true);
    expect(contentA.folders.find((f) => f.id === 'f1')?.name).toBe('New Name');
    expect(contentA.items.map((i) => i.key).sort()).toEqual([
      'work:1',
      'work:2',
    ]);
  });

  it('deletes an item deleted on one side and unchanged on the other, but keeps one edited on the other', async () => {
    const dbA = await openFreshDb('DelA');
    const dbB = await openFreshDb('DelB');

    await seedDb(dbA, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1'), makeWork('2')],
      folderItems: [
        makeMembership(UNSORTED_FOLDER_ID, 'work:1'),
        makeMembership(UNSORTED_FOLDER_ID, 'work:2'),
      ],
    });
    await syncLibrary({ db: dbA, drive, now: () => 1000 });
    await syncLibrary({ db: dbB, drive, now: () => 1100 });

    // Device A deletes both work:1 and work:2 and syncs.
    await dbA.items.bulkDelete(['work:1', 'work:2']);
    await dbA.folderItems.where('itemKey').anyOf(['work:1', 'work:2']).delete();
    await syncLibrary({ db: dbA, drive, now: () => 2000 });

    // Device B leaves work:1 unchanged, edits work:2's note, and syncs.
    await dbB.items.update('work:2', { note: 'keep me' });
    await syncLibrary({ db: dbB, drive, now: () => 2100 });

    // Device A syncs again.
    await syncLibrary({ db: dbA, drive, now: () => 2200 });

    const contentA = await readLocalContent(dbA);
    const contentB = await readLocalContent(dbB);
    expect(contentA.items.map((i) => i.key)).toEqual(['work:2']);
    expect(contentA.items[0]!.note).toBe('keep me');
    expect(contentEquals(contentA, contentB)).toBe(true);
  });

  it('creates a new remote file when the tracked remote file is trashed', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    await syncLibrary({ db, drive, now: () => 1000 });
    const oldFileId = (await getSyncState(db))!.fileId;

    // Trash the remote file on Drive.
    drive.files.get(oldFileId)!.trashed = true;

    const res = await syncLibrary({ db, drive, now: () => 2000 });
    expect(res).toEqual({
      ok: true,
      outcome: 'created',
      localChanged: false,
      changedKeys: [],
      syncedAt: 2000,
      pendingSubscriptions: false,
    });

    const newState = await getSyncState(db);
    expect(newState?.fileId).not.toBe(oldFileId);
    expect(
      contentEquals(
        parseFakeRemote(drive, newState!.fileId),
        await readLocalContent(db),
      ),
    ).toBe(true);
  });

  it('returns invalidRemote on corrupt remote JSON without modifying local or uploading', async () => {
    const localData = makeContent({
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    await seedDb(db, localData);
    const seeded = drive.seedFile('not valid json');

    const res = await syncLibrary({ db, drive, now: () => 1000 });
    expect(res).toMatchObject({ ok: false, error: 'invalidRemote' });
    expect(contentEquals(await readLocalContent(db), localData)).toBe(true);
    expect(drive.files.get(seeded.id)?.version).toBe('1');
    expect(await getSyncState(db)).toBeUndefined();
  });

  it('retries on a single version race and succeeds; fails after 3 attempts on continuous races', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    await syncLibrary({ db, drive, now: () => 1000 });
    const fileId = (await getSyncState(db))!.fileId;

    // Make a local change and a remote change so sync must download and then upload.
    await db.items.add(makeWork('10'));
    await db.folderItems.add(makeMembership(UNSORTED_FOLDER_ID, 'work:10'));

    const remote1 = parseFakeRemote(drive, fileId);
    remote1.items.push(makeWork('20'));
    remote1.folderItems.push(
      makeMembership(UNSORTED_FOLDER_ID, 'work:20'),
    );
    await drive.updateFile(fileId, contentToJson(remote1, new Date(1500)));

    // Bump version once between download and pre-upload check, adding another remote item.
    drive.bumpAfterDownload(1, (json) => {
      const parsed = parseRemote(json);
      if (!parsed.ok) return json;
      parsed.content.items.push(makeWork('21'));
      parsed.content.folderItems.push(
        makeMembership(UNSORTED_FOLDER_ID, 'work:21'),
      );
      return contentToJson(parsed.content, new Date(1600));
    });

    const raceOnceRes = await syncLibrary({ db, drive, now: () => 2000 });
    expect(raceOnceRes).toMatchObject({
      ok: true,
      outcome: 'merged',
      localChanged: true,
    });
    const localAfter = await readLocalContent(db);
    expect(localAfter.items.map((i) => i.key).sort()).toEqual([
      'work:1',
      'work:10',
      'work:20',
      'work:21',
    ]);
    expect(contentEquals(localAfter, parseFakeRemote(drive, fileId))).toBe(true);

    // Now simulate a continuous race on every attempt -> error after 3 attempts.
    await db.items.add(makeWork('11'));
    await db.folderItems.add(makeMembership(UNSORTED_FOLDER_ID, 'work:11'));
    const remote2 = parseFakeRemote(drive, fileId);
    remote2.items.push(makeWork('22'));
    remote2.folderItems.push(
      makeMembership(UNSORTED_FOLDER_ID, 'work:22'),
    );
    await drive.updateFile(fileId, contentToJson(remote2, new Date(2500)));

    drive.bumpAfterDownload(10);
    const raceAlwaysRes = await syncLibrary({ db, drive, now: () => 3000 });
    expect(raceAlwaysRes).toEqual({
      ok: false,
      error: 'network',
      message: 'Remote library kept changing',
    });
  });

  it('does not resurrect remote content deleted during a version race', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    await syncLibrary({ db, drive, now: () => 1000 });
    const fileId = (await getSyncState(db))!.fileId;

    await db.items.add(makeWork('10'));
    await db.folderItems.add(makeMembership(UNSORTED_FOLDER_ID, 'work:10'));

    // Another device adds work 20 ...
    const remote1 = parseFakeRemote(drive, fileId);
    remote1.items.push(makeWork('20'));
    remote1.folderItems.push(makeMembership(UNSORTED_FOLDER_ID, 'work:20'));
    await drive.updateFile(fileId, contentToJson(remote1, new Date(1500)));

    // ... and deletes it again while this device is merging.
    drive.bumpAfterDownload(1, (json) => {
      const parsed = parseRemote(json);
      if (!parsed.ok) return json;
      parsed.content.items = parsed.content.items.filter(
        (i) => i.key !== 'work:20',
      );
      parsed.content.folderItems = parsed.content.folderItems.filter(
        (fi) => fi.itemKey !== 'work:20',
      );
      return contentToJson(parsed.content, new Date(1600));
    });

    const res = await syncLibrary({ db, drive, now: () => 2000 });
    expect(res).toMatchObject({ ok: true });
    const localAfter = await readLocalContent(db);
    expect(localAfter.items.map((i) => i.key).sort()).toEqual([
      'work:1',
      'work:10',
    ]);
    expect(contentEquals(localAfter, parseFakeRemote(drive, fileId))).toBe(true);
  });

  it('keeps a local write made while the sync waits on Drive', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    await syncLibrary({ db, drive, now: () => 1000 });
    const fileId = (await getSyncState(db))!.fileId;

    const remote1 = parseFakeRemote(drive, fileId);
    remote1.items.push(makeWork('20'));
    remote1.folderItems.push(makeMembership(UNSORTED_FOLDER_ID, 'work:20'));
    await drive.updateFile(fileId, contentToJson(remote1, new Date(1500)));

    drive.delayDownloadMs = 50;
    const pending = syncLibrary({ db, drive, now: () => 2000 });
    await new Promise((r) => setTimeout(r, 10));
    await db.items.add(makeWork('30'));
    await db.folderItems.add(makeMembership(UNSORTED_FOLDER_ID, 'work:30'));
    drive.delayDownloadMs = 0;

    const res = await pending;
    expect(res).toMatchObject({ ok: true });
    const localAfter = await readLocalContent(db);
    expect(localAfter.items.map((i) => i.key).sort()).toEqual([
      'work:1',
      'work:20',
      'work:30',
    ]);
    expect(contentEquals(localAfter, parseFakeRemote(drive, fileId))).toBe(true);
  });

  it('deletes thumbs of items removed by sync while keeping thumbs of remaining items', async () => {
    await seedDb(db, {
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1'), makeWork('2')],
      folderItems: [
        makeMembership(UNSORTED_FOLDER_ID, 'work:1'),
        makeMembership(UNSORTED_FOLDER_ID, 'work:2'),
      ],
    });
    await db.thumbs.bulkAdd([
      {
        itemKey: 'work:1',
        blob: new Blob(['a'], { type: 'image/jpeg' }),
        mime: 'image/jpeg',
        savedAt: 1000,
      },
      {
        itemKey: 'work:2',
        blob: new Blob(['b'], { type: 'image/jpeg' }),
        mime: 'image/jpeg',
        savedAt: 1000,
      },
    ]);

    await syncLibrary({ db, drive, now: () => 1000 });
    const fileId = (await getSyncState(db))!.fileId;

    // Remote removes work:1.
    const remote = parseFakeRemote(drive, fileId);
    remote.items = remote.items.filter((i) => i.key !== 'work:1');
    remote.folderItems = remote.folderItems.filter(
      (fi) => fi.itemKey !== 'work:1',
    );
    await drive.updateFile(fileId, contentToJson(remote, new Date(1500)));

    const res = await syncLibrary({ db, drive, now: () => 2000 });
    expect(res).toMatchObject({
      ok: true,
      outcome: 'downloaded',
      changedKeys: ['work:1'],
    });

    expect(await db.thumbs.get('work:1')).toBeUndefined();
    expect(await db.thumbs.get('work:2')).toBeDefined();
  });

  it('maps CloudRequestError from drive to a failed SyncResult with the same error code', async () => {
    drive.failWith = new CloudRequestError('authRequired', 401, 'Sign in again');
    const res = await syncLibrary({ db, drive, now: () => 1000 });
    expect(res).toEqual({
      ok: false,
      error: 'authRequired',
      message: 'Sign in again',
    });
  });

  it('serializes concurrent syncLibrary calls and supports clearSyncState', async () => {
    const remoteData = makeContent({
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    drive.seedFile(contentToJson(remoteData, new Date(1000)));
    drive.delayDownloadMs = 20;

    const [r1, r2] = await Promise.all([
      syncLibrary({ db, drive, now: () => 1000 }),
      syncLibrary({ db, drive, now: () => 2000 }),
    ]);

    expect(r1).toMatchObject({ ok: true, outcome: 'downloaded' });
    expect(r2).toMatchObject({ ok: true, outcome: 'upToDate' });

    await clearSyncState(db);
    expect(await getSyncState(db)).toBeUndefined();
  });

  it('syncs cleanly with legacy base and legacy remote lacking cloud field', async () => {
    const legacyRemote = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'all' },
      categories: [],
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    const file = drive.seedFile(legacyRemote);
    await seedDb(db, {
      folders: [makeUnsorted()],
      items: [makeWork('1')],
      folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
    });
    // Seed a legacy base without publications/subscriptions.
    await db.syncState.put({
      id: 'library',
      fileId: file.id,
      remoteVersion: file.version,
      base: JSON.stringify({
        categories: [],
        folderItems: [makeMembership(UNSORTED_FOLDER_ID, 'work:1')],
        folders: [makeUnsorted()],
        items: [makeWork('1')],
      }),
      syncedAt: 1000,
    });

    const res = await syncLibrary({ db, drive, now: () => 2000 });
    expect(res).toEqual({
      ok: true,
      outcome: 'upToDate',
      localChanged: false,
      changedKeys: [],
      syncedAt: 2000,
      pendingSubscriptions: false,
    });
  });

  it('round-trips publications and subscription refs between two devices, creates pending subscriptions, and deletes removed refs', async () => {
    const dbA = await openFreshDb('CloudA');
    const dbB = await openFreshDb('CloudB');

    const pub: Publication = {
      id: 'pub-file-1',
      kind: 'folder',
      sourceId: 'f1',
      name: 'Shared',
      includeNotes: false,
      publishedAt: 1000,
      updatedAt: 1000,
      contentHash: 'hash-1',
    };
    const subRef: SubscriptionRef = {
      id: 'sub-file-1',
      resourceKey: 'rk-1',
      kind: 'category',
      name: 'Remote Cat',
      addedAt: 1000,
      order: 0,
    };

    await seedDb(dbA, {
      folders: [makeUnsorted(), makeFolder('f1', 'Shared')],
      publications: [pub],
      subscriptions: [subRef],
    });

    // Device A uploads; Device B downloads and gets a pending subscription.
    const resA1 = await syncLibrary({ db: dbA, drive, now: () => 1000 });
    expect(resA1).toMatchObject({ ok: true, outcome: 'created', pendingSubscriptions: false });

    const resB1 = await syncLibrary({ db: dbB, drive, now: () => 1100 });
    expect(resB1).toMatchObject({
      ok: true,
      outcome: 'downloaded',
      localChanged: true,
      pendingSubscriptions: true,
    });

    expect(await dbB.publications.get('pub-file-1')).toEqual(pub);
    expect(await dbB.subscriptions.get('sub-file-1')).toEqual({
      ...subRef,
      data: null,
      contentHash: '',
      checkedAt: 0,
      updatedAt: 0,
      status: 'pending',
    });

    // Device A deletes the subscription and syncs; Device B leaves it unchanged and syncs -> deleted on B.
    await dbA.subscriptions.delete('sub-file-1');
    await syncLibrary({ db: dbA, drive, now: () => 2000 });

    const resB2 = await syncLibrary({ db: dbB, drive, now: () => 2100 });
    expect(resB2).toMatchObject({
      ok: true,
      outcome: 'downloaded',
      pendingSubscriptions: false,
    });
    expect(await dbB.subscriptions.get('sub-file-1')).toBeUndefined();
  });

  it('drops malformed publication and subscription records in parseRemote', () => {
    const raw = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'all' },
      categories: [],
      folders: [],
      items: [],
      folderItems: [],
      cloud: {
        publications: [
          {
            id: 'p-ok',
            kind: 'folder',
            sourceId: 'f1',
            name: 'Valid',
            includeNotes: true,
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'abc',
          },
          { id: 'p-bad-kind', kind: 'all', sourceId: 'f1', name: 'X', includeNotes: false, publishedAt: 1, updatedAt: 1, contentHash: 'a' },
          { id: 'p-bad-num', kind: 'folder', sourceId: 'f1', name: 'X', includeNotes: false, publishedAt: '1', updatedAt: 1, contentHash: 'a' },
        ],
        subscriptions: [
          { id: 's-ok', kind: 'category', name: 'Good', addedAt: 100, order: 0, resourceKey: 'rk' },
          { id: 's-bad-rk', kind: 'folder', name: 'Bad', addedAt: 100, order: 1, resourceKey: 123 },
          { id: '', kind: 'folder', name: 'EmptyId', addedAt: 100, order: 2 },
        ],
      },
    });

    const parsed = parseRemote(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.content.publications.map((p) => p.id)).toEqual(['p-ok']);
    expect(parsed.content.subscriptions).toEqual([
      { id: 's-ok', kind: 'category', name: 'Good', addedAt: 100, order: 0, resourceKey: 'rk' },
    ]);
  });

  it('preserves valid encryption and drops invalid encryption on publications and subscriptions', async () => {
    const raw = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'all' },
      categories: [],
      folders: [],
      items: [],
      folderItems: [],
      cloud: {
        publications: [
          {
            id: 'p-enc',
            kind: 'folder',
            sourceId: 'f1',
            name: 'Protected',
            includeNotes: false,
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'h1',
            encryption: { salt: 'c2FsdA==', key: 'a2V5' },
          },
          {
            id: 'p-bad-enc',
            kind: 'folder',
            sourceId: 'f2',
            name: 'BadEnc',
            includeNotes: false,
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'h2',
            encryption: { salt: '', key: 'a2V5' },
          },
        ],
        subscriptions: [
          {
            id: 's-enc',
            kind: 'folder',
            name: 'Protected Sub',
            addedAt: 100,
            order: 0,
            encryption: { salt: 'c2FsdA==', key: 'a2V5' },
          },
          {
            id: 's-bad-enc',
            kind: 'category',
            name: 'BadEnc Sub',
            addedAt: 100,
            order: 1,
            encryption: { salt: 'c2FsdA==', key: 123 },
          },
        ],
      },
    });

    const parsed = parseRemote(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.content.publications).toEqual([
      {
        id: 'p-enc',
        kind: 'folder',
        sourceId: 'f1',
        name: 'Protected',
        includeNotes: false,
        publishedAt: 100,
        updatedAt: 200,
        contentHash: 'h1',
        encryption: { salt: 'c2FsdA==', key: 'a2V5' },
      },
      {
        id: 'p-bad-enc',
        kind: 'folder',
        sourceId: 'f2',
        name: 'BadEnc',
        includeNotes: false,
        publishedAt: 100,
        updatedAt: 200,
        contentHash: 'h2',
      },
    ]);
    expect(parsed.content.subscriptions).toEqual([
      {
        id: 's-enc',
        kind: 'folder',
        name: 'Protected Sub',
        addedAt: 100,
        order: 0,
        encryption: { salt: 'c2FsdA==', key: 'a2V5' },
      },
      {
        id: 's-bad-enc',
        kind: 'category',
        name: 'BadEnc Sub',
        addedAt: 100,
        order: 1,
      },
    ]);

    // Sync carries encryption to pending subscriptions on another device.
    const dbA = await openFreshDb('EncSyncA');
    const dbB = await openFreshDb('EncSyncB');
    const localDrive = new FakeDrive();
    await seedDb(dbA, {
      folders: [makeUnsorted()],
      publications: [parsed.content.publications[0]!],
      subscriptions: [parsed.content.subscriptions[0]!],
    });
    await syncLibrary({ db: dbA, drive: localDrive, now: () => 1000 });
    await syncLibrary({ db: dbB, drive: localDrive, now: () => 1100 });

    const syncedPub = await dbB.publications.get('p-enc');
    expect(syncedPub?.encryption).toEqual({ salt: 'c2FsdA==', key: 'a2V5' });
    const syncedSub = await dbB.subscriptions.get('s-enc');
    expect(syncedSub?.status).toBe('pending');
    expect(syncedSub?.encryption).toEqual({ salt: 'c2FsdA==', key: 'a2V5' });
  });

  it('accepts publications with or without boolean includeRatings and rejects non-boolean includeRatings', () => {
    const raw = JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: '2026-11-26T00:00:00.000Z',
      scope: { type: 'all' },
      categories: [],
      folders: [],
      items: [],
      folderItems: [],
      cloud: {
        publications: [
          {
            id: 'p-without',
            kind: 'folder',
            sourceId: 'f1',
            name: 'Legacy',
            includeNotes: false,
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'h1',
          },
          {
            id: 'p-true',
            kind: 'folder',
            sourceId: 'f2',
            name: 'WithRatings',
            includeNotes: true,
            includeRatings: true,
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'h2',
          },
          {
            id: 'p-false',
            kind: 'folder',
            sourceId: 'f3',
            name: 'NoRatings',
            includeNotes: false,
            includeRatings: false,
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'h3',
          },
          {
            id: 'p-bad',
            kind: 'folder',
            sourceId: 'f4',
            name: 'BadRatings',
            includeNotes: false,
            includeRatings: 'yes',
            publishedAt: 100,
            updatedAt: 200,
            contentHash: 'h4',
          },
        ],
        subscriptions: [],
      },
    });

    const parsed = parseRemote(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.content.publications).toEqual([
      {
        id: 'p-without',
        kind: 'folder',
        sourceId: 'f1',
        name: 'Legacy',
        includeNotes: false,
        publishedAt: 100,
        updatedAt: 200,
        contentHash: 'h1',
      },
      {
        id: 'p-true',
        kind: 'folder',
        sourceId: 'f2',
        name: 'WithRatings',
        includeNotes: true,
        includeRatings: true,
        publishedAt: 100,
        updatedAt: 200,
        contentHash: 'h2',
      },
      {
        id: 'p-false',
        kind: 'folder',
        sourceId: 'f3',
        name: 'NoRatings',
        includeNotes: false,
        includeRatings: false,
        publishedAt: 100,
        updatedAt: 200,
        contentHash: 'h3',
      },
    ]);
    expect('includeRatings' in parsed.content.publications[0]!).toBe(false);
  });
});
