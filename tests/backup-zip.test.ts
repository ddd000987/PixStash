import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  CONTAINER_MAGIC,
  encryptBytes,
  toBufferSource,
} from '../src/lib/backup/crypto';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportFile,
  type ThumbEntry,
} from '../src/lib/backup/types';
import { jsonBlob, packZip, readBackupFile } from '../src/lib/backup/zip';

function sampleFile(): ExportFile {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: '2026-11-26T00:00:00.000Z',
    scope: { type: 'all' },
    categories: [],
    folders: [],
    items: [
      {
        key: 'work:100',
        type: 'work',
        pixivId: '100',
        addedAt: 1000,
        snapshot: {
          title: 'Work 100',
          userId: '1',
          userName: 'Alice',
          tags: ['t1'],
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 3,
          width: 800,
          height: 600,
          createDate: '2026-11-25T00:00:00Z',
          thumbUrl: '',
          fetchedAt: 100,
        },
      },
      {
        key: 'image:100:2',
        type: 'image',
        pixivId: '100',
        page: 2,
        isUgoira: false,
        addedAt: 1001,
        snapshot: {
          title: 'Work 100',
          userId: '1',
          userName: 'Alice',
          tags: ['t1'],
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 3,
          width: 800,
          height: 600,
          createDate: '2026-11-25T00:00:00Z',
          thumbUrl: '',
          fetchedAt: 100,
        },
      },
    ],
    folderItems: [],
  };
}

