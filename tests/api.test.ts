import { describe, expect, it } from 'vitest';
import {
  fetchUserSnapshot,
  fetchWorkPages,
  fetchWorkSnapshot,
  isPixivNotFoundError,
  mapUserBody,
  mapWorkBody,
  partialUserSnapshot,
  partialWorkSnapshot,
  PixivNotFoundError,
  type PixivIllustBody,
} from '../src/lib/pixiv/api';

const sampleBody: PixivIllustBody = {
  illustId: '12345678',
  illustTitle: 'Sunset Over Harbor',
  userId: '999',
  userName: 'ArtistA',
  tags: {
    tags: [{ tag: 'landscape' }, { tag: 'sunset' }],
  },
  xRestrict: 0,
  aiType: 1,
  illustType: 0,
  pageCount: 3,
  width: 1920,
  height: 1080,
  createDate: '2026-11-20T10:00:00+00:00',
  urls: {
    mini: 'https://i.pximg.net/c/48x48/12345678_p0_square1200.jpg',
    thumb: 'https://i.pximg.net/c/250x250/12345678_p0_square1200.jpg',
    small: 'https://i.pximg.net/c/540x540/12345678_p0_master1200.jpg',
    regular: 'https://i.pximg.net/img-master/12345678_p0_master1200.jpg',
    original: 'https://i.pximg.net/img-original/12345678_p0.png',
  },
};

describe('mapWorkBody', () => {
  it('maps a realistic Pixiv ajax body', () => {
    const snap = mapWorkBody(sampleBody, 1700000000000);
    expect(snap).toEqual({
      title: 'Sunset Over Harbor',
      userId: '999',
      userName: 'ArtistA',
      tags: ['landscape', 'sunset'],
      xRestrict: 0,
      aiType: 1,
      illustType: 0,
      pageCount: 3,
      width: 1920,
      height: 1080,
      createDate: '2026-11-20T10:00:00+00:00',
      thumbUrl: 'https://i.pximg.net/c/540x540/12345678_p0_master1200.jpg',
      fetchedAt: 1700000000000,
    });
  });

  it('handles null urls gracefully', () => {
    const bodyWithNullUrls: PixivIllustBody = {
      ...sampleBody,
      xRestrict: 1,
      urls: {
        mini: null,
        thumb: null,
        small: null,
        regular: null,
        original: null,
      },
    };
    const snap = mapWorkBody(bodyWithNullUrls, 100);
    expect(snap.thumbUrl).toBe('');
    expect(snap.xRestrict).toBe(1);

    const bodyFallbackThumb: PixivIllustBody = {
      ...sampleBody,
      urls: {
        small: null,
        thumb: 'https://i.pximg.net/c/250x250/12345678_p0_square1200.jpg',
        mini: 'https://i.pximg.net/c/48x48/12345678_p0_square1200.jpg',
      },
    };
    expect(mapWorkBody(bodyFallbackThumb, 100).thumbUrl).toBe(
      'https://i.pximg.net/c/250x250/12345678_p0_square1200.jpg',
    );
  });
});

describe('partialWorkSnapshot', () => {
  it('returns an empty zeroed snapshot', () => {
    expect(partialWorkSnapshot('123', 42)).toEqual({
      title: '',
      userId: '',
      userName: '',
      tags: [],
      xRestrict: 0,
      aiType: 0,
      illustType: 0,
      pageCount: 0,
      width: 0,
      height: 0,
      createDate: '',
      thumbUrl: '',
      fetchedAt: 42,
    });
  });
});

