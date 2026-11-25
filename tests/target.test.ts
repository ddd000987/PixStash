// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { resolveTarget } from '../src/content/target';

describe('resolveTarget', () => {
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

  it('falls back to the current artwork page when nothing is hovered', () => {
    expect(resolveTarget(null, '/artworks/333')).toEqual({
      kind: 'work',
      illustId: '333',
    });
    expect(resolveTarget(null, { pathname: '/en/artworks/444' })).toEqual({
      kind: 'work',
      illustId: '444',
    });
  });

  it('returns null when neither hovered element nor page identifies an artwork', () => {
    document.body.innerHTML = `<div id="plain">Hello</div>`;
    const plain = document.getElementById('plain');
    expect(resolveTarget(plain, '/users/555')).toBeNull();
    expect(resolveTarget(null, '/')).toBeNull();
  });

  it('reads the work id from the PBD preview overlay instead of the page', () => {
    document.body.innerHTML = `
      <a href="/artworks/1"></a><a href="/artworks/2"></a>
      <div id="previewWorkWrap">
        <img id="pbd" src="https://i.pximg.net/img-master/img/2024/01/01/00/00/00/777_p3_master1200.jpg" />
      </div>
    `;
    const img = document.getElementById('pbd');
    expect(resolveTarget(img, '/artworks/999')).toEqual({
      kind: 'work',
      illustId: '777',
    });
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
