import { describe, expect, it, vi } from 'vitest';
import {
  driveDownloadUrl,
  fetchPublicFile,
  filenameFromDisposition,
  parseDriveLink,
} from '../src/lib/cloud/drive';

describe('parseDriveLink', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz_01234';

  it('parses /file/d/{id}/view links with and without resourcekey', () => {
    expect(
      parseDriveLink(
        `https://drive.google.com/file/d/${sampleId}/view?usp=sharing`,
      ),
    ).toEqual({ fileId: sampleId });

    expect(
      parseDriveLink(
        `https://drive.google.com/file/d/${sampleId}/view?usp=sharing&resourcekey=0-abcXYZ`,
      ),
    ).toEqual({ fileId: sampleId, resourceKey: '0-abcXYZ' });
  });

  it('parses /file/d/{id} with any suffix and docs.google.com host', () => {
    expect(
      parseDriveLink(`https://drive.google.com/file/d/${sampleId}`),
    ).toEqual({ fileId: sampleId });
    expect(
      parseDriveLink(`https://drive.google.com/file/d/${sampleId}/preview`),
    ).toEqual({ fileId: sampleId });
    expect(
      parseDriveLink(`https://docs.google.com/file/d/${sampleId}/edit`),
    ).toEqual({ fileId: sampleId });
  });

  it('parses /open?id= and /uc?id= links', () => {
    expect(
      parseDriveLink(`https://drive.google.com/open?id=${sampleId}`),
    ).toEqual({ fileId: sampleId });
    expect(
      parseDriveLink(
        `https://drive.google.com/uc?id=${sampleId}&export=download&resourcekey=0-key`,
      ),
    ).toEqual({ fileId: sampleId, resourceKey: '0-key' });
  });

  it('parses drive.usercontent.google.com/download?id= links', () => {
    expect(
      parseDriveLink(
        `https://drive.usercontent.google.com/download?id=${sampleId}&export=download`,
      ),
    ).toEqual({ fileId: sampleId });
    expect(
      parseDriveLink(
        `https://drive.usercontent.google.com/download?id=${sampleId}&resourcekey=0-rk`,
      ),
    ).toEqual({ fileId: sampleId, resourceKey: '0-rk' });
  });

  it('parses bare file ids and trims surrounding whitespace', () => {
    expect(parseDriveLink(`  ${sampleId}  \n`)).toEqual({ fileId: sampleId });
    expect(
      parseDriveLink(`  https://drive.google.com/open?id=${sampleId}  `),
    ).toEqual({ fileId: sampleId });
  });

  it('rejects other hosts, missing ids, and short garbage', () => {
    expect(
      parseDriveLink(`https://example.com/file/d/${sampleId}/view`),
    ).toBeNull();
    expect(parseDriveLink('https://drive.google.com/open')).toBeNull();
    expect(parseDriveLink('https://drive.google.com/file/d/')).toBeNull();
    expect(parseDriveLink('https://drive.google.com/drive/my-drive')).toBeNull();
    expect(parseDriveLink('http://drive.google.com/uc?export=download')).toBeNull();
    expect(parseDriveLink('not-a-link')).toBeNull();
    expect(parseDriveLink('shortId123')).toBeNull();
    expect(parseDriveLink('')).toBeNull();
  });
});

describe('driveDownloadUrl', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz_01234';

  it('builds download URL without resourcekey when absent', () => {
    const url = new URL(driveDownloadUrl({ fileId: sampleId }));
    expect(url.origin + url.pathname).toBe(
      'https://drive.usercontent.google.com/download',
    );
    expect(url.searchParams.get('id')).toBe(sampleId);
    expect(url.searchParams.get('export')).toBe('download');
    expect(url.searchParams.get('confirm')).toBe('t');
    expect(url.searchParams.has('resourcekey')).toBe(false);
  });

  it('includes resourcekey only when set on the ref', () => {
    const url = new URL(
      driveDownloadUrl({ fileId: sampleId, resourceKey: '0-resKey' }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://drive.usercontent.google.com/download',
    );
    expect(url.searchParams.get('id')).toBe(sampleId);
    expect(url.searchParams.get('export')).toBe('download');
    expect(url.searchParams.get('confirm')).toBe('t');
    expect(url.searchParams.get('resourcekey')).toBe('0-resKey');
  });
});

