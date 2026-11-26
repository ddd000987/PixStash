// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { canPositionLink } from '../src/content/markers';

afterEach(() => {
  document.body.innerHTML = '';
});

function setup(html: string) {
  document.body.innerHTML = html;
  const link = document.getElementById('link') as HTMLElement;
  return link;
}

function makeAbsolute(el: HTMLElement, offsetParent: Element | null) {
  el.style.position = 'absolute';
  Object.defineProperty(el, 'offsetParent', {
    configurable: true,
    get: () => offsetParent,
  });
}

describe('canPositionLink', () => {
  it('allows a static link with no absolute descendants', () => {
    const link = setup(`<a id="link" href="/artworks/1"><img src="x.jpg" /></a>`);
    expect(canPositionLink(link, window)).toBe(true);
  });

  it('refuses when the image is laid out against an ancestor above the link', () => {
    const link = setup(`
      <div id="frame" style="position: relative">
        <a id="link" href="/artworks/1"><div><img id="img" src="x.jpg" /></div></a>
      </div>`);
    makeAbsolute(
      document.getElementById('img') as HTMLElement,
      document.getElementById('frame'),
    );
    expect(canPositionLink(link, window)).toBe(false);
  });

  it('allows absolute descendants that are contained inside the link', () => {
    const link = setup(`
      <a id="link" href="/artworks/1">
        <div id="box" style="position: relative"><img id="img" src="x.jpg" /></div>
      </a>`);
    makeAbsolute(
      document.getElementById('img') as HTMLElement,
      document.getElementById('box'),
    );
    expect(canPositionLink(link, window)).toBe(true);
  });

  it('leaves links that are already positioned alone', () => {
    const link = setup(
      `<a id="link" href="/artworks/1" style="position: relative"><img src="x.jpg" /></a>`,
    );
    expect(canPositionLink(link, window)).toBe(false);
  });
});
