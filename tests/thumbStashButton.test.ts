// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createThumbStashButton,
  findThumb,
  placeThumbButton,
} from '../src/content/thumbStashButton';

afterEach(() => {
  vi.useRealTimers();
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

describe('createThumbStashButton heart mode', () => {
  const store = {
    get: () => null,
    request: () => {},
    invalidate: () => {},
    subscribe: () => () => {},
  };

  function firePointer(
    target: Element,
    type: string,
    init: {
      button?: number;
      clientX?: number;
      clientY?: number;
      pointerId?: number;
      shiftKey?: boolean;
    } = {},
  ): MouseEvent {
    const ev = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: init.button ?? 0,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      shiftKey: init.shiftKey ?? false,
    });
    Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
    target.dispatchEvent(ev);
    return ev;
  }

  function setupHeartDom(heartHoldMs = 350) {
    document.body.innerHTML = `
      <div class="card" id="with-heart">
        <a href="/artworks/42"><img id="img-heart" src="x.jpg" /></a>
        <div data-ga4-label="bookmark_button">
          <button id="heart-btn" type="button"><svg id="heart-svg"></svg></button>
        </div>
      </div>
      <div class="card" id="without-heart">
        <a href="/artworks/99"><img id="img-plain" src="y.jpg" /></a>
      </div>`;
    const imgHeart = document.getElementById('img-heart')!;
    const imgPlain = document.getElementById('img-plain')!;
    imgHeart.getBoundingClientRect = () => rect(0, 0, 184, 184);
    imgPlain.getBoundingClientRect = () => rect(200, 0, 184, 184);

    const opened: string[] = [];
    const released: (object | null)[] = [];
    const cancelled: string[] = [];
    const onClick = vi.fn();

    const ctrl = createThumbStashButton({
      store,
      onClick,
      heartHoldMs: () => heartHoldMs,
      onRadial: (id) => ({
        open: () => opened.push(id),
        move: () => {},
        release: (pt) => released.push(pt),
        cancel: () => cancelled.push(id),
      }),
    });

    return {
      ctrl,
      imgHeart,
      imgPlain,
      heartBtn: document.getElementById('heart-btn')!,
      heartSvg: document.getElementById('heart-svg')!,
      opened,
      released,
      cancelled,
      onClick,
      cleanup: () => {
        ctrl.dispose();
        document.querySelector('[data-pixstash-thumb-button]')?.remove();
      },
    };
  }

  it('hides the PixStash button on thumbnails with a heart in heart mode only', () => {
    const { ctrl, imgHeart, imgPlain, cleanup } = setupHeartDom();
    ctrl.setEnabled(true);
    ctrl.setStyle('heart');

    imgHeart.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(document.querySelector('[data-pixstash-thumb-button]')).toBeNull();

    // Thumbnail without a heart still gets the PixStash button.
    imgPlain.dispatchEvent(new Event('pointerover', { bubbles: true }));
    const host = document.querySelector<HTMLElement>('[data-pixstash-thumb-button]');
    expect(host).not.toBeNull();
    expect(host?.style.display).not.toBe('none');

    // Switching back to pixstash mode shows the button on the heart thumbnail.
    ctrl.setStyle('pixstash');
    imgHeart.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(host?.style.display).not.toBe('none');

    // Switching to heart mode while hovering a heart thumbnail hides it.
    ctrl.setStyle('heart');
    expect(host?.style.display).toBe('none');

    cleanup();
  });

  it('leaves short press and click untouched for Pixiv without preventing pointerdown', () => {
    vi.useFakeTimers();
    const { ctrl, heartBtn, heartSvg, opened, cancelled, cleanup } = setupHeartDom(350);
    ctrl.setEnabled(true);
    ctrl.setStyle('heart');

    const pixivClicks = vi.fn();
    heartBtn.addEventListener('click', pixivClicks);

    const down = firePointer(heartSvg, 'pointerdown', { clientX: 50, clientY: 50 });
    expect(down.defaultPrevented).toBe(false);

    vi.advanceTimersByTime(200);
    firePointer(heartSvg, 'pointerup', { clientX: 52, clientY: 51 });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    heartBtn.dispatchEvent(click);

    expect(opened).toEqual([]);
    expect(cancelled).toEqual(['42']);
    expect(click.defaultPrevented).toBe(false);
    expect(pixivClicks).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('opens on hold and swallows exactly the next click', () => {
    vi.useFakeTimers();
    const { ctrl, heartBtn, heartSvg, opened, released, cleanup } = setupHeartDom(350);
    ctrl.setEnabled(true);
    ctrl.setStyle('heart');

    const pixivClicks = vi.fn();
    heartBtn.addEventListener('click', pixivClicks);

    const down = firePointer(heartSvg, 'pointerdown', { clientX: 50, clientY: 50 });
    expect(down.defaultPrevented).toBe(false);

    vi.advanceTimersByTime(350);
    expect(opened).toEqual(['42']);

    firePointer(heartSvg, 'pointerup', { clientX: 50, clientY: 50 });
    expect(released).toEqual([{ x: 50, y: 50 }]);

    const swallowed = new MouseEvent('click', { bubbles: true, cancelable: true });
    heartBtn.dispatchEvent(swallowed);
    expect(swallowed.defaultPrevented).toBe(true);
    expect(pixivClicks).not.toHaveBeenCalled();

    // A subsequent real click is not swallowed.
    const nextClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    heartBtn.dispatchEvent(nextClick);
    expect(nextClick.defaultPrevented).toBe(false);
    expect(pixivClicks).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('opens immediately on move > 8 px and cleans up click swallower if no click fires', () => {
    vi.useFakeTimers();
    const { ctrl, heartBtn, heartSvg, opened, cleanup } = setupHeartDom(350);
    ctrl.setEnabled(true);
    ctrl.setStyle('heart');

    const pixivClicks = vi.fn();
    heartBtn.addEventListener('click', pixivClicks);

    firePointer(heartSvg, 'pointerdown', { clientX: 50, clientY: 50 });
    firePointer(document.body, 'pointermove', { clientX: 60, clientY: 50 });
    expect(opened).toEqual(['42']);

    firePointer(document.body, 'pointerup', { clientX: 60, clientY: 50 });
    // No click follows (released outside heart); advance timer so swallower clears.
    vi.advanceTimersByTime(10);

    const laterClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    heartBtn.dispatchEvent(laterClick);
    expect(laterClick.defaultPrevented).toBe(false);
    expect(pixivClicks).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('removes the document pointerdown listener when switched back to pixstash mode', () => {
    vi.useFakeTimers();
    const { ctrl, heartSvg, opened, cleanup } = setupHeartDom(350);
    ctrl.setEnabled(true);
    ctrl.setStyle('heart');
    ctrl.setStyle('pixstash');

    firePointer(heartSvg, 'pointerdown', { clientX: 50, clientY: 50 });
    vi.advanceTimersByTime(500);
    firePointer(heartSvg, 'pointerup', { clientX: 50, clientY: 50 });

    expect(opened).toEqual([]);
    cleanup();
  });
});