describe('filenameFromDisposition', () => {
  it('parses quoted filename', () => {
    expect(filenameFromDisposition('attachment; filename="a.json"')).toBe(
      'a.json',
    );
  });

  it('parses UTF-8 extended filename and prefers it over plain filename', () => {
    expect(
      filenameFromDisposition(
        "attachment; filename*=UTF-8''%E6%94%B6%E8%97%8F.json",
      ),
    ).toBe('收藏.json');
    expect(
      filenameFromDisposition(
        `attachment; filename="fallback.json"; filename*=UTF-8''%E6%94%B6%E8%97%8F.json`,
      ),
    ).toBe('收藏.json');
  });

  it('parses unquoted filename', () => {
    expect(filenameFromDisposition('attachment; filename=a.zip')).toBe('a.zip');
  });

  it('returns null for null or headers without filename', () => {
    expect(filenameFromDisposition(null)).toBeNull();
    expect(filenameFromDisposition('')).toBeNull();
    expect(filenameFromDisposition('inline')).toBeNull();
  });
});

describe('fetchPublicFile', () => {
  const fileId = '1AbCdEfGhIjKlMnOpQrStUvWxYz_01234';

  it('downloads the file in one request with omit credentials and manual redirect', async () => {
    const payload = JSON.stringify({ format: 'pixstash', version: 1 });
    const ref = { fileId, resourceKey: '0-resKey' };
    const fakeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(payload, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': 'attachment; filename="backup.json"',
        },
      }),
    );

    const res = await fetchPublicFile(ref, { fetch: fakeFetch });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.name).toBe('backup.json');
    expect(await res.blob.text()).toBe(payload);

    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const [url, init] = fakeFetch.mock.calls[0]!;
    expect(String(url)).toBe(driveDownloadUrl(ref));
    expect(init?.credentials).toBe('omit');
    expect(init?.redirect).toBe('manual');
  });

  it('falls back to pixstash.json when Content-Disposition is absent', async () => {
    const payload = '{"ok":true}';
    const fakeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await fetchPublicFile({ fileId }, { fetch: fakeFetch });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.name).toBe('pixstash.json');
    expect(await res.blob.text()).toBe(payload);
  });

  it('maps opaque redirect and 302 to unavailable', async () => {
    const opaqueRes = {
      type: 'opaqueredirect',
      status: 0,
      ok: false,
    } as unknown as Response;
    const fetchOpaque = vi.fn<typeof fetch>().mockResolvedValueOnce(opaqueRes);

    expect(await fetchPublicFile({ fileId }, { fetch: fetchOpaque })).toEqual({
      ok: false,
      error: 'unavailable',
    });

    const fetch302 = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://accounts.google.com/ServiceLogin' },
      }),
    );

    expect(await fetchPublicFile({ fileId }, { fetch: fetch302 })).toEqual({
      ok: false,
      error: 'unavailable',
    });
  });

  it('maps 200 HTML response to unavailable', async () => {
    const fakeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('<html><body>Quota exceeded</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    );

    expect(await fetchPublicFile({ fileId }, { fetch: fakeFetch })).toEqual({
      ok: false,
      error: 'unavailable',
    });
  });

  it('maps 404, 403, 429, and 500 to the corresponding errors', async () => {
    const fetch404 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await fetchPublicFile({ fileId }, { fetch: fetch404 })).toEqual({
      ok: false,
      error: 'notFound',
      status: 404,
    });

    const fetch403 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await fetchPublicFile({ fileId }, { fetch: fetch403 })).toEqual({
      ok: false,
      error: 'forbidden',
      status: 403,
    });

    const fetch429 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await fetchPublicFile({ fileId }, { fetch: fetch429 })).toEqual({
      ok: false,
      error: 'rateLimited',
      status: 429,
    });

    const fetch500 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await fetchPublicFile({ fileId }, { fetch: fetch500 })).toEqual({
      ok: false,
      error: 'network',
      status: 500,
    });
  });

  it('maps oversized content-length and oversized body to tooLarge', async () => {
    const fetchHeaderTooLarge = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('small', {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': '2048',
        },
      }),
    );

    expect(
      await fetchPublicFile(
        { fileId },
        { fetch: fetchHeaderTooLarge, maxBytes: 1024 },
      ),
    ).toEqual({ ok: false, error: 'tooLarge' });

    const fetchBodyTooLarge = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('x'.repeat(200), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );

    expect(
      await fetchPublicFile(
        { fileId },
        { fetch: fetchBodyTooLarge, maxBytes: 100 },
      ),
    ).toEqual({ ok: false, error: 'tooLarge' });
  });

  it('maps fetch TypeError rejection to network with message', async () => {
    const fakeFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    expect(await fetchPublicFile({ fileId }, { fetch: fakeFetch })).toEqual({
      ok: false,
      error: 'network',
      message: 'Failed to fetch',
    });
  });

  it('rejects when aborted via signal', async () => {
    const controller = new AbortController();
    const abortErr = new DOMException('Aborted', 'AbortError');
    const fakeFetch = vi.fn<typeof fetch>().mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(abortErr);
    });

    await expect(
      fetchPublicFile({ fileId }, { fetch: fakeFetch, signal: controller.signal }),
    ).rejects.toThrow();
  });
});
