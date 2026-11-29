// Shared cloud contracts. See docs/SPEC.md section 13.

import type { ExportFile } from '../backup/types';

export type CloudErrorCode =
  /** No usable access token: the user must sign in (again). */
  | 'authRequired'
  /** Sign-in is not configured in this build (no OAuth client id). */
  | 'notConfigured'
  | 'network'
  | 'rateLimited'
  | 'forbidden'
  | 'notFound'
  /** The remote library file is not a valid PixStash library. */
  | 'invalidRemote'
  /** The remote library file was written by a newer PixStash. */
  | 'newerVersion';

export class CloudRequestError extends Error {
  constructor(
    readonly code: CloudErrorCode,
    readonly status?: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'CloudRequestError';
  }
}

export interface CloudAccount {
  email: string;
  name: string;
}

export interface DriveFileInfo {
  id: string;
  /** Drive's file version; changes on every content or metadata change. */
  version: string;
  modifiedTime: string;
  trashed: boolean;
}

/**
 * Signed-in Drive access (scope drive.file). Every method throws
 * CloudRequestError.
 */
export interface DriveClient {
  getAccount(): Promise<CloudAccount>;
  /** The newest non-trashed file tagged appProperties pixstash=library, or null. */
  findLibraryFile(): Promise<DriveFileInfo | null>;
  /** Metadata of a file, or null when it does not exist (404). */
  getFileInfo(fileId: string): Promise<DriveFileInfo | null>;
  /** File content as text. */
  download(fileId: string): Promise<string>;
  /** Create `library.json` in the `PixStash` folder (created when missing),
   *  tagged appProperties pixstash=library. */
  createLibraryFile(json: string): Promise<DriveFileInfo>;
  /** Replace the content of an existing file; the file id stays the same. */
  updateFile(fileId: string, content: string | Uint8Array): Promise<DriveFileInfo>;
  /** Create `{name}` in `PixStash/Published` (both folders created when
   *  missing; Published tagged pixstash=published), tag the file
   *  appProperties pixstash=part, then share it "anyone with the link:
   *  reader". If sharing fails, the new file is deleted and the error thrown. */
  createPartFile(name: string, content: string | Uint8Array): Promise<DriveFileInfo>;
  /** Delete a file permanently. A missing file (404) is not an error. */
  deleteFile(fileId: string): Promise<void>;
}

/** Returns an access token, or null when the user must sign in. */
export type TokenProvider = (opts?: { forceRefresh?: boolean }) => Promise<string | null>;

// ---- Publish and subscribe (SPEC 13.5, 13.6) ----------------------------

export type PartKind = 'category' | 'folder';

/** Stored encryption parameters for a password-protected publication or subscription. */
export interface CloudEncryption {
  /** Base64-encoded PBKDF2 salt. */
  salt: string;
  /** Base64-encoded derived raw 256-bit AES key (never the password). */
  key: string;
}

/**
 * A category or folder the user published (Dexie table `publications`).
 * Synced with the library (13.4), so every device of the owner sees it.
 */
export interface Publication {
  /** Drive file id; also the primary key. The link is built from it. */
  id: string;
  kind: PartKind;
  /** Category id or folder id in the own library. May point to a deleted
   *  record ("source deleted"); the publication then can only be stopped. */
  sourceId: string;
  /** Name of the source when last published (shown when the source is gone). */
  name: string;
  includeNotes: boolean;
  /** Optional for backwards compatibility with publications made before ratings; absent = false. */
  includeRatings?: boolean;
  publishedAt: number;
  /** Last time the Drive file content was written. */
  updatedAt: number;
  /** partContentHash() of the content last written. */
  contentHash: string;
  /** Present when published with password protection (SPEC 13.5). */
  encryption?: CloudEncryption;
}

export type SubscriptionStatus =
  /** Last check succeeded. */
  | 'ok'
  /** Synced from another device; content not downloaded yet. */
  | 'pending'
  /** The file is gone or no longer public (notFound, unavailable, forbidden). */
  | 'gone'
  /** Network error, rate limit, invalid or newer file. The last copy is kept. */
  | 'error';

/**
 * A subscribed category or folder (Dexie table `subscriptions`). Kept apart
 * from the own library: its items are never own items.
 */
export interface Subscription {
  /** Drive file id; also the primary key. */
  id: string;
  resourceKey?: string;
  kind: PartKind;
  /** Category or folder name from the file (updated on every download). */
  name: string;
  /** The parsed export file (scope category / folder); null while pending. */
  data: ExportFile | null;
  /** SHA-256 hex of the downloaded bytes; '' while pending. */
  contentHash: string;
  checkedAt: number;
  /** Last time `data` changed. */
  updatedAt: number;
  status: SubscriptionStatus;
  addedAt: number;
  order: number;
  /** Present when subscribed to a password-protected publication (SPEC 13.6). */
  encryption?: CloudEncryption;
}

/** The synced part of a subscription (13.6: only the list is synced). */
export interface SubscriptionRef {
  id: string;
  resourceKey?: string;
  kind: PartKind;
  name: string;
  addedAt: number;
  order: number;
  encryption?: CloudEncryption;
}

export interface SyncStateRecord {
  id: 'library';
  fileId: string;
  remoteVersion: string;
  /** stableStringify(normalizeContent(content)) after the last successful sync. */
  base: string;
  syncedAt: number;
}
