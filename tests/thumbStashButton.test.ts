// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { findThumb, placeThumbButton } from '../src/content/thumbStashButton';

afterEach(() => {
  document.body.innerHTML = '';
});

function rect(left: number, top: number, width: number, height: number) {
  return new DOMRect(left, top, width, height);
}

describe('findThumb', () => {
  it('finds the artwork link around a hovered image', () => {
    document.body.innerHTML = `
      <a href="/artworks/123"><div><img id="img" src="x.jpg" /></div></a>`;
    const hit = findThumb(document.getElementById('img'));
    expect(hit?.illustId).toBe('123');
  });

  it('ignores artwork links without an image (titles)', () => {
    document.body.innerHTML = `<a href="/artworks/123"><span id="t">Title</span></a>`;
    expect(findThumb(document.getElementById('t'))).toBeNull();
  });

  it('ignores links that are not artworks', () => {
    document.body.innerHTML = `<a href="/users/9"><img id="img" src="x.jpg" /></a>`;
    expect(findThumb(document.getElementById('img'))).toBeNull();
  });
});

describe('placeThumbButton', () => {
  const thumb = rect(100, 200, 184, 184);

  it('uses the top-right corner without PBD buttons', () => {
    expect(placeThumbButton(thumb, [])).toEqual({ left: 252, top: 200 });
  });

  it('goes below the PBD buttons on this thumbnail', () => {
    const pbd = [rect(252, 200, 32, 32), rect(252, 240, 32, 32), rect(252, 280, 32, 32)];
    expect(placeThumbButton(thumb, pbd)).toEqual({ left: 252, top: 320 });
  });

  it('follows PBD buttons placed on the left', () => {
    const pbd = [rect(100, 200, 32, 32), rect(100, 240, 32, 32)];
    expect(placeThumbButton(thumb, pbd)).toEqual({ left: 100, top: 280 });
  });

  it('ignores PBD buttons left on another thumbnail', () => {
    const pbd = [rect(600, 900, 32, 32)];
    expect(placeThumbButton(thumb, pbd)).toEqual({ left: 252, top: 200 });
  });
});

describe('thumbBox', () => {
  it('skips a collapsed inline link and uses the image box', async () => {
    const { thumbBox } = await import('../src/content/thumbStashButton');
    document.body.innerHTML = `
      <a id="a" href="/artworks/1"><div id="d"><img id="i" src="x.jpg" /></div></a>`;
    const set = (id: string, r: DOMRect) => {
      document.getElementById(id)!.getBoundingClientRect = () => r;
    };
    set('a', rect(10, 20, 0, 0));
    set('d', rect(10, 20, 184, 184));
    set('i', rect(10, 20, 184, 184));
    const box = thumbBox(document.getElementById('a') as HTMLAnchorElement);
    expect([box?.left, box?.top, box?.width, box?.height]).toEqual([10, 20, 184, 184]);
  });
});

describe('PBD helpers', () => {
  it('finds the element PBD listens on, above or below the link', async () => {
    const { pbdHoverElement } = await import('../src/content/thumbStashButton');
    document.body.innerHTML = `
      <div id="outer" data-mouseover="1"><a id="a1" href="/artworks/1"><img /></a></div>
      <a id="a2" href="/artworks/2"><div id="inner" data-mouseover="1"><img /></div></a>
      <a id="a3" href="/artworks/3"><img /></a>`;
    const get = (id: string) => document.getElementById(id) as HTMLAnchorElement;
    expect(pbdHoverElement(get('a1'))?.id).toBe('outer');
    expect(pbdHoverElement(get('a2'))?.id).toBe('inner');
    expect(pbdHoverElement(get('a3'))).toBeNull();
  });

  it('recognises PBD thumbnail buttons under body only', async () => {
    const { isPbdThumbButton } = await import('../src/content/thumbStashButton');
    document.body.innerHTML = `
      <button class="btnOnThumb" id="b1"><svg id="s1"></svg></button>
      <div><button class="btnOnThumb" id="b2"></button></div>`;
    expect(isPbdThumbButton(document.getElementById('s1')!)).toBe(true);
    expect(isPbdThumbButton(document.getElementById('b2')!)).toBe(false);
  });
});

describe('createThumbStashButton with PBD', () => {
  const store = {
    get: () => null,
    request: () => {},
    invalidate: () => {},
    subscribe: () => () => {},
  };

  async function setupHovered(onRadialOpen?: (id: string) => void) {
    const { createThumbStashButton } = await import('../src/content/thumbStashButton');
    document.body.innerHTML = `
      <div id="pbd" data-mouseover="1"><a href="/artworks/5"><img id="img" src="x.jpg" /></a></div>
      <div id="other"></div>`;
    const pbd = document.getElementById('pbd')!;
    const img = document.getElementById('img')!;
    img.getBoundingClientRect = () => rect(0, 0, 184, 184);
    const events: string[] = [];
    for (const type of ['mouseenter', 'mouseleave', 'wheel']) {
      pbd.addEventListener(type, (ev) => {
        events.push(type);
        if (type === 'wheel') ev.preventDefault();
      });
    }
    const ctrl = createThumbStashButton({
      store,
      onClick: () => {},
      onRadial: onRadialOpen
        ? (id) => ({
            open: () => onRadialOpen(id),
            move: () => {},
            release: () => {},
            cancel: () => {},
          })
        : undefined,
    });
    ctrl.setEnabled(true);
    img.dispatchEvent(new Event('pointerover', { bubbles: true }));
    const host = document.querySelector('[data-pixstash-thumb-button]')!;
    const cleanup = () => {
      ctrl.dispose();
      host.remove();
    };
    return { pbd, img, host, events, cleanup };
  }

  it('withholds leaving the thumbnail for our button and replays it later', async () => {
    const { pbd, host, events, cleanup } = await setupHovered();
    pbd.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: host }));
    expect(events).toEqual([]);
    const other = document.getElementById('other')!;
    other.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(events).toEqual(['mouseleave']);
    cleanup();
  });

  it('withholds re-entering the thumbnail from our button', async () => {
    const { pbd, img, host, events, cleanup } = await setupHovered();
    pbd.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: host }));
    img.dispatchEvent(new Event('pointerover', { bubbles: true }));
    pbd.dispatchEvent(new MouseEvent('mouseenter', { relatedTarget: host }));
    expect(events).toEqual([]);
    cleanup();
  });

  it('forwards the wheel on our button to the element PBD listens on', async () => {
    const { host, events, cleanup } = await setupHovered();
    const wheel = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    host.dispatchEvent(wheel);
    expect(events).toEqual(['wheel']);
    expect(wheel.defaultPrevented).toBe(true);
    cleanup();
  });

  it('opens the radial menu on press-drag and leaves right-click alone', async () => {
    const opened: string[] = [];
    const { host, cleanup } = await setupHovered((id) => opened.push(id));

    const ctx = new MouseEvent('contextmenu', { cancelable: true });
    host.dispatchEvent(ctx);
    expect(opened).toEqual([]);
    expect(ctx.defaultPrevented).toBe(false);

    const down = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    host.dispatchEvent(down);

    const move = new MouseEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 20,
    });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    host.dispatchEvent(move);

    expect(opened).toEqual(['5']);
    cleanup();
  });
});
