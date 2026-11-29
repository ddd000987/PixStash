// Publish categories and folders to Google Drive. See docs/SPEC.md section 13.5.

import {
  bytesToBase64,
  deriveKey,
  encryptBytes,
  randomBytes,
  SALT_BYTES,
} from '../backup/crypto';
import { buildExport } from '../backup/export';
import type { ExportFile } from '../backup/types';
import type { PixStashDB } from '../db';
import type {
  CloudPublishResult,
  CloudUpdatePublicationResult,
  OkResult,
} from '../messages';
import { UNSORTED_FOLDER_ID, type Item } from '../types';
import { driveShareLink } from './drive';
import { stableStringify } from './merge';
import {
  CloudRequestError,
  type CloudEncryption,
  type DriveClient,
  type PartKind,
  type Publication,
} from './types';

export interface PublishDeps {
  db: PixStashDB;
  drive: DriveClient;
  now?: () => number;
  /** For tests: override PBKDF2 iteration count. */
  pbkdf2Iterations?: number;
}

const PROTECTED_PART_FILENAME = 'pixstash.pixstash';

const INVALID_FILENAME_CHARS_RE = /[/\\:*?"<>|\x00-\x1f\x7f]/g;
const MAX_PART_FILENAME_BASE = 100;

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

function toCloudErrorResult(err: unknown): {
  ok: false;
  error: string;
  message?: string;
} {
  if (err instanceof CloudRequestError) {
    return {
      ok: false,
      error: err.code,
      ...(err.message ? { message: err.message } : {}),
    };
  }
  return {
    ok: false,
    error: 'network',
    message: err instanceof Error ? err.message : String(err),
  };
}

function stripItemFields(
  item: Item,
  includeNotes: boolean,
  includeRatings: boolean,
): Item {
  const dropNote = !includeNotes && 'note' in item && item.note !== undefined;
  const dropRating =
    !includeRatings && 'rating' in item && item.rating !== undefined;
  if (!dropNote && !dropRating) {
    return { ...item };
  }
  const copy = { ...item };
  if (dropNote) delete copy.note;
  if (dropRating) delete copy.rating;
  return copy;
}

function partNameFromFile(kind: PartKind, file: ExportFile): string {
  if (kind === 'category') {
    return file.categories[0]?.name ?? '';
  }
  return file.folders[0]?.name ?? '';
}

/** Build a part export file for a category or folder, or null if the source does not exist. */
export async function buildPartFile(
  db: PixStashDB,
  kind: PartKind,
  sourceId: string,
  includeNotes: boolean,
  now: Date = new Date(),
  includeRatings = false,
): Promise<ExportFile | null> {
  let file: ExportFile;
  try {
    file = await buildExport(
      db,
      kind === 'category'
        ? { type: 'category', categoryId: sourceId }
        : { type: 'folder', folderId: sourceId },
      now,
    );
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message === 'unknownCategory' || err.message === 'unknownFolder')
    ) {
      return null;
    }
    throw err;
  }

  if (!includeNotes || !includeRatings) {
    return {
      ...file,
      items: file.items.map((item) =>
        stripItemFields(item, includeNotes, includeRatings),
      ),
    };
  }
  return file;
}

/** SHA-256 hex of stableStringify of the export file without `exportedAt`. */
export async function partContentHash(file: ExportFile): Promise<string> {
  const { exportedAt: _ignored, ...rest } = file;
  return sha256Hex(stableStringify(rest));
}

/** Sanitise a category or folder name into a safe Drive file name ending in `.json`. */
export function partFileName(name: string): string {
  const cleaned = name
    .replace(INVALID_FILENAME_CHARS_RE, '_')
    .trim()
    .slice(0, MAX_PART_FILENAME_BASE)
    .trim();
  const base = cleaned || 'pixstash';
  return `${base}.json`;
}