describe('zip and backup file I/O', () => {
  it('round-trips packZip -> readBackupFile with thumbs including colon keys', async () => {
    const file = sampleFile();
    const bytes1 = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3]);
    const bytes2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
    const thumbs = new Map<string, ThumbEntry>([
      [
        'work:100',
        { blob: new Blob([bytes1], { type: 'image/webp' }), mime: 'image/webp' },
      ],
      [
        'image:100:2',
        { blob: new Blob([bytes2], { type: 'image/jpeg' }), mime: 'image/jpeg' },
      ],
    ]);

    const zipped = await packZip(file, thumbs);
    expect(zipped.type).toBe('application/zip');

    const res = await readBackupFile(zipped);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.file).toEqual(file);
    expect(res.data.invalid).toBe(0);
    expect(res.data.thumbs.size).toBe(2);

    const t1 = res.data.thumbs.get('work:100');
    const t2 = res.data.thumbs.get('image:100:2');
    expect(t1?.mime).toBe('image/webp');
    expect(t2?.mime).toBe('image/jpeg');
    expect(new Uint8Array(await t1!.blob.arrayBuffer())).toEqual(bytes1);
    expect(new Uint8Array(await t2!.blob.arrayBuffer())).toEqual(bytes2);
  });

  it('round-trips plain JSON blob and JSON with UTF-8 BOM', async () => {
    const file = sampleFile();
    const blob = jsonBlob(file);
    expect(blob.type).toBe('application/json');

    const res1 = await readBackupFile(blob);
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.data.file).toEqual(file);
      expect(res1.data.thumbs.size).toBe(0);
    }

    const bomBlob = new Blob([`\uFEFF${JSON.stringify(file)}`], {
      type: 'application/json',
    });
    const res2 = await readBackupFile(bomBlob);
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.data.file).toEqual(file);
    }
  });

  it('returns missingJson for a zip without pixstash.json', async () => {
    const zipBytes = zipSync({ 'other.txt': strToU8('hello') });
    const res = await readBackupFile(
      new Blob([zipBytes as BlobPart], { type: 'application/zip' }),
    );
    expect(res).toEqual({ ok: false, error: 'missingJson' });
  });

  it('returns invalidFile for garbage bytes', async () => {
    const res = await readBackupFile(new Blob([new Uint8Array([1, 2, 3, 4])]));
    expect(res).toEqual({ ok: false, error: 'invalidFile' });
  });

  it('reads encrypted JSON and encrypted ZIP (with thumbs) identically to plain', async () => {
    const file = sampleFile();
    const plainJson = new Uint8Array(await jsonBlob(file).arrayBuffer());
    const encJson = await encryptBytes(plainJson, {
      password: 'pw-json',
      iterations: 1000,
    });
    const encJsonBlob = new Blob([toBufferSource(encJson)]);

    expect(await readBackupFile(encJsonBlob)).toEqual({
      ok: false,
      error: 'passwordRequired',
    });
    expect(await readBackupFile(encJsonBlob, { password: 'wrong' })).toEqual({
      ok: false,
      error: 'wrongPassword',
    });
    const parsedJson = await readBackupFile(encJsonBlob, {
      password: 'pw-json',
    });
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.data.file).toEqual(file);
      expect(parsedJson.data.thumbs.size).toBe(0);
    }

    const thumbBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const thumbs = new Map<string, ThumbEntry>([
      [
        'work:100',
        {
          blob: new Blob([thumbBytes], { type: 'image/png' }),
          mime: 'image/png',
        },
      ],
    ]);
    const plainZip = new Uint8Array(await (await packZip(file, thumbs)).arrayBuffer());
    const encZip = await encryptBytes(plainZip, {
      password: 'pw-zip',
      iterations: 1000,
    });
    const parsedZip = await readBackupFile(new Blob([toBufferSource(encZip)]), {
      password: 'pw-zip',
    });
    expect(parsedZip.ok).toBe(true);
    if (parsedZip.ok) {
      expect(parsedZip.data.file).toEqual(file);
      expect(parsedZip.data.thumbs.size).toBe(1);
      const t = parsedZip.data.thumbs.get('work:100');
      expect(t?.mime).toBe('image/png');
      expect(new Uint8Array(await t!.blob.arrayBuffer())).toEqual(thumbBytes);
    }
  });

  it('returns newerVersion for unknown encrypted container version', async () => {
    const future = new Uint8Array(16);
    future.set(CONTAINER_MAGIC, 0);
    future[4] = 9;
    expect(await readBackupFile(new Blob([future]))).toEqual({
      ok: false,
      error: 'newerVersion',
    });
  });

  it('round-trips archive thumbs in zip separately from library thumbs, and has no archive thumbs for json', async () => {
    const file: ExportFile = {
      ...sampleFile(),
      pixivBookmarks: {
        ownerUserId: '555',
        records: [
          {
            illustId: '900',
            bookmarkId: '12345',
            private: true,
            snapshot: {
              title: 'Archived 900',
              userId: '2',
              userName: 'Bob',
              tags: ['tag'],
              xRestrict: 0,
              aiType: 1,
              illustType: 0,
              pageCount: 1,
              width: 500,
              height: 500,
              createDate: '2026-11-20T00:00:00Z',
              thumbUrl: 'https://i.pximg.net/900.jpg',
              fetchedAt: 100,
            },
            firstSeenAt: 100,
            lastSeenAt: 200,
          },
        ],
      },
    };
    const libBytes = new Uint8Array([1, 2, 3, 4]);
    const archiveBytes = new Uint8Array([9, 8, 7, 6, 5]);
    const thumbs = new Map<string, ThumbEntry>([
      [
        'work:100',
        { blob: new Blob([libBytes], { type: 'image/webp' }), mime: 'image/webp' },
      ],
    ]);
    const archiveThumbs = new Map<string, ThumbEntry>([
      [
        '900',
        { blob: new Blob([archiveBytes], { type: 'image/jpeg' }), mime: 'image/jpeg' },
      ],
      [
        '999-no-record',
        { blob: new Blob([new Uint8Array([7, 7])], { type: 'image/png' }), mime: 'image/png' },
      ],
    ]);

    const zipped = await packZip(file, thumbs, archiveThumbs);
    const parsedZip = await readBackupFile(zipped);
    expect(parsedZip.ok).toBe(true);
    if (parsedZip.ok) {
      expect(parsedZip.data.file).toEqual(file);
      expect([...parsedZip.data.thumbs.keys()]).toEqual(['work:100']);
      expect([...parsedZip.data.archiveThumbs.keys()]).toEqual(['900']);
      const at = parsedZip.data.archiveThumbs.get('900');
      expect(at?.mime).toBe('image/jpeg');
      expect(new Uint8Array(await at!.blob.arrayBuffer())).toEqual(archiveBytes);
    }

    const parsedJson = await readBackupFile(jsonBlob(file));
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.data.file).toEqual(file);
      expect(parsedJson.data.thumbs.size).toBe(0);
      expect(parsedJson.data.archiveThumbs.size).toBe(0);
    }
  });
});