describe('fetchWorkSnapshot', () => {
  it('fetches with credentials and maps the body', async () => {
    let calledUrl = '';
    let calledInit: RequestInit | undefined;
    const fakeFetch: typeof fetch = async (input, init) => {
      calledUrl = String(input);
      calledInit = init;
      return new Response(
        JSON.stringify({ error: false, message: '', body: sampleBody }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const snap = await fetchWorkSnapshot('12345678', fakeFetch);
    expect(calledUrl).toBe('https://www.pixiv.net/ajax/illust/12345678');
    expect(calledInit?.credentials).toBe('include');
    expect(snap.title).toBe('Sunset Over Harbor');
  });

  it('throws the Pixiv error message when error is true', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: true,
          message: 'Work has been deleted or the ID does not exist.',
          body: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    await expect(fetchWorkSnapshot('12345678', fakeFetch)).rejects.toThrow(
      'Work has been deleted or the ID does not exist.',
    );
  });

  it('throws on non-ok HTTP status', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ error: true, message: 'Forbidden', body: [] }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );

    await expect(fetchWorkSnapshot('12345678', fakeFetch)).rejects.toThrow(
      'Forbidden',
    );
  });

  it('throws PixivNotFoundError only on HTTP 404 with error: true', async () => {
    const notFoundFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: true, message: '', body: [] }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });

    await expect(
      fetchWorkSnapshot('12345678', notFoundFetch),
    ).rejects.toBeInstanceOf(PixivNotFoundError);
    await expect(
      fetchWorkPages('12345678', notFoundFetch),
    ).rejects.toBeInstanceOf(PixivNotFoundError);

    const nonNotFoundCases: Array<typeof fetch> = [
      async () =>
        new Response(JSON.stringify({ error: true, message: 'Forbidden', body: [] }), {
          status: 403,
        }),
      async () =>
        new Response(JSON.stringify({ error: true, message: 'Rate limited', body: [] }), {
          status: 429,
        }),
      async () =>
        new Response(JSON.stringify({ error: true, message: 'Server error', body: [] }), {
          status: 500,
        }),
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () =>
        new Response(JSON.stringify({ error: true, message: 'Err', body: [] }), {
          status: 200,
        }),
      async () => new Response('Not Found', { status: 404 }),
      async () =>
        new Response(JSON.stringify({ error: false, message: '', body: [] }), {
          status: 404,
        }),
    ];

    for (const fakeFetch of nonNotFoundCases) {
      let caught: unknown;
      try {
        await fetchWorkSnapshot('12345678', fakeFetch);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(isPixivNotFoundError(caught)).toBe(false);
    }
  });
});

describe('mapUserBody', () => {
  it('includes the profile background url when present', () => {
    expect(
      mapUserBody(
        {
          name: 'ArtistC',
          image: 'a.jpg',
          background: { url: 'https://i.pximg.net/background/bg.png' },
        },
        1,
      ).backgroundUrl,
    ).toBe('https://i.pximg.net/background/bg.png');
    expect(
      'backgroundUrl' in mapUserBody({ name: 'D', background: null }, 1),
    ).toBe(false);
  });

  it('prefers imageBig and includes non-empty comment', () => {
    expect(
      mapUserBody(
        {
          name: 'ArtistA',
          image: 'https://i.pximg.net/user-profile/small.jpg',
          imageBig: 'https://i.pximg.net/user-profile/big.jpg',
          comment: 'Hello world',
        },
        1700000000000,
      ),
    ).toEqual({
      name: 'ArtistA',
      avatarUrl: 'https://i.pximg.net/user-profile/big.jpg',
      comment: 'Hello world',
      fetchedAt: 1700000000000,
    });
  });

  it('falls back to image and omits empty comment', () => {
    const snap = mapUserBody(
      {
        name: 'ArtistB',
        image: 'https://i.pximg.net/user-profile/small.jpg',
        imageBig: '',
        comment: '',
      },
      123,
    );
    expect(snap).toEqual({
      name: 'ArtistB',
      avatarUrl: 'https://i.pximg.net/user-profile/small.jpg',
      fetchedAt: 123,
    });
    expect('comment' in snap).toBe(false);
  });
});

describe('partialUserSnapshot', () => {
  it('returns an empty user snapshot', () => {
    expect(partialUserSnapshot(55)).toEqual({
      name: '',
      avatarUrl: '',
      fetchedAt: 55,
    });
  });
});

describe('fetchUserSnapshot', () => {
  it('fetches user ajax endpoint with credentials', async () => {
    let calledUrl = '';
    const fakeFetch: typeof fetch = async (input) => {
      calledUrl = String(input);
      return new Response(
        JSON.stringify({
          error: false,
          message: '',
          body: { name: 'U1', image: 'a.jpg', imageBig: 'b.jpg', comment: '' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const snap = await fetchUserSnapshot('42', fakeFetch);
    expect(calledUrl).toBe('https://www.pixiv.net/ajax/user/42?full=1');
    expect(snap.name).toBe('U1');
    expect(snap.avatarUrl).toBe('b.jpg');
  });
});

describe('fetchWorkPages', () => {
  it('maps page dimensions and small URLs', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: false,
          message: '',
          body: [
            {
              urls: {
                thumb_mini: 'm0.jpg',
                small: 's0.jpg',
                regular: 'r0.jpg',
                original: 'o0.jpg',
              },
              width: 800,
              height: 600,
            },
            {
              urls: {
                thumb_mini: 'm1.jpg',
                small: 's1.jpg',
                regular: 'r1.jpg',
                original: 'o1.jpg',
              },
              width: 1000,
              height: 1200,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const pages = await fetchWorkPages('123', fakeFetch);
    expect(pages).toEqual([
      { width: 800, height: 600, small: 's0.jpg', regular: 'r0.jpg' },
      { width: 1000, height: 1200, small: 's1.jpg', regular: 'r1.jpg' },
    ]);
  });
});
