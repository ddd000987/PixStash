// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  detectOwnPixivUserId,
  fillMaskedCard,
  findMaskedBookmarkCards,
  pairMaskedCards,
  parseBookmarkPageUrl,
} from '../src/content/bookmarkArchive';
import { parseBookmarkWorkSnapshot } from '../src/lib/bookmarkArchive';
import type { ArchivedBookmarkWithThumb } from '../src/lib/messages';

function makeArchivedEntry(
  illustId: string,
  thumbDataUrl?: string,
): ArchivedBookmarkWithThumb {
  return {
    record: {
      illustId,
      bookmarkId: `bm-${illustId}`,
      private: false,
      snapshot: parseBookmarkWorkSnapshot(
        {
          id: illustId,
          title: `Deleted Work ${illustId}`,
          userId: '555',
          userName: 'Nice Artist',
          tags: ['orig'],
          xRestrict: 0,
          aiType: 1,
          illustType: 0,
          pageCount: 1,
          width: 800,
          height: 600,
          createDate: '2026-11-20T00:00:00Z',
          url: `https://i.pximg.net/${illustId}.jpg`,
        },
        1000,
      ),
      firstSeenAt: 1000,
      lastSeenAt: 2000,
      deletedAt: 2000,
    },
    ...(thumbDataUrl ? { thumbDataUrl } : {}),
  };
}

describe('detectOwnPixivUserId', () => {
  it('reads user_id from document.head', () => {
    const doc = document.implementation.createHTMLDocument();
    const script = doc.createElement('script');
    script.textContent = "window.dataLayer = [{ user_id:'123456' }];";
    doc.head.appendChild(script);
    expect(detectOwnPixivUserId(doc)).toBe('123456');
  });

  it('falls back to /users/{id}/bookmarks link in header', () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML =
      '<header><a href="/users/98765/bookmarks/artworks">Bookmarks</a></header>';
    expect(detectOwnPixivUserId(doc)).toBe('98765');
  });

  it('ignores /users/{id}/bookmarks links outside header', () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML =
      '<main><a href="/users/55555/bookmarks/artworks">Other User Bookmarks</a></main>';
    expect(detectOwnPixivUserId(doc)).toBeNull();
  });

  it('returns null when neither is present', () => {
    const doc = document.implementation.createHTMLDocument();
    expect(detectOwnPixivUserId(doc)).toBeNull();
  });
});

describe('parseBookmarkPageUrl', () => {
  it('parses own bookmark page with defaults, page, tag, rest=hide, and /en prefix', () => {
    expect(
      parseBookmarkPageUrl(
        { pathname: '/users/123/bookmarks/artworks', search: '' },
        '123',
      ),
    ).toEqual({
      userId: '123',
      tag: '',
      page: 1,
      offset: 0,
      limit: 48,
      rest: 'show',
    });

    expect(
      parseBookmarkPageUrl(
        {
          pathname: '/en/users/123/bookmarks/artworks/%E9%A2%A8%E6%99%AF',
          search: '?p=3&rest=hide',
        },
        '123',
      ),
    ).toEqual({
      userId: '123',
      tag: '風景',
      page: 3,
      offset: 96,
      limit: 48,
      rest: 'hide',
    });
  });

  it('returns null for another user or non-bookmark paths', () => {
    expect(
      parseBookmarkPageUrl(
        { pathname: '/users/999/bookmarks/artworks', search: '' },
        '123',
      ),
    ).toBeNull();
    expect(
      parseBookmarkPageUrl({ pathname: '/artworks/555', search: '' }, '123'),
    ).toBeNull();
  });
});

describe('findMaskedBookmarkCards and pairMaskedCards', () => {
  it('finds masked grid li cards in order and pairs when counts match', () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = `
      <header><ul><li>Nav item</li></ul></header>
      <main>
        <section>
          <ul id="grid">
            <li id="c1"><a href="/artworks/10">Live 10</a></li>
            <li id="c2"><div class="masked">-----</div><button>Heart</button></li>
            <li id="c3"><a href="/artworks/12">Live 12</a></li>
            <li id="c4"><div class="masked">-----</div><input type="checkbox" /></li>
          </ul>
        </section>
      </main>
    `;

    const cards = findMaskedBookmarkCards(doc);
    expect(cards.map((c) => c.id)).toEqual(['c2', 'c4']);

    const paired = pairMaskedCards(cards, [{ id: '11' }, { id: '13' }]);
    expect(paired).not.toBeNull();
    expect(paired?.map((p) => [p.card.id, p.work.id])).toEqual([
      ['c2', '11'],
      ['c4', '13'],
    ]);
  });

  it('returns null when masked DOM card count and masked API work count differ', () => {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = `
      <section>
        <ul>
          <li><a href="/artworks/1">Live</a></li>
          <li id="m1"><span>Deleted</span></li>
        </ul>
      </section>
    `;
    const cards = findMaskedBookmarkCards(doc);
    expect(cards).toHaveLength(1);
    expect(pairMaskedCards(cards, [{ id: '2' }, { id: '3' }])).toBeNull();
    expect(pairMaskedCards(cards, [])).toBeNull();
  });
});

describe('fillMaskedCard', () => {
  it('fills thumbnail, title, author link, label, preserves Pixiv controls, and is idempotent', () => {
    const doc = document.implementation.createHTMLDocument();
    const li = doc.createElement('li');
    li.innerHTML = '<input type="checkbox" class="pixiv-edit" /><button class="pixiv-heart">♥</button>';

    const entry = makeArchivedEntry('42', 'data:image/webp;base64,AAAA');
    expect(fillMaskedCard(li, entry, doc)).toBe(true);
    // Calling a second time does nothing.
    expect(fillMaskedCard(li, entry, doc)).toBe(false);

    // Existing controls are preserved.
    expect(li.querySelector('input.pixiv-edit')).not.toBeNull();
    expect(li.querySelector('button.pixiv-heart')).not.toBeNull();

    // Filled content is present exactly once.
    const overlays = li.querySelectorAll('[data-pixstash-archived-card]');
    expect(overlays).toHaveLength(1);
    const img = li.querySelector<HTMLImageElement>('img.pixstash-archived-thumb');
    expect(img?.src).toBe('data:image/webp;base64,AAAA');
    expect(li.querySelector('.pixstash-archived-title')?.textContent).toBe(
      'Deleted Work 42',
    );
    const authorLink = li.querySelector<HTMLAnchorElement>(
      '.pixstash-archived-author a',
    );
    expect(authorLink?.getAttribute('href')).toBe('/users/555');
    expect(authorLink?.textContent).toBe('Nice Artist');
    expect(li.querySelector('.pixstash-archived-label')?.textContent).toBe(
      'Deleted · kept by PixStash',
    );
  });
});
