import { describe, expect, it, vi } from 'vitest';
import { handleFetchJsonInTab } from '../src/content/fetchJson';

function fakeResponse(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
): Response {
  const ok = init.ok ?? true;
  const status = init.status ?? (ok ? 200 : 500);
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('handleFetchJsonInTab', () => {
  it('rejects URLs that do not start with https://www.pixiv.net/ajax/', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;

    expect(
      await handleFetchJsonInTab(
        { type: 'fetchJsonInTab', url: 'https://example.com/ajax/foo' },
        fetchFn,
      ),
    ).toEqual({ ok: false, error: 'badUrl' });

    expect(
      await handleFetchJsonInTab(
        { type: 'fetchJsonInTab', url: 'https://www.pixiv.net/artworks/1' },
        fetchFn,
      ),
    ).toEqual({ ok: false, error: 'badUrl' });

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns parsed body on success', async () => {
    const fetchFn = vi.fn(async () =>
      fakeResponse({ error: false, message: '', body: { illusts: { '1': null } } }),
    ) as unknown as typeof fetch;

    const res = await handleFetchJsonInTab(
      {
        type: 'fetchJsonInTab',
        url: 'https://www.pixiv.net/ajax/user/10/profile/all',
      },
      fetchFn,
    );

    expect(res).toEqual({ ok: true, body: { illusts: { '1': null } } });
    expect(fetchFn).toHaveBeenCalledWith(
      'https://www.pixiv.net/ajax/user/10/profile/all',
      { credentials: 'include' },
    );
  });

  it('returns fetchFailed on Pixiv error body or HTTP error', async () => {
    const fetchFn = vi.fn(async () =>
      fakeResponse({ error: true, message: 'Not logged in', body: null }),
    ) as unknown as typeof fetch;

    const res = await handleFetchJsonInTab(
      {
        type: 'fetchJsonInTab',
        url: 'https://www.pixiv.net/ajax/user/10/profile/all',
      },
      fetchFn,
    );

    expect(res).toEqual({
      ok: false,
      error: 'fetchFailed',
      message: 'Not logged in',
    });
  });
});
