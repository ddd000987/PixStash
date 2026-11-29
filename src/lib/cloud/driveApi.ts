// Signed-in Google Drive API client (scope drive.file). See docs/SPEC.md sections 13.2 and 13.4.

import { toBufferSource } from '../backup/crypto';
import {
  CloudRequestError,
  type CloudAccount,
  type DriveClient,
  type DriveFileInfo,
  type TokenProvider,
} from './types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const FILE_INFO_FIELDS = 'id,version,modifiedTime,trashed';

const LIBRARY_QUERY =
  "appProperties has { key='pixstash' and value='library' } and trashed=false";
const ROOT_FOLDER_QUERY =
  "appProperties has { key='pixstash' and value='root' } and mimeType='application/vnd.google-apps.folder' and trashed=false";

const RATE_LIMIT_REASONS = new Set([
  'userRateLimitExceeded',
  'rateLimitExceeded',
  'dailyLimitExceeded',
  'quotaExceeded',
]);

interface RawDriveFile {
  id?: string;
  version?: string | number;
  modifiedTime?: string;
  trashed?: boolean;
}

interface GoogleErrorBody {
  error?: {
    message?: string;
    errors?: Array<{ reason?: string }>;
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function toDriveFileInfo(raw: RawDriveFile): DriveFileInfo {
  return {
    id: String(raw.id ?? ''),
    version: String(raw.version ?? ''),
    modifiedTime: String(raw.modifiedTime ?? ''),
    trashed: Boolean(raw.trashed ?? false),
  };
}

async function parseGoogleError(
  res: Response,
): Promise<{ message?: string; reasons: string[] }> {
  let text: string;
  try {
    text = await res.text();
  } catch {
    return { reasons: [] };
  }
  if (!text) return { reasons: [] };

  try {
    const parsed = JSON.parse(text) as GoogleErrorBody;
    const message =
      typeof parsed?.error?.message === 'string'
        ? parsed.error.message
        : undefined;
    const reasons = Array.isArray(parsed?.error?.errors)
      ? parsed.error.errors
          .map((e) => e?.reason)
          .filter((r): r is string => typeof r === 'string')
      : [];
    return { message, reasons };
  } catch {
    return { reasons: [] };
  }
}

async function toRequestError(res: Response): Promise<CloudRequestError> {
  const { message, reasons } = await parseGoogleError(res);
  const status = res.status;

  if (status === 403) {
    if (reasons.some((r) => RATE_LIMIT_REASONS.has(r))) {
      return new CloudRequestError('rateLimited', status, message);
    }
    return new CloudRequestError('forbidden', status, message);
  }
  if (status === 404) {
    return new CloudRequestError('notFound', status, message);
  }
  if (status === 429) {
    return new CloudRequestError('rateLimited', status, message);
  }
  return new CloudRequestError('network', status, message);
}

function buildUrl(
  base: string,
  path: string,
  params?: Record<string, string>,
): string {
  const url = `${base}${path}`;
  if (!params) return url;
  const query = new URLSearchParams(params).toString();
  return query ? `${url}?${query}` : url;
}

function makeBoundary(content: string): string {
  let boundary = 'pixstash_boundary_7f3a9c';
  while (content.includes(boundary)) {
    boundary += '_x';
  }
  return boundary;
}

export function createDriveClient(
  getToken: TokenProvider,
  fetchFn?: typeof fetch,
): DriveClient {
  const runFetch: typeof fetch = (input, init) =>
    (fetchFn ?? globalThis.fetch)(input, init);

  async function sendWithToken(
    url: string,
    token: string,
    init?: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', `Bearer ${token}`);
    try {
      return await runFetch(url, { ...init, headers });
    } catch (err) {
      throw new CloudRequestError('network', undefined, errorMessage(err));
    }
  }

  async function request(url: string, init?: RequestInit): Promise<Response> {
    const token = await getToken();
    if (!token) {
      throw new CloudRequestError('authRequired');
    }

    let res = await sendWithToken(url, token, init);

    if (res.status === 401) {
      void res.body?.cancel().catch(() => {});
      const refreshed = await getToken({ forceRefresh: true });
      if (!refreshed) {
        throw new CloudRequestError('authRequired');
      }
      res = await sendWithToken(url, refreshed, init);
      if (res.status === 401) {
        const { message } = await parseGoogleError(res);
        throw new CloudRequestError('authRequired', 401, message);
      }
    }

    if (!res.ok) {
      throw await toRequestError(res);
    }

    return res;
  }

  async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await request(url, init);
    try {
      return (await res.json()) as T;
    } catch (err) {
      throw new CloudRequestError('network', res.status, errorMessage(err));
    }
  }

  function escapeQueryValue(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  async function ensureRootFolder(): Promise<string> {
    const listUrl = buildUrl(DRIVE_API_BASE, '/files', {
      q: ROOT_FOLDER_QUERY,
      pageSize: '1',
      fields: 'files(id)',
    });
    const listData = await requestJson<{ files?: Array<{ id?: string }> }>(
      listUrl,
      { method: 'GET' },
    );
    const existingId = listData.files?.[0]?.id;
    if (existingId) {
      return existingId;
    }

    const createUrl = buildUrl(DRIVE_API_BASE, '/files', { fields: 'id' });
    const created = await requestJson<{ id?: string }>(createUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'PixStash',
        mimeType: FOLDER_MIME_TYPE,
        appProperties: { pixstash: 'root' },
      }),
    });
    if (!created.id) {
      throw new CloudRequestError('network', undefined, 'Missing folder id');
    }
    return created.id;
  }

  async function ensurePublishedFolder(rootId: string): Promise<string> {
    const listUrl = buildUrl(DRIVE_API_BASE, '/files', {
      q: `appProperties has { key='pixstash' and value='published' } and '${escapeQueryValue(rootId)}' in parents and mimeType='${FOLDER_MIME_TYPE}' and trashed=false`,
      pageSize: '1',
      fields: 'files(id)',
    });
    const listData = await requestJson<{ files?: Array<{ id?: string }> }>(
      listUrl,
      { method: 'GET' },
    );
    const existingId = listData.files?.[0]?.id;
    if (existingId) {
      return existingId;
    }

    const createUrl = buildUrl(DRIVE_API_BASE, '/files', { fields: 'id' });
    const created = await requestJson<{ id?: string }>(createUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Published',
        mimeType: FOLDER_MIME_TYPE,
        parents: [rootId],
        appProperties: { pixstash: 'published' },
      }),
    });
    if (!created.id) {
      throw new CloudRequestError('network', undefined, 'Missing folder id');
    }
    return created.id;
  }

  async function createMultipartFile(
    name: string,
    parentId: string,
    pixstashTag: string,
    content: string | Uint8Array,
  ): Promise<DriveFileInfo> {
    const isBinary = content instanceof Uint8Array;
    const mimeType = isBinary ? 'application/octet-stream' : 'application/json';
    const metadata = JSON.stringify({
      name,
      mimeType,
      parents: [parentId],
      appProperties: { pixstash: pixstashTag },
    });

    const url = buildUrl(DRIVE_UPLOAD_BASE, '/files', {
      uploadType: 'multipart',
      fields: FILE_INFO_FIELDS,
    });

    if (!isBinary) {
      const boundary = makeBoundary(metadata + content);
      const body =
        `--${boundary}\r\n` +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        `${metadata}\r\n` +
        `--${boundary}\r\n` +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        `${content}\r\n` +
        `--${boundary}--`;
      const data = await requestJson<RawDriveFile>(url, {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      });
      return toDriveFileInfo(data);
    }

    const boundary = `pixstash_boundary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const encoder = new TextEncoder();
    const head = encoder.encode(
      `--${boundary}\r\n` +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        `${metadata}\r\n` +
        `--${boundary}\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    );
    const tail = encoder.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + content.length + tail.length);
    body.set(head, 0);
    body.set(content, head.length);
    body.set(tail, head.length + content.length);

    const data = await requestJson<RawDriveFile>(url, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: toBufferSource(body),
    });
    return toDriveFileInfo(data);
  }

  async function deleteFile(fileId: string): Promise<void> {
    const url = buildUrl(
      DRIVE_API_BASE,
      `/files/${encodeURIComponent(fileId)}`,
    );
    try {
      await request(url, { method: 'DELETE' });
    } catch (err) {
      if (err instanceof CloudRequestError && err.code === 'notFound') {
        return;
      }
      throw err;
    }
  }

  return {
    async getAccount(): Promise<CloudAccount> {
      const url = buildUrl(DRIVE_API_BASE, '/about', {
        fields: 'user(displayName,emailAddress)',
      });
      const data = await requestJson<{
        user?: { displayName?: string; emailAddress?: string };
      }>(url, { method: 'GET' });
      return {
        email: data.user?.emailAddress ?? '',
        name: data.user?.displayName ?? '',
      };
    },

    async findLibraryFile(): Promise<DriveFileInfo | null> {
      const url = buildUrl(DRIVE_API_BASE, '/files', {
        q: LIBRARY_QUERY,
        orderBy: 'modifiedTime desc',
        pageSize: '1',
        spaces: 'drive',
        fields: `files(${FILE_INFO_FIELDS})`,
      });
      const data = await requestJson<{ files?: RawDriveFile[] }>(url, {
        method: 'GET',
      });
      const first = data.files?.[0];
      return first ? toDriveFileInfo(first) : null;
    },

    async getFileInfo(fileId: string): Promise<DriveFileInfo | null> {
      const url = buildUrl(
        DRIVE_API_BASE,
        `/files/${encodeURIComponent(fileId)}`,
        { fields: FILE_INFO_FIELDS },
      );
      try {
        const data = await requestJson<RawDriveFile>(url, { method: 'GET' });
        return toDriveFileInfo(data);
      } catch (err) {
        if (err instanceof CloudRequestError && err.code === 'notFound') {
          return null;
        }
        throw err;
      }
    },

    async download(fileId: string): Promise<string> {
      const url = buildUrl(
        DRIVE_API_BASE,
        `/files/${encodeURIComponent(fileId)}`,
        { alt: 'media' },
      );
      const res = await request(url, { method: 'GET' });
      try {
        return await res.text();
      } catch (err) {
        throw new CloudRequestError('network', res.status, errorMessage(err));
      }
    },

    async createLibraryFile(json: string): Promise<DriveFileInfo> {
      const folderId = await ensureRootFolder();
      return createMultipartFile('library.json', folderId, 'library', json);
    },

    async updateFile(
      fileId: string,
      content: string | Uint8Array,
    ): Promise<DriveFileInfo> {
      const url = buildUrl(
        DRIVE_UPLOAD_BASE,
        `/files/${encodeURIComponent(fileId)}`,
        {
          uploadType: 'media',
          fields: FILE_INFO_FIELDS,
        },
      );
      const isBinary = content instanceof Uint8Array;
      const data = await requestJson<RawDriveFile>(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': isBinary
            ? 'application/octet-stream'
            : 'application/json',
        },
        body: isBinary ? toBufferSource(content) : content,
      });
      return toDriveFileInfo(data);
    },

    async createPartFile(
      name: string,
      content: string | Uint8Array,
    ): Promise<DriveFileInfo> {
      const rootId = await ensureRootFolder();
      const publishedId = await ensurePublishedFolder(rootId);
      const info = await createMultipartFile(name, publishedId, 'part', content);

      const permUrl = buildUrl(
        DRIVE_API_BASE,
        `/files/${encodeURIComponent(info.id)}/permissions`,
      );
      try {
        await request(permUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'reader', type: 'anyone' }),
        });
      } catch (err) {
        try {
          await deleteFile(info.id);
        } catch {
          // Ignore cleanup errors and rethrow the original permission error.
        }
        throw err;
      }

      return info;
    },

    deleteFile,
  };
}
