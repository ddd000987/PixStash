import { describe, expect, it, vi } from 'vitest';
import { pixivAjaxGet } from '../src/lib/pixiv/ajax';

function fakeResponse(
  body: unknown,
  init: { ok?: boolean; status?: number; rawText?: string } = {},
): Response {
  const ok = init.ok ?? true;
  const status = init.status ?? (ok ? 200 : 500);
  return {
    ok,
    status,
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
});