export async function publishPart(
  deps: PublishDeps,
  opts: {
    kind: PartKind;
    sourceId: string;
    includeNotes: boolean;
    includeRatings?: boolean;
    password?: string;
  },
): Promise<CloudPublishResult> {
  const { db, drive } = deps;
  const nowTs = (deps.now ?? Date.now)();
  const includeRatings = opts.includeRatings ?? false;

  if (opts.kind === 'folder' && opts.sourceId === UNSORTED_FOLDER_ID) {
    return { ok: false, error: 'builtinFolder' };
  }

  const existing = await db.publications
    .where('sourceId')
    .equals(opts.sourceId)
    .first();
  if (existing) {
    return { ok: false, error: 'alreadyPublished' };
  }

  const file = await buildPartFile(
    db,
    opts.kind,
    opts.sourceId,
    opts.includeNotes,
    new Date(nowTs),
    includeRatings,
  );
  if (!file) {
    return { ok: false, error: 'notFound' };
  }

  const name = partNameFromFile(opts.kind, file);
  const contentHash = await partContentHash(file);
  const json = JSON.stringify(file);

  let encryption: CloudEncryption | undefined;
  let uploadName = partFileName(name);
  let uploadContent: string | Uint8Array = json;

  if (opts.password !== undefined && opts.password.length > 0) {
    const salt = randomBytes(SALT_BYTES);
    const rawKey = await deriveKey(opts.password, salt, deps.pbkdf2Iterations);
    encryption = {
      salt: bytesToBase64(salt),
      key: bytesToBase64(rawKey),
    };
    uploadName = PROTECTED_PART_FILENAME;
    uploadContent = await encryptBytes(new TextEncoder().encode(json), {
      salt,
      rawKey,
      ...(deps.pbkdf2Iterations !== undefined
        ? { iterations: deps.pbkdf2Iterations }
        : {}),
    });
  }

  let info;
  try {
    info = await drive.createPartFile(uploadName, uploadContent);
  } catch (err) {
    return toCloudErrorResult(err);
  }

  const publication: Publication = {
    id: info.id,
    kind: opts.kind,
    sourceId: opts.sourceId,
    name,
    includeNotes: opts.includeNotes,
    includeRatings,
    publishedAt: nowTs,
    updatedAt: nowTs,
    contentHash,
    ...(encryption ? { encryption } : {}),
  };
  await db.publications.put(publication);

  return {
    ok: true,
    publication,
    link: driveShareLink({ fileId: info.id }),
  };
}

export async function updatePublication(
  deps: PublishDeps,
  id: string,
  opts?: { force?: boolean },
): Promise<CloudUpdatePublicationResult> {
  const { db, drive } = deps;
  const nowTs = (deps.now ?? Date.now)();

  const pub = await db.publications.get(id);
  if (!pub) {
    return { ok: false, error: 'notFound' };
  }

  const file = await buildPartFile(
    db,
    pub.kind,
    pub.sourceId,
    pub.includeNotes,
    new Date(nowTs),
    pub.includeRatings ?? false,
  );
  if (!file) {
    return { ok: false, error: 'sourceDeleted' };
  }

  const contentHash = await partContentHash(file);
  if (!opts?.force && contentHash === pub.contentHash) {
    return { ok: true, changed: false };
  }

  const json = JSON.stringify(file);
  let uploadContent: string | Uint8Array = json;
  if (pub.encryption) {
    uploadContent = await encryptBytes(new TextEncoder().encode(json), {
      salt: pub.encryption.salt,
      rawKey: pub.encryption.key,
      ...(deps.pbkdf2Iterations !== undefined
        ? { iterations: deps.pbkdf2Iterations }
        : {}),
    });
  }

  try {
    await drive.updateFile(pub.id, uploadContent);
  } catch (err) {
    return toCloudErrorResult(err);
  }

  const name = partNameFromFile(pub.kind, file);
  await db.publications.update(pub.id, {
    contentHash,
    name,
    updatedAt: nowTs,
  });

  return { ok: true, changed: true };
}

export async function unpublish(
  deps: PublishDeps,
  id: string,
): Promise<OkResult> {
  const { db, drive } = deps;

  const pub = await db.publications.get(id);
  if (!pub) {
    return { ok: false, error: 'notFound' };
  }

  try {
    await drive.deleteFile(pub.id);
  } catch (err) {
    return toCloudErrorResult(err);
  }

  await db.publications.delete(id);
  return { ok: true };
}

export async function updateChangedPublications(
  deps: PublishDeps,
): Promise<{ updated: number; failed: number; lastError?: string }> {
  let updated = 0;
  let failed = 0;
  let lastError: string | undefined;

  try {
    const publications = await deps.db.publications.toArray();
    for (const pub of publications) {
      const source =
        pub.kind === 'category'
          ? await deps.db.categories.get(pub.sourceId)
          : await deps.db.folders.get(pub.sourceId);
      if (!source) continue;

      const res = await updatePublication(deps, pub.id);
      if (res.ok) {
        if (res.changed) updated += 1;
      } else if (res.error !== 'sourceDeleted') {
        failed += 1;
        lastError = res.error;
      }
    }
  } catch (err) {
    failed += 1;
    lastError =
      err instanceof CloudRequestError
        ? err.code
        : err instanceof Error
          ? err.message
          : String(err);
  }

  return {
    updated,
    failed,
    ...(lastError ? { lastError } : {}),
  };
}
