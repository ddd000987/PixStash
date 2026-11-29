// Import / export contract. Keep in sync with docs/SPEC.md section 8.
//
// Two units:
// - Library: the whole library. Importing it REPLACES the current library
//   (and, if the file includes an optional Pixiv bookmark archive, merges it
//   into the local archive without clearing existing archive records).
// - Part: one category (with its folders) or one folder. Importing it adds a
//   new category, or a new folder under "No category". A name clash is
//   resolved by the user: give up, or pick another name.
//
// Module layout:
// - format.ts  parseExportFile(): validate and migrate raw JSON
// - export.ts  buildExport(), collectThumbs(), collectArchiveThumbs(), exportFileName()
// - zip.ts     jsonBlob(), packZip(), readBackupFile()
// - import.ts  replaceLibrary(), previewPartImport(), importPart()
//
// Import is the one exception to "the background is the only writer": the
// library page writes in one Dexie transaction, because files and thumbnail
// blobs cannot be passed to the service worker efficiently. The page then
// sends `importApplied` so the background broadcasts and queues thumbs.

import type {
  Category,
  Folder,
  FolderItem,
  Item,
  PixivBookmark,
} from '../types';

export const EXPORT_FORMAT = 'pixstash';
export const EXPORT_VERSION = 2;

/** JSON file name inside the zip. */
export const ZIP_JSON_NAME = 'pixstash.json';
/** Folder for thumbnails inside the zip: `thumbs/{encodeURIComponent(key)}.{ext}`. */
export const ZIP_THUMBS_DIR = 'thumbs/';
/** Folder for archived Pixiv bookmark thumbnails inside the zip: `pixiv-bookmarks/thumbs/{encodeURIComponent(illustId)}.{ext}`. */
export const ZIP_ARCHIVE_THUMBS_DIR = 'pixiv-bookmarks/thumbs/';

/**
 * - all: every table. Folders keep their ids; includes Unsorted.
 * - category: exactly one category, its folders, their items and memberships.
 * - folder: exactly one folder (never Unsorted), categoryId null, its items
 *   and memberships. No categories.
 */
export type ExportScope =
  | { type: 'all' }
  | { type: 'category' }
  | { type: 'folder' };

export type ExportRequest =
  | { type: 'all' }
  | { type: 'category'; categoryId: string }
  | { type: 'folder'; folderId: string };

export interface ExportFileV1 {
  format: typeof EXPORT_FORMAT;
  version: 1;
  /** ISO 8601 */
  exportedAt: string;
  scope: ExportScope;
  categories: Category[];
  folders: Folder[];
  items: Item[];
  folderItems: FolderItem[];
}

export interface ExportPixivBookmarks {
  ownerUserId: string | null;
  records: PixivBookmark[];
}

export interface ExportFileV2 {
  format: typeof EXPORT_FORMAT;
  version: 2;
  /** ISO 8601 */
  exportedAt: string;
  scope: ExportScope;
  categories: Category[];
  folders: Folder[];
  items: Item[];
  folderItems: FolderItem[];
  /** Optional Pixiv bookmark archive (whole-library export only). */
  pixivBookmarks?: ExportPixivBookmarks;
}

export type ExportFile = ExportFileV2;

export interface ThumbEntry {
  blob: Blob;
  mime: string;
}

/** A parsed backup file, ready for preview and import. */
export interface BackupData {
  file: ExportFile;
  /** Thumbnails from a zip, by item key. Empty for a plain json. */
  thumbs: Map<string, ThumbEntry>;
  /** Archived Pixiv bookmark thumbnails from a zip, by illustId. Empty for a plain json or no archive. */
  archiveThumbs: Map<string, ThumbEntry>;
  /** Records dropped during validation (bad shape, dangling references). */
  invalid: number;
}

export type ParseError =
  /** Not JSON, wrong `format`, bad structure for its scope. */
  | 'invalidFile'
  /** `version` is newer than EXPORT_VERSION or unknown container version. */
  | 'newerVersion'
  /** Zip without pixstash.json. */
  | 'missingJson'
  /** Encrypted container read without a password or key. */
  | 'passwordRequired'
  /** Encrypted container failed to decrypt (wrong password or damaged). */
  | 'wrongPassword';

export type ParseResult =
  | { ok: true; data: BackupData }
  | { ok: false; error: ParseError; message?: string };

export interface ImportOptions {
  /** Write zip thumbnails (library: all of them; part: new items only). */
  writeThumbs: boolean;
  /** For tests. */
  now?: () => number;
}

// ---- Library (replace) ---------------------------------------------------

export interface LibraryCounts {
  items: number;
  categories: number;
  /** Excluding Unsorted. */
  folders: number;
  thumbs: number;
}

export interface ReplaceArchiveSummary {
  added: number;
  updated: number;
  kept: number;
  thumbsWritten: number;
}

export interface ReplaceSummary {
  /** What the library holds now. */
  counts: LibraryCounts;
  /** Present when the file contained a Pixiv bookmark archive. */
  archive?: ReplaceArchiveSummary;
}

// ---- Part (category or folder) -------------------------------------------

export type PartKind = 'category' | 'folder';

export type PartNameError = 'emptyName' | 'nameTooLong' | 'duplicateName';

export interface PartPreview {
  kind: PartKind;
  /** Name in the file. */
  name: string;
  /** The name clashes with an existing category (kind category) or an existing
   *  folder under "No category" (kind folder). Case-insensitive, trimmed. */
  conflict: boolean;
  /** First free `Name (2)`, `Name (3)`... (equals `name` when no conflict). */
  suggestedName: string;
  /** Lower-cased trimmed names already taken, for live validation in the UI. */
  takenNames: string[];
  /** Folders that will be created (1 for kind folder). */
  folders: number;
  items: {
    total: number;
    /** Not in the library yet: will be added. */
    new: number;
    /** Already in the library: kept as is, only added to the imported folders. */
    existing: number;
  };
  memberships: number;
  /** Thumbnails in the zip for new items. */
  thumbs: number;
  invalid: number;
}

export type PartImportResult =
  | {
      ok: true;
      kind: PartKind;
      /** Final name of the created category or folder. */
      name: string;
      foldersAdded: number;
      itemsAdded: number;
      itemsExisting: number;
      membershipsAdded: number;
      thumbsWritten: number;
      /** Keys of items that were added. */
      changedKeys: string[];
    }
  | { ok: false; error: PartNameError };
