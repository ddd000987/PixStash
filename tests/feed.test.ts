import { describe, expect, it, vi } from 'vitest';
import {
  compareWorkIds,
  parseUserWorkIds,
  parseUserWorks,
  pixivAjaxGet,
  userWorkIdsUrl,
  userWorksUrl,
} from '../src/lib/pixiv/feed';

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

describe('compareWorkIds', () => {
  it('compares numeric strings of different lengths and equal values', () => {
    expect(compareWorkIds('9', '10')).toBeLessThan(0);
    expect(compareWorkIds('100', '99')).toBeGreaterThan(0);
    expect(compareWorkIds('12345', '12345')).toBe(0);
    expect(compareWorkIds('12344', '12345')).toBeLessThan(0);
    expect(compareWorkIds('12346', '12345')).toBeGreaterThan(0);
  });
});

describe('URL builders', () => {
  it('builds userWorkIdsUrl and userWorksUrl in Pixiv format', () => {
    expect(userWorkIdsUrl('12345')).toBe(
      'https://www.pixiv.net/ajax/user/12345/profile/all',
    );
    expect(userWorksUrl('12345', ['1', '2'])).toBe(
      'https://www.pixiv.net/ajax/user/12345/profile/illusts?ids%5B%5D=1&ids%5B%5D=2&work_category=illustManga&is_first_page=0',
    );
  });
});

describe('parseUserWorkIds', () => {
  it('unions illusts and manga, dedupes, filters non-numeric keys, and sorts newest first', () => {
    const ids = parseUserWorkIds({
      illusts: { '9': null, '100': null, bad: null, '50': null },
      manga: { '50': null, '1000': null, '12a': null },
    });
    expect(ids).toEqual(['1000', '100', '50', '9']);
  });

  it('handles empty arrays and missing fields', () => {
    expect(parseUserWorkIds({ illusts: [], manga: [] })).toEqual([]);
    expect(parseUserWorkIds({ illusts: { '42': null } })).toEqual(['42']);
    expect(parseUserWorkIds({ manga: { '7': null }, illusts: [] })).toEqual([
      '7',
    ]);
  });

  it('throws on non-object body', () => {
    expect(() => parseUserWorkIds(null)).toThrow('Unexpected response');
    expect(() => parseUserWorkIds([])).toThrow('Unexpected response');
    expect(() => parseUserWorkIds('oops')).toThrow('Unexpected response');
  });
});

describe('parseUserWorks', () => {
  it('maps valid entries, skips non-numeric ids, and sorts newest first', () => {
    const works = parseUserWorks(
      {
        works: {
          '9': {
            id: '9',
            title: 'Older',
            illustType: 2,
            xRestrict: 1,
            url: 'https://i.pximg.net/c/250x250/9_p0.jpg',
            tags: ['tagA', 123, '', 'tagB'],
            userId: 77,
            userName: 'Alice',
            width: 800,
            height: 600,
            pageCount: 1,
            createDate: '2026-01-01T00:00:00+09:00',
            aiType: 2,
          },
          '100': {
            id: '100',
            title: 'Newer',
            illustType: 99,
            xRestrict: 2,
            url: null,
            tags: null,
            userId: '77',
            userName: 'Alice',
            width: 1200,
            height: 1600,
            pageCount: 3,
            createDate: '2026-02-01T00:00:00+09:00',
            aiType: 1,
          },
          bad: {
            id: 'not-a-number',
            title: 'Skip me',
          },
          numId: {
            id: 555,
            title: 'Skip non-string id',
          },
        },
      },
      9999,
    );

    expect(works).toEqual([
      {
        illustId: '100',
        snapshot: {
          title: 'Newer',
          userId: '77',
          userName: 'Alice',
          tags: [],
          xRestrict: 2,
          aiType: 1,
          illustType: 0,
          pageCount: 3,
          width: 1200,
          height: 1600,
          createDate: '2026-02-01T00:00:00+09:00',
          thumbUrl: '',
          fetchedAt: 9999,
        },
      },
      {
        illustId: '9',
        snapshot: {
          title: 'Older',
          userId: '77',
          userName: 'Alice',
          tags: ['tagA', 'tagB'],
          xRestrict: 1,
          aiType: 2,
          illustType: 2,
          pageCount: 1,
          width: 800,
          height: 600,
          createDate: '2026-01-01T00:00:00+09:00',
          thumbUrl: 'https://i.pximg.net/c/250x250/9_p0.jpg',
          fetchedAt: 9999,
        },
      },
    ]);
  });

  it('returns empty array when works is missing or an empty array', () => {
    expect(parseUserWorks({})).toEqual([]);
    expect(parseUserWorks({ works: [] })).toEqual([]);
    expect(parseUserWorks(null)).toEqual([]);
  });
});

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
