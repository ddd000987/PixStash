import { describe, expect, it } from 'vitest';
import { parseExportFile } from '../src/lib/backup/format';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ThumbEntry,
} from '../src/lib/backup/types';
import { UNSORTED_FOLDER_ID } from '../src/lib/types';

function validBase(overrides: Record<string, unknown> = {}) {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: '2026-11-26T00:00:00.000Z',
    scope: { type: 'all' },
    categories: [],
    folders: [],
    items: [],
    folderItems: [],
    ...overrides,
  };
}

describe('parseExportFile', () => {
  it('rejects non-objects, wrong format, invalid versions, and newer versions', () => {
    expect(parseExportFile(null)).toEqual({ ok: false, error: 'invalidFile' });
    expect(parseExportFile('hello')).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(parseExportFile([])).toEqual({ ok: false, error: 'invalidFile' });
    expect(parseExportFile(validBase({ format: 'other' }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(parseExportFile(validBase({ version: '1' }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(parseExportFile(validBase({ version: 0 }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(parseExportFile(validBase({ version: 1.5 }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(
      parseExportFile(validBase({ version: EXPORT_VERSION + 1 })),
    ).toEqual({
      ok: false,
      error: 'newerVersion',
    });
  });

  it('validates top-level arrays, scope, and exportedAt', () => {
    expect(parseExportFile(validBase({ items: 'nope' }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(parseExportFile(validBase({ scope: { type: 'unknown' } }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(
      parseExportFile(validBase({ scope: { type: 'selection' } })),
    ).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(
      parseExportFile(validBase({ scope: { type: 'folders', folderIds: [] } })),
    ).toEqual({
      ok: false,
      error: 'invalidFile',
    });
    expect(parseExportFile(validBase({ exportedAt: 123 }))).toEqual({
      ok: false,
      error: 'invalidFile',
    });

    // Extra fields on scope are stripped
    const extraScope = parseExportFile(
      validBase({ scope: { type: 'all', extra: 123 } }),
    );
    expect(extraScope.ok).toBe(true);
    if (extraScope.ok) {
      expect(extraScope.data.file.scope).toEqual({ type: 'all' });
    }
  });

  it('ignores legacy follows field in older backup files', () => {
    const res = parseExportFile(
      validBase({
        follows: [
          {
            userId: '50',
            followedAt: 500,
            snapshot: { name: 'Alice', avatarUrl: '', fetchedAt: 1 },
          },
        ],
      }),
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect('follows' in res.data.file).toBe(false);
      expect(res.data.invalid).toBe(0);
    }

    const resNonArray = parseExportFile(validBase({ follows: 'legacy' }));
    expect(resNonArray.ok).toBe(true);
    if (resNonArray.ok) {
      expect('follows' in resNonArray.data.file).toBe(false);
      expect(resNonArray.data.invalid).toBe(0);
    }
  });

  it('enforces structural rules for category scope', () => {
    // 0 categories -> invalidFile with message
    const zero = parseExportFile(
      validBase({ scope: { type: 'category' }, categories: [] }),
    );
    expect(zero.ok).toBe(false);
    if (!zero.ok) {
      expect(zero.error).toBe('invalidFile');
      expect(zero.message).toBeTruthy();
    }

    // 2 categories -> invalidFile with message
    const two = parseExportFile(
      validBase({
        scope: { type: 'category' },
        categories: [
          { id: 'c1', name: 'One', order: 0, createdAt: 1 },
          { id: 'c2', name: 'Two', order: 1, createdAt: 2 },
        ],
      }),
    );
    expect(two.ok).toBe(false);
    if (!two.ok) {
      expect(two.error).toBe('invalidFile');
      expect(two.message).toBeTruthy();
    }

    // Empty category (0 folders, 0 items) is valid
    const emptyCat = parseExportFile(
      validBase({
        scope: { type: 'category', ignored: true },
        categories: [{ id: 'c1', name: 'Empty', order: 0, createdAt: 1 }],
      }),
    );
    expect(emptyCat.ok).toBe(true);
    if (emptyCat.ok) {
      expect(emptyCat.data.file.scope).toEqual({ type: 'category' });
      expect(emptyCat.data.file.folders).toEqual([]);
      expect(emptyCat.data.file.items).toEqual([]);
    }

    // Re-points folders to the single category
    const repoint = parseExportFile(
      validBase({
        scope: { type: 'category' },
        categories: [{ id: 'c1', name: 'Anime', order: 0, createdAt: 1 }],
        folders: [
          { id: 'f1', name: 'A', categoryId: 'other-cat', order: 0, createdAt: 2 },
          { id: 'f2', name: 'B', categoryId: null, order: 1, createdAt: 3 },
        ],
      }),
    );
    expect(repoint.ok).toBe(true);
    if (repoint.ok) {
      expect(repoint.data.file.folders.map((f) => f.categoryId)).toEqual([
        'c1',
        'c1',
      ]);
      expect(repoint.data.invalid).toBe(0);
    }
  });

  it('enforces structural rules for folder scope', () => {
    // 0 folders -> invalidFile
    const zero = parseExportFile(
      validBase({ scope: { type: 'folder' }, folders: [] }),
    );
    expect(zero.ok).toBe(false);
    if (!zero.ok) {
      expect(zero.error).toBe('invalidFile');
      expect(zero.message).toBeTruthy();
    }

    // 2 folders -> invalidFile
    const two = parseExportFile(
      validBase({
        scope: { type: 'folder' },
        folders: [
          { id: 'f1', name: 'A', categoryId: null, order: 0, createdAt: 1 },
          { id: 'f2', name: 'B', categoryId: null, order: 1, createdAt: 2 },
        ],
      }),
    );
    expect(two.ok).toBe(false);
    if (!two.ok) {
      expect(two.error).toBe('invalidFile');
      expect(two.message).toBeTruthy();
    }

    // Unsorted folder -> invalidFile
    const unsorted = parseExportFile(
      validBase({
        scope: { type: 'folder' },
        folders: [
          {
            id: UNSORTED_FOLDER_ID,
            name: '',
            categoryId: null,
            order: 0,
            createdAt: 1,
          },
        ],
      }),
    );
    expect(unsorted.ok).toBe(false);
    if (!unsorted.ok) {
      expect(unsorted.error).toBe('invalidFile');
      expect(unsorted.message).toBeTruthy();
    }

    // Forces categoryId null, drops categories (counting as invalid); 0 items is valid
    const validFolder = parseExportFile(
      validBase({
        scope: { type: 'folder', extra: 'x' },
        categories: [{ id: 'c1', name: 'Dropped', order: 0, createdAt: 1 }],
        folders: [
          { id: 'f1', name: 'Favs', categoryId: 'c1', order: 2, createdAt: 10 },
        ],
      }),
    );
    expect(validFolder.ok).toBe(true);
    if (validFolder.ok) {
      expect(validFolder.data.file.scope).toEqual({ type: 'folder' });
      expect(validFolder.data.file.categories).toEqual([]);
      expect(validFolder.data.file.folders).toEqual([
        { id: 'f1', name: 'Favs', categoryId: null, order: 2, createdAt: 10 },
      ]);
      expect(validFolder.data.file.items).toEqual([]);
      expect(validFolder.data.invalid).toBe(1);
    }
  });

  it('validates records, applies defaults, strips unknown fields, and counts invalid/duplicate records', () => {
    const raw = validBase({
      categories: [
        { id: 'c1', name: '  Anime  ', order: 0, extra: true },
        { id: 'c1', name: 'Dup Id', order: 1, createdAt: 10 },
        { id: 'c-empty', name: '   ', order: 2, createdAt: 10 },
        { id: 'c-long', name: 'a'.repeat(101), order: 3, createdAt: 10 },
        { id: 'c-nan', name: 'Bad', order: Number.NaN, createdAt: 10 },
      ],
      folders: [
        {
          id: UNSORTED_FOLDER_ID,
          name: '',
          categoryId: 'c1',
          order: 0,
          createdAt: 1,
          extra: 123,
        },
        {
          id: 'f1',
          name: ' Favs ',
          categoryId: 'c1',
          order: 1,
        },
        {
          id: 'f2',
          name: 'OrphanCat',
          categoryId: 'missing-cat',
          order: 2,
          createdAt: 5,
        },
        { id: 'f1', name: 'Dup Folder', categoryId: null, order: 3 },
        { id: 'f-empty', name: '   ', categoryId: null, order: 4 },
      ],
      items: [
        {
          key: 'work:100',
          type: 'work',
          pixivId: '100',
          addedAt: 1000,
          note: 'nice',
          needsRefresh: true,
          unknownField: 'drop me',
          snapshot: {
            title: 'Sunset',
            userId: '50',
            userName: 'Alice',
            tags: ['sky'],
            extraSnap: 1,
          },
        },
        {
          key: 'image:100:2',
          type: 'image',
          pixivId: '100',
          page: 2,
          addedAt: 1001,
          snapshot: {
            title: 'Sunset',
            userId: '50',
            userName: 'Alice',
            tags: [],
          },
        },
        {
          key: 'user:50',
          type: 'user',
          pixivId: '50',
          addedAt: 1002,
          snapshot: { name: 'Alice' },
        },
        // Duplicate key
        {
          key: 'work:100',
          type: 'work',
          pixivId: '100',
          addedAt: 2000,
          snapshot: { title: 'Dup', userId: '50', userName: 'Alice', tags: [] },
        },
        // Mismatched pixivId
        {
          key: 'work:101',
          type: 'work',
          pixivId: '999',
          addedAt: 1003,
          snapshot: { title: 'Bad', userId: '50', userName: 'Alice', tags: [] },
        },
        // Mismatched image page
        {
          key: 'image:100:3',
          type: 'image',
          pixivId: '100',
          page: 4,
          addedAt: 1004,
          snapshot: { title: 'Bad', userId: '50', userName: 'Alice', tags: [] },
        },
      ],
      folderItems: [
        { folderId: 'f1', itemKey: 'work:100', addedAt: 1000, extra: 1 },
        // Duplicate pair
        { folderId: 'f1', itemKey: 'work:100', addedAt: 1005 },
        // Dangling folder
        { folderId: 'missing-folder', itemKey: 'work:100', addedAt: 1000 },
        // Dangling item
        { folderId: 'f1', itemKey: 'work:9999', addedAt: 1000 },
      ],
    });

    const thumbs = new Map<string, ThumbEntry>([
      ['work:100', { blob: new Blob(['a']), mime: 'image/webp' }],
      ['work:missing', { blob: new Blob(['b']), mime: 'image/webp' }],
    ]);

    const res = parseExportFile(raw, thumbs);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const { file, invalid } = res.data;
    expect(invalid).toBe(4 + 2 + 3 + 3);

    expect(file.categories).toEqual([
      { id: 'c1', name: 'Anime', order: 0, createdAt: 0 },
    ]);

    expect(file.folders).toEqual([
      {
        id: UNSORTED_FOLDER_ID,
        name: '',
        categoryId: null,
        order: 0,
        createdAt: 1,
      },
      { id: 'f1', name: 'Favs', categoryId: 'c1', order: 1, createdAt: 0 },
      {
        id: 'f2',
        name: 'OrphanCat',
        categoryId: null,
        order: 2,
        createdAt: 5,
      },
    ]);

    expect(file.items).toEqual([
      {
        key: 'work:100',
        type: 'work',
        pixivId: '100',
        addedAt: 1000,
        note: 'nice',
        needsRefresh: true,
        snapshot: {
          title: 'Sunset',
          userId: '50',
          userName: 'Alice',
          tags: ['sky'],
          xRestrict: 0,
          aiType: 0,
          illustType: 0,
          pageCount: 1,
          width: 0,
          height: 0,
          createDate: '',
          thumbUrl: '',
          fetchedAt: 0,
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
          title: 'Sunset',
          userId: '50',
          userName: 'Alice',
          tags: [],
          xRestrict: 0,
          aiType: 0,
          illustType: 0,
          pageCount: 1,
          width: 0,
          height: 0,
          createDate: '',
          thumbUrl: '',
          fetchedAt: 0,
        },
      },
      {
        key: 'user:50',
        type: 'user',
        pixivId: '50',
        addedAt: 1002,
        snapshot: {
          name: 'Alice',
          avatarUrl: '',
          fetchedAt: 0,
        },
      },
    ]);

    expect(file.folderItems).toEqual([
      { folderId: 'f1', itemKey: 'work:100', addedAt: 1000 },
    ]);

    // Thumbs filtered to keys present in the file
    expect([...res.data.thumbs.keys()]).toEqual(['work:100']);
  });

  it('round-trips goneAt on work and image items and drops invalid goneAt values', () => {
    const raw = validBase({
      items: [
        {
          key: 'work:1',
          type: 'work',
          pixivId: '1',
          addedAt: 1000,
          goneAt: 2500,
          snapshot: { title: 'Gone work', userId: '1', userName: 'A', tags: [] },
        },
        {
          key: 'image:1:0',
          type: 'image',
          pixivId: '1',
          page: 0,
          addedAt: 1001,
          goneAt: 2600,
          snapshot: { title: 'Gone image', userId: '1', userName: 'A', tags: [] },
        },
        {
          key: 'work:2',
          type: 'work',
          pixivId: '2',
          addedAt: 1002,
          goneAt: 'not-a-number',
          snapshot: { title: 'Bad goneAt', userId: '1', userName: 'A', tags: [] },
        },
        {
          key: 'user:1',
          type: 'user',
          pixivId: '1',
          addedAt: 1003,
          goneAt: 2700,
          snapshot: { name: 'A' },
        },
      ],
    });

    const res = parseExportFile(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const byKey = new Map(res.data.file.items.map((i) => [i.key, i]));
    expect(byKey.get('work:1')?.goneAt).toBe(2500);
    expect(byKey.get('image:1:0')?.goneAt).toBe(2600);
    expect(byKey.get('work:2')?.goneAt).toBeUndefined();
    expect('goneAt' in (byKey.get('work:2') ?? {})).toBe(false);
    expect(byKey.get('user:1')?.goneAt).toBeUndefined();
    expect('goneAt' in (byKey.get('user:1') ?? {})).toBe(false);
  });

  it('keeps valid ratings 1-5 on all item types and drops invalid ratings while keeping records valid', () => {
    const raw = validBase({
      items: [
        {
          key: 'user:1',
          type: 'user',
          pixivId: '1',
          addedAt: 1000,
          rating: 1,
          snapshot: { name: 'U1' },
        },
        {
          key: 'work:2',
          type: 'work',
          pixivId: '2',
          addedAt: 1001,
          rating: 5,
          snapshot: { title: 'W2', userId: '1', userName: 'U1', tags: [] },
        },
        {
          key: 'image:2:0',
          type: 'image',
          pixivId: '2',
          page: 0,
          addedAt: 1002,
          rating: 3,
          snapshot: { title: 'W2', userId: '1', userName: 'U1', tags: [] },
        },
        {
          key: 'work:3',
          type: 'work',
          pixivId: '3',
          addedAt: 1003,
          rating: 0,
          snapshot: { title: 'Zero', userId: '1', userName: 'U1', tags: [] },
        },
        {
          key: 'work:4',
          type: 'work',
          pixivId: '4',
          addedAt: 1004,
          rating: 6,
          snapshot: { title: 'Six', userId: '1', userName: 'U1', tags: [] },
        },
        {
          key: 'work:5',
          type: 'work',
          pixivId: '5',
          addedAt: 1005,
          rating: 2.5,
          snapshot: { title: 'Float', userId: '1', userName: 'U1', tags: [] },
        },
        {
          key: 'work:6',
          type: 'work',
          pixivId: '6',
          addedAt: 1006,
          rating: '3',
          snapshot: { title: 'String', userId: '1', userName: 'U1', tags: [] },
        },
      ],
    });

    const res = parseExportFile(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.invalid).toBe(0);
    expect(res.data.file.items).toHaveLength(7);
    const byKey = new Map(res.data.file.items.map((i) => [i.key, i]));
    expect(byKey.get('user:1')?.rating).toBe(1);
    expect(byKey.get('work:2')?.rating).toBe(5);
    expect(byKey.get('image:2:0')?.rating).toBe(3);

    for (const key of ['work:3', 'work:4', 'work:5', 'work:6']) {
      const item = byKey.get(key);
      expect(item).toBeDefined();
      expect(item?.rating).toBeUndefined();
      expect('rating' in item!).toBe(false);
    }
  });

  it('still parses version 1 export files and outputs current EXPORT_VERSION (2)', () => {
    expect(EXPORT_VERSION).toBe(2);
    const raw = validBase({
      version: 1,
      items: [
        {
          key: 'work:10',
          type: 'work',
          pixivId: '10',
          addedAt: 1000,
          snapshot: { title: 'Legacy', userId: '1', userName: 'A', tags: [] },
        },
      ],
    });

    const res = parseExportFile(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.file.version).toBe(2);
    expect(res.data.file.items).toHaveLength(1);
    expect('rating' in res.data.file.items[0]!).toBe(false);
    expect(res.data.file.pixivBookmarks).toBeUndefined();
    expect(res.data.archiveThumbs.size).toBe(0);
  });

  it('validates pixivBookmarks for all scope, drops invalid records, deduplicates by larger lastSeenAt, and filters archiveThumbs', () => {
    const validSnap = {
      title: 'Title',
      userId: '10',
      userName: 'Author',
      tags: ['t1'],
    };
    const raw = validBase({
      pixivBookmarks: {
        ownerUserId: '42',
        records: [
          {
            illustId: '100',
            bookmarkId: '1000',
            private: false,
            snapshot: validSnap,
            firstSeenAt: 100,
            lastSeenAt: 200,
            deletedAt: 150,
          },
          // Duplicate illustId with newer lastSeenAt -> replaces the one above, +1 invalid
          {
            illustId: '100',
            bookmarkId: '1001',
            private: true,
            snapshot: { ...validSnap, title: 'Newer' },
            firstSeenAt: 120,
            lastSeenAt: 300,
            removedAt: 280,
          },
          // Duplicate illustId with older lastSeenAt -> dropped, +1 invalid
          {
            illustId: '100',
            bookmarkId: '999',
            private: false,
            snapshot: { ...validSnap, title: 'Older' },
            firstSeenAt: 50,
            lastSeenAt: 150,
          },
          // Invalid: missing private boolean
          {
            illustId: '200',
            bookmarkId: '2000',
            snapshot: validSnap,
            firstSeenAt: 100,
            lastSeenAt: 200,
          },
          // Invalid: bad snapshot
          {
            illustId: '201',
            bookmarkId: '2001',
            private: false,
            snapshot: { title: 123 },
            firstSeenAt: 100,
            lastSeenAt: 200,
          },
          // Invalid: non-numeric lastSeenAt
          {
            illustId: '202',
            bookmarkId: '2002',
            private: false,
            snapshot: validSnap,
            firstSeenAt: 100,
            lastSeenAt: 'bad',
          },
        ],
      },
    });

    const archiveThumbs = new Map<string, ThumbEntry>([
      ['100', { blob: new Blob(['ok']), mime: 'image/webp' }],
      ['200', { blob: new Blob(['dropped']), mime: 'image/webp' }],
    ]);

    const res = parseExportFile(raw, new Map(), archiveThumbs);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.invalid).toBe(5);
    expect(res.data.file.pixivBookmarks?.ownerUserId).toBe('42');
    expect(res.data.file.pixivBookmarks?.records).toHaveLength(1);
    const rec = res.data.file.pixivBookmarks!.records[0]!;
    expect(rec.illustId).toBe('100');
    expect(rec.bookmarkId).toBe('1001');
    expect(rec.private).toBe(true);
    expect(rec.snapshot.title).toBe('Newer');
    expect(rec.lastSeenAt).toBe(300);
    expect(rec.deletedAt).toBeUndefined();
    expect(rec.removedAt).toBe(280);
    expect([...res.data.archiveThumbs.keys()]).toEqual(['100']);
  });

  it('treats malformed pixivBookmarks container as absent and counts it as invalid', () => {
    const res1 = parseExportFile(validBase({ pixivBookmarks: 'nope' }));
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.data.file.pixivBookmarks).toBeUndefined();
      expect(res1.data.invalid).toBe(1);
    }

    const res2 = parseExportFile(
      validBase({ pixivBookmarks: { ownerUserId: '1', records: 'not-array' } }),
    );
    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.data.file.pixivBookmarks).toBeUndefined();
      expect(res2.data.invalid).toBe(1);
    }
  });

  it('ignores pixivBookmarks and archiveThumbs for category and folder scopes', () => {
    const archive = {
      ownerUserId: '42',
      records: [
        {
          illustId: '100',
          bookmarkId: '1000',
          private: false,
          snapshot: { title: 'T', userId: '1', userName: 'A', tags: [] },
          firstSeenAt: 100,
          lastSeenAt: 200,
        },
      ],
    };
    const archiveThumbs = new Map<string, ThumbEntry>([
      ['100', { blob: new Blob(['a']), mime: 'image/webp' }],
    ]);

    const catRes = parseExportFile(
      validBase({
        scope: { type: 'category' },
        categories: [{ id: 'c1', name: 'Cat', order: 0, createdAt: 1 }],
        pixivBookmarks: archive,
      }),
      new Map(),
      archiveThumbs,
    );
    expect(catRes.ok).toBe(true);
    if (catRes.ok) {
      expect(catRes.data.file.pixivBookmarks).toBeUndefined();
      expect(catRes.data.archiveThumbs.size).toBe(0);
      expect(catRes.data.invalid).toBe(0);
    }

    const folderRes = parseExportFile(
      validBase({
        scope: { type: 'folder' },
        folders: [{ id: 'f1', name: 'Fol', categoryId: null, order: 0, createdAt: 1 }],
        pixivBookmarks: archive,
      }),
      new Map(),
      archiveThumbs,
    );
    expect(folderRes.ok).toBe(true);
    if (folderRes.ok) {
      expect(folderRes.data.file.pixivBookmarks).toBeUndefined();
      expect(folderRes.data.archiveThumbs.size).toBe(0);
      expect(folderRes.data.invalid).toBe(0);
    }
  });
});
