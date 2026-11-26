// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { resolveTarget } from '../src/content/target';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('resolveTarget', () => {
  it('resolves visible PBD preview as an image target regardless of hovered element', () => {
    document.body.innerHTML = `
      <a href="/artworks/1"><img id="other" /></a>
      <div id="previewWorkWrap" style="display: block;">
        <img id="pbd" src="https://i.pximg.net/img-master/img/2024/01/01/00/00/00/777_p3_master1200.jpg" />
      </div>
    `;
    const other = document.getElementById('other');
    expect(resolveTarget(other, '/artworks/999')).toEqual({
      kind: 'image',
      illustId: '777',
      page: 3,
      pageless: false,
    });
  });

  it('skips ancestor walk and falls back to page when hovered is inside an unreadable PBD wrap', () => {
    document.body.innerHTML = `
      <div class="card">
        <a href="/artworks/111">Work</a>
        <div id="previewWorkWrap" style="display: none;">
          <span id="inside-wrap">tip</span>
        </div>
      </div>
    `;
    const inside = document.getElementById('inside-wrap');
    expect(resolveTarget(inside, '/artworks/999')).toEqual({
      kind: 'work',
      illustId: '999',
    });
    expect(resolveTarget(inside, '/discovery')).toBeNull();
  });

  it('resolves hovered user link only when forUser is true', () => {
    document.body.innerHTML = `
      <div class="card">
        <a href="/artworks/111">Work</a>
        <a href="/users/555/artworks"><span id="author">Artist</span></a>
      </div>
    `;
    const author = document.getElementById('author');
    expect(resolveTarget(author, '/', { forUser: true })).toEqual({
      kind: 'user',
      userId: '555',
    });
    expect(resolveTarget(author, '/', { forUser: false })).toEqual({
      kind: 'work',
      illustId: '111',
    });
  });

  it('resolves hovered image on an artwork page when illustId matches the page', () => {
    document.body.innerHTML = `
      <a id="wrap" href="https://i.pximg.net/img-original/img/2026/01/01/00/00/00/333_p2.png">
        <img id="page-img" src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/333_p2_master1200.jpg" />
        <span id="overlay">zoom</span>
      </a>
      <img id="other-work-img" src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/444_p1_master1200.jpg" />
    `;
    const img = document.getElementById('page-img');
    const overlay = document.getElementById('overlay');
    const otherImg = document.getElementById('other-work-img');

    expect(resolveTarget(img, '/artworks/333')).toEqual({
      kind: 'image',
      illustId: '333',
      page: 2,
      pageless: false,
    });
    expect(resolveTarget(overlay, '/artworks/333')).toEqual({
      kind: 'image',
      illustId: '333',
      page: 2,
      pageless: false,
    });
    // Different illustId falls through to the artwork page itself.
    expect(resolveTarget(otherImg, '/artworks/333')).toEqual({
      kind: 'work',
      illustId: '333',
    });
  });

  it('resolves from the closest artwork link', () => {
    document.body.innerHTML = `
      <a href="/artworks/111"><img id="thumb" /></a>
    `;
    const img = document.getElementById('thumb');
    expect(resolveTarget(img, '/')).toEqual({ kind: 'work', illustId: '111' });
  });

  it('walks up to 4 ancestors when the hovered element is adjacent to a single artwork link', () => {
    document.body.innerHTML = `
      <div class="card">
        <a href="/en/artworks/222">Title</a>
        <div class="meta"><span id="badge">New</span></div>
      </div>
    `;
    const badge = document.getElementById('badge');
    expect(resolveTarget(badge, '/')).toEqual({
      kind: 'work',
      illustId: '222',
    });
  });

  it('stops on a list container with multiple artwork ids and falls through to the page', () => {
    document.body.innerHTML = `
      <ul class="list">
        <li><a href="/artworks/101">One</a></li>
        <li><a href="/artworks/102">Two</a></li>
        <li id="empty-slot"><span>No link here</span></li>
      </ul>
    `;
    const slot = document.getElementById('empty-slot');
    expect(resolveTarget(slot, '/artworks/999')).toEqual({
      kind: 'work',
      illustId: '999',
    });
    expect(resolveTarget(slot, '/discovery')).toBeNull();
  });

  it('falls back to the current artwork or user page when nothing is hovered', () => {
    expect(resolveTarget(null, '/artworks/333')).toEqual({
      kind: 'work',
      illustId: '333',
    });
    expect(resolveTarget(null, { pathname: '/en/artworks/444' })).toEqual({
      kind: 'work',
      illustId: '444',
    });
    expect(resolveTarget(null, '/users/555')).toBeNull();
    expect(resolveTarget(null, '/users/555/artworks', { forUser: true })).toEqual(
      {
        kind: 'user',
        userId: '555',
      },
    );
  });

  it('returns null when neither hovered element nor page identifies an artwork', () => {
    document.body.innerHTML = `<div id="plain">Hello</div>`;
    const plain = document.getElementById('plain');
    expect(resolveTarget(plain, '/users/555')).toBeNull();
    expect(resolveTarget(null, '/')).toBeNull();
  });

  it('ignores a hovered element that was removed from the document', () => {
    document.body.innerHTML = `<a href="/artworks/888"><img id="gone" /></a>`;
    const img = document.getElementById('gone')!;
    img.parentElement!.remove();
    expect(resolveTarget(img, '/artworks/999')).toEqual({
      kind: 'work',
      illustId: '999',
    });
  });
});
