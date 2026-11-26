// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARTWORK_IMAGE_LINK_SELECTOR,
  computeImageButtonPlacement,
  createImageStashButtons,
  PBD_IMAGE_BUTTON_CLASS,
  type ImageStashButtonsController,
} from '../src/content/imageStashButtons';
import type { StashStateStore } from '../src/content/markers';

const ORIGINAL =
  'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/123456_p2.png';
const HOST_SELECTOR = '[data-pixstash-image-button]';

let controller: ImageStashButtonsController | null = null;

afterEach(() => {
  controller?.dispose();
  controller = null;
  document.body.innerHTML = '';
});

function addImageLink(href = ORIGINAL): HTMLAnchorElement {
  const wrap = document.createElement('div');
  const link = document.createElement('a');
  link.className = ARTWORK_IMAGE_LINK_SELECTOR.split('.')[1]!;
  link.href = href;
  wrap.appendChild(link);
  document.body.appendChild(wrap);
  return link;
}

function addPbdButton(link: HTMLElement, side: 'left' | 'right' = 'right') {
  const btn = document.createElement('button');
  btn.className = PBD_IMAGE_BUTTON_CLASS;
  btn.style.display = 'flex';
  if (side === 'left') {
    btn.style.left = '-32px';
    btn.style.right = 'unset';
  } else {
    btn.style.left = 'unset';
    btn.style.right = '-32px';
  }
  link.appendChild(btn);
}

function fakeStore(): StashStateStore {
  return {
    get: () => null,
    request: () => {},
    invalidate: () => {},
    subscribe: () => () => {},
  };
}

describe('computeImageButtonPlacement', () => {
  it('starts at the top on the right without PBD', () => {
    expect(computeImageButtonPlacement(addImageLink())).toEqual({
      side: 'right',
      top: 0,
    });
  });

  it('goes below visible PBD buttons on their side', () => {
    const link = addImageLink();
    addPbdButton(link, 'left');
    addPbdButton(link, 'left');
    addPbdButton(link, 'left');
    expect(computeImageButtonPlacement(link)).toEqual({
      side: 'left',
      top: 120,
    });
  });

  it('skips hidden PBD buttons', () => {
    const link = addImageLink();
    addPbdButton(link);
    const hidden = document.createElement('button');
    hidden.className = PBD_IMAGE_BUTTON_CLASS;
    hidden.style.display = 'none';
    link.appendChild(hidden);
    expect(computeImageButtonPlacement(link).top).toBe(40);
  });
});

describe('createImageStashButtons', () => {
  it('adds one button per image and stays the last child', async () => {
    const link = addImageLink();
    controller = createImageStashButtons({
      store: fakeStore(),
      onClick: () => {},
      doc: document,
    });
    controller.setEnabled(true);
    expect(link.querySelectorAll(HOST_SELECTOR)).toHaveLength(1);

    addPbdButton(link);
    await new Promise((r) => setTimeout(r, 50));
    const host = link.querySelector<HTMLElement>(HOST_SELECTOR)!;
    expect(link.lastElementChild).toBe(host);
    expect(host.style.top).toBe('40px');
  });

  it('ignores links that are not Pixiv images', () => {
    const link = addImageLink('https://www.pixiv.net/');
    controller = createImageStashButtons({
      store: fakeStore(),
      onClick: vi.fn(),
      doc: document,
    });
    controller.setEnabled(true);
    expect(link.querySelector(HOST_SELECTOR)).toBeNull();
  });

  it('removes its buttons when disabled', () => {
    const link = addImageLink();
    controller = createImageStashButtons({
      store: fakeStore(),
      onClick: () => {},
      doc: document,
    });
    controller.setEnabled(true);
    controller.setEnabled(false);
    expect(link.querySelector(HOST_SELECTOR)).toBeNull();
  });

  it('starts the radial gesture on drag and leaves right-click alone', () => {
    const link = addImageLink();
    const opened: { illustId: string; page: number }[] = [];
    const onClick = vi.fn();
    controller = createImageStashButtons({
      store: fakeStore(),
      onClick,
      onRadial: (target) => ({
        open: () => opened.push({ illustId: target.illustId, page: target.page }),
        move: () => {},
        release: () => {},
        cancel: () => {},
      }),
      doc: document,
    });
    controller.setEnabled(true);
    const host = link.querySelector<HTMLElement>(HOST_SELECTOR)!;

    const ctx = new MouseEvent('contextmenu', { cancelable: true });
    host.dispatchEvent(ctx);
    expect(ctx.defaultPrevented).toBe(false);
    expect(opened).toEqual([]);

    const down = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    host.dispatchEvent(down);
    const move = new MouseEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      clientX: 30,
      clientY: 10,
    });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    host.dispatchEvent(move);

    expect(opened).toEqual([{ illustId: '123456', page: 2 }]);
    expect(onClick).not.toHaveBeenCalled();
  });
});
