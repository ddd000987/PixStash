// Google Drive access. See docs/SPEC.md section 13.2.
//
// Public files are read from Drive's direct download URL, which needs no API
// key or Google Cloud project. It is not a documented API, so everything that
// depends on its behaviour stays in this file.

export interface DriveFileRef {
  fileId: string;
  resourceKey?: string;
}

export type DriveError =
  /** Not a Google Drive file link. */
  | 'invalidLink'
  /** 404. */
  | 'notFound'
  /** Redirected (sign-in page: not shared publicly) or an HTML page instead
   *  of a file (Google Docs file, quota page, …). */
  | 'unavailable'
  /** 403. */
  | 'forbidden'
  /** 429. */
  | 'rateLimited'
  | 'tooLarge'
  | 'network';

export type FetchPublicFileResult =
  | { ok: true; name: string; blob: Blob }
  | { ok: false; error: DriveError; status?: number; message?: string };

export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

/** Host of the direct download URL; must match the optional host permission. */
export const DRIVE_DOWNLOAD_ORIGIN = 'https://drive.usercontent.google.com';

const BARE_ID_RE = /^[A-Za-z0-9_-]{20,}$/;
const FILE_ID_RE = /^[A-Za-z0-9_-]+$/;
const FILE_D_PATH_RE = /^\/file\/d\/([A-Za-z0-9_-]+)(?:\/|$)/;

export function parseDriveLink(input: string): DriveFileRef | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (BARE_ID_RE.test(trimmed)) {
    return { fileId: trimmed };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }

  const host = url.hostname.toLowerCase();
  let fileId: string | null = null;

  if (host === 'drive.google.com' || host === 'docs.google.com') {
    const match = FILE_D_PATH_RE.exec(url.pathname);
    if (match?.[1]) {
      fileId = match[1];
    } else if (
      host === 'drive.google.com' &&
      (url.pathname === '/open' || url.pathname === '/uc')
    ) {
      fileId = url.searchParams.get('id');
    }
  } else if (
    host === 'drive.usercontent.google.com' &&
    url.pathname === '/download'
  ) {
    fileId = url.searchParams.get('id');
  }

  if (!fileId || !FILE_ID_RE.test(fileId)) {
    return null;
  }

  const resourceKey = url.searchParams.get('resourcekey')?.trim();
  if (resourceKey) {
    return { fileId, resourceKey };
  }
  return { fileId };
}

/** The shareable link of a Drive file (what "Copy link" copies). */
export function driveShareLink(ref: DriveFileRef): string {
  const base = `https://drive.google.com/file/d/${encodeURIComponent(ref.fileId)}/view?usp=sharing`;
  return ref.resourceKey
    ? `${base}&resourcekey=${encodeURIComponent(ref.resourceKey)}`
    : base;
}

/** Direct download URL of a public file. `confirm=t` skips the virus-scan
 *  page Drive shows for large files. */
export function driveDownloadUrl(ref: DriveFileRef): string {
  const params = new URLSearchParams({
    id: ref.fileId,
    export: 'download',
    confirm: 't',
  });
  if (ref.resourceKey) params.set('resourcekey', ref.resourceKey);
  return `${DRIVE_DOWNLOAD_ORIGIN}/download?${params.toString()}`;
}

/** File name from a Content-Disposition header, or null. */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;

  const extended = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (extended?.[1]) {
    try {
      const name = decodeURIComponent(extended[1].trim());
      if (name) return name;
    } catch {
      // fall through to the plain form
    }
  }

  const quoted = /filename\s*=\s*"([^"]*)"/.exec(header);
  if (quoted?.[1]) return quoted[1];

  const plain = /filename\s*=\s*([^;\s]+)/.exec(header);
  if (plain?.[1]) return plain[1];

  return null;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return (
    err !== null &&
    typeof err === 'object' &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Download a file shared with "Anyone with the link".
 *
 * - Cookies are never sent (`credentials: 'omit'`), so only truly public files
 *   work, the same as for anyone the link is shared with.
 * - Redirects are not followed: a public file is served directly, while a
 *   private one redirects to the Google sign-in page.
 * - An abort through `signal` rejects with the AbortError.
 */
export async function fetchPublicFile(
  ref: DriveFileRef,
  opts?: {
    fetch?: typeof fetch;
    signal?: AbortSignal;
    maxBytes?: number;
  },
): Promise<FetchPublicFileResult> {
  const fetchFn = opts?.fetch ?? globalThis.fetch;
  const maxBytes = opts?.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const signal = opts?.signal;

  let res: Response;
  try {
    res = await fetchFn(driveDownloadUrl(ref), {
      credentials: 'omit',
      redirect: 'manual',
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return { ok: false, error: 'network', message: errorMessage(err) };
  }

  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    return { ok: false, error: 'unavailable' };
  }

  if (!res.ok) {
    const status = res.status;
    if (status === 404) return { ok: false, error: 'notFound', status };
    if (status === 403) return { ok: false, error: 'forbidden', status };
    if (status === 429) return { ok: false, error: 'rateLimited', status };
    return { ok: false, error: 'network', status };
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (contentType.startsWith('text/html')) {
    void res.body?.cancel().catch(() => {});
    return { ok: false, error: 'unavailable' };
  }

  const length = Number(res.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) {
    void res.body?.cancel().catch(() => {});
    return { ok: false, error: 'tooLarge' };
  }

  let blob: Blob;
  try {
    blob = await res.blob();
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return { ok: false, error: 'network', message: errorMessage(err) };
  }

  if (blob.size > maxBytes) {
    return { ok: false, error: 'tooLarge' };
  }

  const name =
    filenameFromDisposition(res.headers.get('content-disposition')) ??
    'pixstash.json';
  return { ok: true, name, blob };
}
