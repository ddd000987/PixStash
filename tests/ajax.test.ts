import { describe, expect, it, vi } from 'vitest';
import {
  HttpError,
  parseRetryAfter,
  pixivAjaxGet,
} from '../src/lib/pixiv/ajax';

function fakeResponse(
  body: unknown,
  init: {
    ok?: boolean;
    status?: number;
    rawText?: string;
    headers?: Record<string, string>;
  } = {},
): Response {
  const ok = init.ok ?? true;
  const status = init.status ?? (ok ? 200 : 500);
  const headers = new Headers(init.headers);
  return {
    ok,
    status,
    headers,
    json: async () => {
      if (init.rawText !== undefined) {
        return JSON.parse(init.rawText);
      }
      return body;
    },
  } as unknown as Response;
}

describe('pixivAjaxGet', () => {
  it('returns body on success and passes credentials include', async () => {
    const fetchFn = vi.fn(async () =>
      fakeResponse({ error: false, message: '', body: { illusts: { '1': null } } }),
    ) as unknown as typeof fetch;

    const body = await pixivAjaxGet(
      'https://www.pixiv.net/ajax/user/1/profile/all',
      fetchFn,
    );
    expect(body).toEqual({ illusts: { '1': null } });
    expect(fetchFn).toHaveBeenCalledWith(
      'https://www.pixiv.net/ajax/user/1/profile/all',
      { credentials: 'include' },
    );
  });

  it('throws message or HTTP status on error responses', async () => {
    const httpWithMessage = vi.fn(async () =>
      fakeResponse(
        { error: true, message: 'Login required', body: null },
        { ok: false, status: 401 },
      ),
    ) as unknown as typeof fetch;
    await expect(
      pixivAjaxGet('https://www.pixiv.net/ajax/test', httpWithMessage),
    ).rejects.toThrow('Login required');

    const httpBadJson = vi.fn(async () =>
      fakeResponse(null, { ok: false, status: 503, rawText: '<html>503</html>' }),
    ) as unknown as typeof fetch;
    await expect(
      pixivAjaxGet('https://www.pixiv.net/ajax/test', httpBadJson),
    ).rejects.toThrow('HTTP 503');

    const apiError = vi.fn(async () =>
      fakeResponse({ error: true, message: 'User not found', body: null }),
    ) as unknown as typeof fetch;
    await expect(
      pixivAjaxGet('https://www.pixiv.net/ajax/test', apiError),
    ).rejects.toThrow('User not found');

    const missingBody = vi.fn(async () =>
      fakeResponse({ error: false, message: '' }),
    ) as unknown as typeof fetch;
    await expect(
      pixivAjaxGet('https://www.pixiv.net/ajax/test', missingBody),
    ).rejects.toThrow('Pixiv API returned an error');
  });

  it('throws HttpError with status and parsed retryAfterMs on non-ok HTTP status', async () => {
    const rateLimited = vi.fn(async () =>
      fakeResponse(
        { error: true, message: 'Too many requests', body: null },
        { ok: false, status: 429, headers: { 'Retry-After': '45' } },
      ),
    ) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await pixivAjaxGet('https://www.pixiv.net/ajax/test', rateLimited);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(HttpError);
    const httpErr = caught as HttpError;
    expect(httpErr.message).toBe('Too many requests');
    expect(httpErr.status).toBe(429);
    expect(httpErr.retryAfterMs).toBe(45_000);
  });
});

describe('parseRetryAfter', () => {
  it('parses integer seconds', () => {
    expect(parseRetryAfter('0', 10_000)).toBe(0);
    expect(parseRetryAfter('120', 10_000)).toBe(120_000);
    expect(parseRetryAfter('  30  ', 10_000)).toBe(30_000);
  });

  it('parses HTTP-date relative to now and clamps past dates to 0', () => {
    const now = Date.parse('Mon, 30 Nov 2026 00:00:00 GMT');
    expect(parseRetryAfter('Mon, 30 Nov 2026 00:01:30 GMT', now)).toBe(90_000);
    expect(parseRetryAfter('Mon, 30 Nov 2026 00:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('Sun, 29 Nov 2026 23:59:00 GMT', now)).toBe(0);
  });

  it('returns null for missing or invalid values', () => {
    expect(parseRetryAfter(null, 10_000)).toBeNull();
    expect(parseRetryAfter(undefined, 10_000)).toBeNull();
    expect(parseRetryAfter('', 10_000)).toBeNull();
    expect(parseRetryAfter('   ', 10_000)).toBeNull();
    expect(parseRetryAfter('-10', 10_000)).toBeNull();
    expect(parseRetryAfter('1.5', 10_000)).toBeNull();
    expect(parseRetryAfter('not-a-date', 10_000)).toBeNull();
  });
});
