// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { findPixivHeart, thumbHasHeart } from '../src/content/pixivHeart';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('findPixivHeart', () => {
  it('detects older thumbnail markup (wrapper div around one button, artwork link in parent)', () => {
    document.body.innerHTML = `
      <div class="thumb">
        <a data-ga4-label="thumbnail_link" href="/artworks/123456"><img src="x.jpg" /></a>
        <div data-ga4-label="bookmark_button" data-gtm-recommend-illust-id="123456">
          <button id="btn" type="button" class="sc-abc"><svg><path id="p" /></svg></button>
        </div>
      </div>`;

    const hit = findPixivHeart(document.getElementById('p'));
    expect(hit).not.toBeNull();
    expect(hit?.illustId).toBe('123456');
    expect(hit?.button).toBe(document.getElementById('btn'));
  });

  it('detects newer thumbnail markup (button with data-ga4-entity-id="illust/{id}")', () => {
    document.body.innerHTML = `
      <div class="ranking-item">
        <a href="/artworks/987654"><img src="x.jpg" /></a>
        <button id="btn" class="charcoal-clickable" data-ga4-label="bookmark_button" data-ga4-entity-id="illust/987654">
          <svg id="svg"></svg>
        </button>
      </div>`;

    const hit = findPixivHeart(document.getElementById('svg'));
    expect(hit).not.toBeNull();
    expect(hit?.illustId).toBe('987654');
    expect(hit?.button).toBe(document.getElementById('btn'));
  });

  it('ignores collection and novel hearts even if an ancestor links to an artwork', () => {
    document.body.innerHTML = `
      <div>
        <a href="/artworks/111"><img src="x.jpg" /></a>
        <button id="col" data-ga4-label="bookmark_button" data-ga4-entity-id="collection/222"></button>
        <button id="nov" data-ga4-label="bookmark_button" data-ga4-entity-id="novel/333"></button>
      </div>`;

    expect(findPixivHeart(document.getElementById('col'))).toBeNull();
    expect(findPixivHeart(document.getElementById('nov'))).toBeNull();
  });

  it('ignores hearts without an entity id and without an artwork link within 4 ancestors', () => {
    document.body.innerHTML = `
      <div id="art-page">
        <div class="actions">
          <div data-ga4-label="bookmark_button"><button id="btn"></button></div>
        </div>
      </div>`;

    expect(findPixivHeart(document.getElementById('btn'))).toBeNull();
  });

  it('finds artwork link up to 4 ancestors up, and ignores links 5 ancestors up', () => {
    document.body.innerHTML = `
      <div id="a4">
        <a href="/artworks/444"><img src="x.jpg" /></a>
        <div><div><div>
          <div data-ga4-label="bookmark_button"><button id="ok"></button></div>
        </div></div></div>
      </div>
      <div id="a5">
        <a href="/artworks/555"><img src="x.jpg" /></a>
        <div><div><div><div>
          <div data-ga4-label="bookmark_button"><button id="too-far"></button></div>
        </div></div></div></div>
      </div>`;

    expect(findPixivHeart(document.getElementById('ok'))?.illustId).toBe('444');
    expect(findPixivHeart(document.getElementById('too-far'))).toBeNull();
  });

  it('ignores hearts when the nearest artwork-linking ancestor links to multiple works', () => {
    document.body.innerHTML = `
      <div class="grid">
        <a href="/artworks/1"><img src="a.jpg" /></a>
        <a href="/artworks/2"><img src="b.jpg" /></a>
        <div data-ga4-label="bookmark_button"><button id="btn"></button></div>
      </div>`;

    expect(findPixivHeart(document.getElementById('btn'))).toBeNull();
  });

  it('ignores wrappers that do not contain exactly one button', () => {
    document.body.innerHTML = `
      <div>
        <a href="/artworks/1"><img src="a.jpg" /></a>
        <div id="zero" data-ga4-label="bookmark_button"><span></span></div>
        <div id="two" data-ga4-label="bookmark_button"><button id="b1"></button><button></button></div>
      </div>`;

    expect(findPixivHeart(document.getElementById('zero'))).toBeNull();
    expect(findPixivHeart(document.getElementById('b1'))).toBeNull();
  });
});

describe('thumbHasHeart', () => {
  it('returns true for older and newer markups matching the work', () => {
    document.body.innerHTML = `
      <div class="card">
        <a id="old" href="/artworks/100"><img src="a.jpg" /></a>
        <div data-ga4-label="bookmark_button"><button></button></div>
      </div>
      <div class="card">
        <div><a id="new" href="/artworks/200"><img src="b.jpg" /></a></div>
        <button data-ga4-label="bookmark_button" data-ga4-entity-id="illust/200"></button>
      </div>`;

    expect(thumbHasHeart(document.getElementById('old') as HTMLAnchorElement, '100')).toBe(true);
    expect(thumbHasHeart(document.getElementById('new') as HTMLAnchorElement, '200')).toBe(true);
  });

  it('returns false for thumbnails without a heart, even when sibling cards have hearts', () => {
    document.body.innerHTML = `
      <div class="grid">
        <div class="card">
          <a id="no-heart" href="/artworks/100"><img src="a.jpg" /></a>
        </div>
        <div class="card">
          <a href="/artworks/200"><img src="b.jpg" /></a>
          <button data-ga4-label="bookmark_button" data-ga4-entity-id="illust/200"></button>
        </div>
      </div>`;

    expect(thumbHasHeart(document.getElementById('no-heart') as HTMLAnchorElement, '100')).toBe(false);
  });

  it('returns false when only a collection heart is present', () => {
    document.body.innerHTML = `
      <div class="card">
        <a id="link" href="/artworks/100"><img src="a.jpg" /></a>
        <button data-ga4-label="bookmark_button" data-ga4-entity-id="collection/100"></button>
      </div>`;

    expect(thumbHasHeart(document.getElementById('link') as HTMLAnchorElement, '100')).toBe(false);
  });
});
