// Shared cloud contracts. See docs/SPEC.md section 13.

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
  updateFile(fileId: string, json: string): Promise<DriveFileInfo>;
}

/** Returns an access token, or null when the user must sign in. */
export type TokenProvider = (opts?: { forceRefresh?: boolean }) => Promise<string | null>;

export interface SyncStateRecord {
  id: 'library';
  fileId: string;
  remoteVersion: string;
  /** stableStringify(normalizeContent(content)) after the last successful sync. */
  base: string;
  syncedAt: number;
}
