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
    follows: [],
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

  it('validates top-level arrays, scope, exportedAt, and allows missing follows', () => {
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

    const withoutFollows = validBase();
    delete (withoutFollows as Record<string, unknown>).follows;
    const res = parseExportFile(withoutFollows);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.file.follows).toEqual([]);
      expect(res.data.invalid).toBe(0);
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

    // Re-points folders to the single category and drops follows (counting them as invalid)
    const repoint = parseExportFile(
      validBase({
        scope: { type: 'category' },
        categories: [{ id: 'c1', name: 'Anime', order: 0, createdAt: 1 }],
        folders: [
          { id: 'f1', name: 'A', categoryId: 'other-cat', order: 0, createdAt: 2 },
          { id: 'f2', name: 'B', categoryId: null, order: 1, createdAt: 3 },
        ],
        follows: [
          {
            userId: '50',
            followedAt: 100,
            snapshot: { name: 'Alice', avatarUrl: '', fetchedAt: 1 },
          },
        ],
      }),
    );
    expect(repoint.ok).toBe(true);
    if (repoint.ok) {
      expect(repoint.data.file.folders.map((f) => f.categoryId)).toEqual([
        'c1',
        'c1',
      ]);
      expect(repoint.data.file.follows).toEqual([]);
      expect(repoint.data.invalid).toBe(1);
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

    // Forces categoryId null, drops categories & follows (counting as invalid); 0 items is valid
    const validFolder = parseExportFile(
      validBase({
        scope: { type: 'folder', extra: 'x' },
        categories: [{ id: 'c1', name: 'Dropped', order: 0, createdAt: 1 }],
        folders: [
          { id: 'f1', name: 'Favs', categoryId: 'c1', order: 2, createdAt: 10 },
        ],
        follows: [
          {
            userId: '50',
            followedAt: 100,
            snapshot: { name: 'Alice', avatarUrl: '', fetchedAt: 1 },
          },
        ],
      }),
    );
    expect(validFolder.ok).toBe(true);
    if (validFolder.ok) {
      expect(validFolder.data.file.scope).toEqual({ type: 'folder' });
      expect(validFolder.data.file.categories).toEqual([]);
      expect(validFolder.data.file.follows).toEqual([]);
      expect(validFolder.data.file.folders).toEqual([
        { id: 'f1', name: 'Favs', categoryId: null, order: 2, createdAt: 10 },
      ]);
      expect(validFolder.data.file.items).toEqual([]);
      expect(validFolder.data.invalid).toBe(2);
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
      follows: [
        {
          userId: '50',
          followedAt: 500,
          lastCheckedAt: 600,
          lastSeenWorkId: '9000',
          snapshot: { name: 'Alice' },
          extra: true,
        },
        // Duplicate follow
        {
          userId: '50',
          followedAt: 700,
          snapshot: { name: 'Alice 2' },
        },
        // Non-digit userId
        {
          userId: 'abc',
          followedAt: 500,
          snapshot: { name: 'Bad' },
        },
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
    expect(invalid).toBe(4 + 2 + 3 + 3 + 2);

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

    expect(file.follows).toEqual([
      {
        userId: '50',
        followedAt: 500,
        lastCheckedAt: 600,
        lastSeenWorkId: '9000',
        snapshot: { name: 'Alice', avatarUrl: '', fetchedAt: 0 },
      },
    ]);

    // Thumbs filtered to keys present in the file
    expect([...res.data.thumbs.keys()]).toEqual(['work:100']);
  });
});
