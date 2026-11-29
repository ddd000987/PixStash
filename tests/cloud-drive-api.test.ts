import { describe, expect, it, vi } from 'vitest';
import { createDriveClient } from '../src/lib/cloud/driveApi';
import { CloudRequestError, type TokenProvider } from '../src/lib/cloud/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function googleErrorResponse(
  status: number,
  message: string,
  reason?: string,
): Response {
  return jsonResponse(
    {
      error: {
        message,
        errors: reason ? [{ reason }] : [],
      },
    },
    status,
  );
}

describe('createDriveClient', () => {
  describe('authentication and 401 retry', () => {
    it('sends Authorization Bearer header on every request', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok-1');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            user: { emailAddress: 'a@b.com', displayName: 'Alice' },
          }),
        );

      const client = createDriveClient(getToken, fakeFetch);
      await client.getAccount();

      expect(fakeFetch).toHaveBeenCalledTimes(1);
      const [, init] = fakeFetch.mock.calls[0]!;
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer tok-1',
      );
    });

    it('throws authRequired without calling fetch when token is null', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue(null);
      const fakeFetch = vi.fn<typeof fetch>();
      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.getAccount()).rejects.toMatchObject({
        name: 'CloudRequestError',
        code: 'authRequired',
      });
      expect(fakeFetch).not.toHaveBeenCalled();
    });

    it('refreshes once on 401 and retries with the new token', async () => {
      const getToken = vi
        .fn<TokenProvider>()
        .mockResolvedValueOnce('stale-tok')
        .mockResolvedValueOnce('fresh-tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(googleErrorResponse(401, 'Invalid Credentials'))
        .mockResolvedValueOnce(
          jsonResponse({
            user: { emailAddress: 'a@b.com', displayName: 'Alice' },
          }),
        );

      const client = createDriveClient(getToken, fakeFetch);
      const account = await client.getAccount();

      expect(account).toEqual({ email: 'a@b.com', name: 'Alice' });
      expect(getToken).toHaveBeenNthCalledWith(1);
      expect(getToken).toHaveBeenNthCalledWith(2, { forceRefresh: true });
      expect(fakeFetch).toHaveBeenCalledTimes(2);
      expect(
        new Headers(fakeFetch.mock.calls[1]![1]?.headers).get('Authorization'),
      ).toBe('Bearer fresh-tok');
    });

    it('throws authRequired when 401 happens twice', async () => {
      const getToken = vi
        .fn<TokenProvider>()
        .mockResolvedValueOnce('tok-1')
        .mockResolvedValueOnce('tok-2');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(googleErrorResponse(401, 'Expired'))
        .mockResolvedValueOnce(googleErrorResponse(401, 'Still invalid'));

      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.getAccount()).rejects.toMatchObject({
        name: 'CloudRequestError',
        code: 'authRequired',
      });
      expect(fakeFetch).toHaveBeenCalledTimes(2);
    });

    it('throws authRequired when forceRefresh returns null after 401', async () => {
      const getToken = vi
        .fn<TokenProvider>()
        .mockResolvedValueOnce('tok-1')
        .mockResolvedValueOnce(null);
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(googleErrorResponse(401, 'Expired'));

      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.getAccount()).rejects.toMatchObject({
        name: 'CloudRequestError',
        code: 'authRequired',
      });
      expect(fakeFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('error mapping', () => {
    it('maps 403 rate limit reasons to rateLimited', async () => {
      for (const reason of [
        'userRateLimitExceeded',
        'rateLimitExceeded',
        'dailyLimitExceeded',
        'quotaExceeded',
      ]) {
        const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
        const fakeFetch = vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(
            googleErrorResponse(403, `Rate limited (${reason})`, reason),
          );
        const client = createDriveClient(getToken, fakeFetch);

        await expect(client.download('file-1')).rejects.toMatchObject({
          code: 'rateLimited',
          status: 403,
          message: `Rate limited (${reason})`,
        });
      }
    });

    it('maps other 403 responses to forbidden', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          googleErrorResponse(403, 'Insufficient permissions', 'insufficientPermissions'),
        );
      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.download('file-1')).rejects.toMatchObject({
        code: 'forbidden',
        status: 403,
        message: 'Insufficient permissions',
      });
    });

    it('maps 404 to notFound', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(googleErrorResponse(404, 'File not found'));
      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.download('missing')).rejects.toMatchObject({
        code: 'notFound',
        status: 404,
        message: 'File not found',
      });
    });

    it('maps 429 to rateLimited', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(googleErrorResponse(429, 'Too many requests'));
      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.download('file-1')).rejects.toMatchObject({
        code: 'rateLimited',
        status: 429,
        message: 'Too many requests',
      });
    });

    it('maps 500 to network with status', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(googleErrorResponse(500, 'Backend Error'));
      const client = createDriveClient(getToken, fakeFetch);

      await expect(client.download('file-1')).rejects.toMatchObject({
        code: 'network',
        status: 500,
        message: 'Backend Error',
      });
    });

    it('maps fetch rejection to network', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const client = createDriveClient(getToken, fakeFetch);

      try {
        await client.download('file-1');
        expect.fail('Expected CloudRequestError');
      } catch (err) {
        expect(err).toBeInstanceOf(CloudRequestError);
        expect((err as CloudRequestError).code).toBe('network');
        expect((err as CloudRequestError).message).toBe('Failed to fetch');
      }
    });
  });

  describe('methods', () => {
    it('getAccount requests about endpoint and defaults missing displayName to empty string', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({ user: { emailAddress: 'noname@example.com' } }),
        );
      const client = createDriveClient(getToken, fakeFetch);

      const account = await client.getAccount();
      expect(account).toEqual({ email: 'noname@example.com', name: '' });

      const [rawUrl, init] = fakeFetch.mock.calls[0]!;
      const url = new URL(String(rawUrl));
      expect(init?.method).toBe('GET');
      expect(url.origin + url.pathname).toBe(
        'https://www.googleapis.com/drive/v3/about',
      );
      expect(url.searchParams.get('fields')).toBe(
        'user(displayName,emailAddress)',
      );
    });

    it('findLibraryFile queries by appProperties and returns first file or null', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            files: [
              {
                id: 'lib-1',
                version: '42',
                modifiedTime: '2026-11-25T12:00:00Z',
              },
            ],
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ files: [] }));

      const client = createDriveClient(getToken, fakeFetch);

      const found = await client.findLibraryFile();
      expect(found).toEqual({
        id: 'lib-1',
        version: '42',
        modifiedTime: '2026-11-25T12:00:00Z',
        trashed: false,
      });

      const [rawUrl, init] = fakeFetch.mock.calls[0]!;
      const url = new URL(String(rawUrl));
      expect(init?.method).toBe('GET');
      expect(url.origin + url.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files',
      );
      expect(url.searchParams.get('q')).toBe(
        "appProperties has { key='pixstash' and value='library' } and trashed=false",
      );
      expect(url.searchParams.get('orderBy')).toBe('modifiedTime desc');
      expect(url.searchParams.get('pageSize')).toBe('1');
      expect(url.searchParams.get('spaces')).toBe('drive');
      expect(url.searchParams.get('fields')).toBe(
        'files(id,version,modifiedTime,trashed)',
      );

      expect(await client.findLibraryFile()).toBeNull();
    });

    it('getFileInfo returns DriveFileInfo on 200 and null on 404', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'f-1',
            version: '7',
            modifiedTime: '2026-11-25T12:00:00Z',
            trashed: true,
          }),
        )
        .mockResolvedValueOnce(googleErrorResponse(404, 'Not Found'));

      const client = createDriveClient(getToken, fakeFetch);

      const info = await client.getFileInfo('f-1');
      expect(info).toEqual({
        id: 'f-1',
        version: '7',
        modifiedTime: '2026-11-25T12:00:00Z',
        trashed: true,
      });

      const [rawUrl, init] = fakeFetch.mock.calls[0]!;
      const url = new URL(String(rawUrl));
      expect(init?.method).toBe('GET');
      expect(url.origin + url.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files/f-1',
      );
      expect(url.searchParams.get('fields')).toBe(
        'id,version,modifiedTime,trashed',
      );

      expect(await client.getFileInfo('missing')).toBeNull();
    });

    it('download requests alt=media and returns response text', async () => {
      const payload = '{"format":"pixstash","version":1}';
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(payload, { status: 200 }));

      const client = createDriveClient(getToken, fakeFetch);
      expect(await client.download('f-99')).toBe(payload);

      const [rawUrl, init] = fakeFetch.mock.calls[0]!;
      const url = new URL(String(rawUrl));
      expect(init?.method).toBe('GET');
      expect(url.origin + url.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files/f-99',
      );
      expect(url.searchParams.get('alt')).toBe('media');
    });

    it('createLibraryFile reuses existing PixStash folder and uploads multipart', async () => {
      const payload = '{"format":"pixstash","version":1}';
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'folder-1' }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'lib-new',
            version: '1',
            modifiedTime: '2026-11-25T12:00:00Z',
            trashed: false,
          }),
        );

      const client = createDriveClient(getToken, fakeFetch);
      const info = await client.createLibraryFile(payload);

      expect(info).toEqual({
        id: 'lib-new',
        version: '1',
        modifiedTime: '2026-11-25T12:00:00Z',
        trashed: false,
      });
      expect(fakeFetch).toHaveBeenCalledTimes(2);

      // Call 1: folder lookup
      const [folderUrlRaw, folderInit] = fakeFetch.mock.calls[0]!;
      const folderUrl = new URL(String(folderUrlRaw));
      expect(folderInit?.method).toBe('GET');
      expect(folderUrl.origin + folderUrl.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files',
      );
      expect(folderUrl.searchParams.get('q')).toBe(
        "appProperties has { key='pixstash' and value='root' } and mimeType='application/vnd.google-apps.folder' and trashed=false",
      );
      expect(folderUrl.searchParams.get('pageSize')).toBe('1');
      expect(folderUrl.searchParams.get('fields')).toBe('files(id)');

      // Call 2: multipart upload
      const [uploadUrlRaw, uploadInit] = fakeFetch.mock.calls[1]!;
      const uploadUrl = new URL(String(uploadUrlRaw));
      expect(uploadInit?.method).toBe('POST');
      expect(uploadUrl.origin + uploadUrl.pathname).toBe(
        'https://www.googleapis.com/upload/drive/v3/files',
      );
      expect(uploadUrl.searchParams.get('uploadType')).toBe('multipart');
      expect(uploadUrl.searchParams.get('fields')).toBe(
        'id,version,modifiedTime,trashed',
      );

      const contentType = new Headers(uploadInit?.headers).get('Content-Type');
      expect(contentType).toMatch(/^multipart\/related; boundary=/);
      const boundary = contentType!.split('boundary=')[1]!;
      const body = String(uploadInit?.body);
      expect(body).toContain(`--${boundary}\r\n`);
      expect(body).toContain(`--${boundary}--`);
      expect(body).toContain(
        JSON.stringify({
          name: 'library.json',
          mimeType: 'application/json',
          parents: ['folder-1'],
          appProperties: { pixstash: 'library' },
        }),
      );
      expect(body).toContain(payload);
    });

    it('createLibraryFile creates PixStash folder when missing', async () => {
      const payload = '{"format":"pixstash","version":1}';
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [] }))
        .mockResolvedValueOnce(jsonResponse({ id: 'folder-created' }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'lib-2',
            version: '1',
            modifiedTime: '2026-11-25T13:00:00Z',
          }),
        );

      const client = createDriveClient(getToken, fakeFetch);
      const info = await client.createLibraryFile(payload);

      expect(info).toEqual({
        id: 'lib-2',
        version: '1',
        modifiedTime: '2026-11-25T13:00:00Z',
        trashed: false,
      });
      expect(fakeFetch).toHaveBeenCalledTimes(3);

      // Call 2: folder creation
      const [createFolderUrlRaw, createFolderInit] = fakeFetch.mock.calls[1]!;
      const createFolderUrl = new URL(String(createFolderUrlRaw));
      expect(createFolderInit?.method).toBe('POST');
      expect(createFolderUrl.origin + createFolderUrl.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files',
      );
      expect(createFolderUrl.searchParams.get('fields')).toBe('id');
      expect(JSON.parse(String(createFolderInit?.body))).toEqual({
        name: 'PixStash',
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { pixstash: 'root' },
      });

      // Call 3: multipart upload references the newly created folder
      const [, uploadInit] = fakeFetch.mock.calls[2]!;
      expect(String(uploadInit?.body)).toContain('"parents":["folder-created"]');
    });

    it('updateFile sends PATCH media upload with JSON body', async () => {
      const payload = '{"format":"pixstash","version":1,"items":[]}';
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'lib-1',
            version: '9',
            modifiedTime: '2026-11-25T14:00:00Z',
            trashed: false,
          }),
        );

      const client = createDriveClient(getToken, fakeFetch);
      const info = await client.updateFile('lib-1', payload);

      expect(info).toEqual({
        id: 'lib-1',
        version: '9',
        modifiedTime: '2026-11-25T14:00:00Z',
        trashed: false,
      });

      const [rawUrl, init] = fakeFetch.mock.calls[0]!;
      const url = new URL(String(rawUrl));
      expect(init?.method).toBe('PATCH');
      expect(url.origin + url.pathname).toBe(
        'https://www.googleapis.com/upload/drive/v3/files/lib-1',
      );
      expect(url.searchParams.get('uploadType')).toBe('media');
      expect(url.searchParams.get('fields')).toBe(
        'id,version,modifiedTime,trashed',
      );
      expect(new Headers(init?.headers).get('Content-Type')).toBe(
        'application/json',
      );
      expect(init?.body).toBe(payload);
    });

    it('createPartFile reuses existing PixStash and Published folders and sets public reader permission', async () => {
      const payload = '{"format":"pixstash","version":1,"scope":{"type":"folder"}}';
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'root-1' }] }))
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'pub-1' }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'part-1',
            version: '1',
            modifiedTime: '2026-11-27T00:00:00Z',
            trashed: false,
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ id: 'anyoneWithLink' }));

      const client = createDriveClient(getToken, fakeFetch);
      const info = await client.createPartFile('Favorites.json', payload);

      expect(info).toEqual({
        id: 'part-1',
        version: '1',
        modifiedTime: '2026-11-27T00:00:00Z',
        trashed: false,
      });
      expect(fakeFetch).toHaveBeenCalledTimes(4);

      // Call 2: Published folder lookup under root-1
      const [pubLookupRaw, pubLookupInit] = fakeFetch.mock.calls[1]!;
      const pubLookupUrl = new URL(String(pubLookupRaw));
      expect(pubLookupInit?.method).toBe('GET');
      expect(pubLookupUrl.searchParams.get('q')).toBe(
        "appProperties has { key='pixstash' and value='published' } and 'root-1' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false",
      );

      // Call 3: multipart upload in pub-1 tagged part
      const [uploadUrlRaw, uploadInit] = fakeFetch.mock.calls[2]!;
      const uploadUrl = new URL(String(uploadUrlRaw));
      expect(uploadInit?.method).toBe('POST');
      expect(uploadUrl.origin + uploadUrl.pathname).toBe(
        'https://www.googleapis.com/upload/drive/v3/files',
      );
      expect(uploadUrl.searchParams.get('uploadType')).toBe('multipart');
      expect(String(uploadInit?.body)).toContain(
        JSON.stringify({
          name: 'Favorites.json',
          mimeType: 'application/json',
          parents: ['pub-1'],
          appProperties: { pixstash: 'part' },
        }),
      );
      expect(String(uploadInit?.body)).toContain(payload);

      // Call 4: permission call
      const [permUrlRaw, permInit] = fakeFetch.mock.calls[3]!;
      const permUrl = new URL(String(permUrlRaw));
      expect(permInit?.method).toBe('POST');
      expect(permUrl.origin + permUrl.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files/part-1/permissions',
      );
      expect(JSON.parse(String(permInit?.body))).toEqual({
        role: 'reader',
        type: 'anyone',
      });
    });

    it('createPartFile creates PixStash and Published folders when missing', async () => {
      const payload = '{"format":"pixstash","version":1}';
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [] }))
        .mockResolvedValueOnce(jsonResponse({ id: 'root-new' }))
        .mockResolvedValueOnce(jsonResponse({ files: [] }))
        .mockResolvedValueOnce(jsonResponse({ id: 'pub-new' }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'part-2',
            version: '1',
            modifiedTime: '2026-11-27T00:00:00Z',
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ id: 'anyoneWithLink' }));

      const client = createDriveClient(getToken, fakeFetch);
      const info = await client.createPartFile('Art.json', payload);

      expect(info.id).toBe('part-2');
      expect(fakeFetch).toHaveBeenCalledTimes(6);

      // Call 4: Published folder creation under root-new
      const [createPubUrlRaw, createPubInit] = fakeFetch.mock.calls[3]!;
      const createPubUrl = new URL(String(createPubUrlRaw));
      expect(createPubInit?.method).toBe('POST');
      expect(createPubUrl.origin + createPubUrl.pathname).toBe(
        'https://www.googleapis.com/drive/v3/files',
      );
      expect(JSON.parse(String(createPubInit?.body))).toEqual({
        name: 'Published',
        mimeType: 'application/vnd.google-apps.folder',
        parents: ['root-new'],
        appProperties: { pixstash: 'published' },
      });

      // Call 5: multipart upload references pub-new
      const [, uploadInit] = fakeFetch.mock.calls[4]!;
      expect(String(uploadInit?.body)).toContain('"parents":["pub-new"]');
    });

    it('createPartFile deletes the uploaded file and rethrows when permission call fails', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'root-1' }] }))
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'pub-1' }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'part-orphan',
            version: '1',
            modifiedTime: '2026-11-27T00:00:00Z',
          }),
        )
        .mockResolvedValueOnce(googleErrorResponse(403, 'Sharing disabled'))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      const client = createDriveClient(getToken, fakeFetch);
      await expect(
        client.createPartFile('Fail.json', '{}'),
      ).rejects.toMatchObject({
        code: 'forbidden',
        status: 403,
        message: 'Sharing disabled',
      });

      expect(fakeFetch).toHaveBeenCalledTimes(5);
      const [delUrlRaw, delInit] = fakeFetch.mock.calls[4]!;
      expect(delInit?.method).toBe('DELETE');
      expect(String(delUrlRaw)).toBe(
        'https://www.googleapis.com/drive/v3/files/part-orphan',
      );
    });

    it('createPartFile ignores cleanup delete error and still rethrows original permission error', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'root-1' }] }))
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'pub-1' }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'part-orphan-2',
            version: '1',
            modifiedTime: '2026-11-27T00:00:00Z',
          }),
        )
        .mockResolvedValueOnce(googleErrorResponse(403, 'Sharing disabled'))
        .mockResolvedValueOnce(googleErrorResponse(500, 'Delete failed'));

      const client = createDriveClient(getToken, fakeFetch);
      await expect(
        client.createPartFile('Fail.json', '{}'),
      ).rejects.toMatchObject({
        code: 'forbidden',
        status: 403,
        message: 'Sharing disabled',
      });
    });

    it('deleteFile resolves on 204 and 404', async () => {
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(googleErrorResponse(404, 'Not Found'));

      const client = createDriveClient(getToken, fakeFetch);
      await expect(client.deleteFile('file-1')).resolves.toBeUndefined();
      await expect(client.deleteFile('missing')).resolves.toBeUndefined();

      expect(fakeFetch).toHaveBeenCalledTimes(2);
      const [url1, init1] = fakeFetch.mock.calls[0]!;
      expect(init1?.method).toBe('DELETE');
      expect(String(url1)).toBe(
        'https://www.googleapis.com/drive/v3/files/file-1',
      );
    });

    it('createPartFile and updateFile upload binary Uint8Array as application/octet-stream', async () => {
      const payload = new Uint8Array([0x50, 0x58, 0x53, 0x45, 1, 0, 0, 0, 2]);
      const getToken = vi.fn<TokenProvider>().mockResolvedValue('tok');
      const fakeFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'root-1' }] }))
        .mockResolvedValueOnce(jsonResponse({ files: [{ id: 'pub-1' }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'part-bin',
            version: '1',
            modifiedTime: '2026-11-27T00:00:00Z',
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ id: 'anyoneWithLink' }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: 'part-bin',
            version: '2',
            modifiedTime: '2026-11-27T01:00:00Z',
          }),
        );

      const client = createDriveClient(getToken, fakeFetch);
      await client.createPartFile('pixstash.pixstash', payload);
      await client.updateFile('part-bin', payload);

      const [, createInit] = fakeFetch.mock.calls[2]!;
      expect(createInit?.body).toBeInstanceOf(Uint8Array);
      const createText = new TextDecoder().decode(createInit!.body as Uint8Array);
      expect(createText).toContain('"name":"pixstash.pixstash"');
      expect(createText).toContain('"mimeType":"application/octet-stream"');
      expect(createText).toContain('Content-Type: application/octet-stream');

      const [, updateInit] = fakeFetch.mock.calls[4]!;
      expect(new Headers(updateInit?.headers).get('Content-Type')).toBe(
        'application/octet-stream',
      );
      expect(updateInit?.body).toBeInstanceOf(Uint8Array);
      expect(updateInit?.body).toEqual(payload);
    });
  });
});
