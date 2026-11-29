import { t } from '../lib/i18n';
import { parseArtworkIdFromHref } from '../lib/pixiv/parse';
import { DEFAULT_SETTINGS, type ThumbButtonStyle } from '../lib/settings';
import type { RadialGestureSession } from './actions';
import type { StashStateStore } from './markers';
import { isInsidePbdPreview } from './pbd';
import { isPickerOpen } from '../lib/radial/picker';
import { findPixivHeart, thumbHasHeart } from './pixivHeart';
import {
  attachDelegatedPressGesture,
  attachPressGesture,
} from '../lib/radial/pressGesture';
import { isRadialMenuOpen, onRadialMenuClose } from '../lib/radial/radialMenu';

/** Buttons PBD shows on hovered thumbnails (positioned under <body>). */
export const PBD_THUMB_BUTTON_SELECTOR = 'body > button.btnOnThumb';

const BUTTON_SIZE = 32;
const BUTTON_GAP = 8;
const HIDE_DELAY_MS = 100;
const HOST_ATTR = 'data-pixstash-thumb-button';
/**
 * PBD marks the thumbnail element it listens on with this attribute (other
 * extensions rely on the name, so it is stable). Only read, never modified:
 * changing Pixiv's thumbnail DOM broke its images.
 */
const PBD_HOVER_ATTR = 'data-mouseover';

const BUTTON_STYLES = `
:host {
  all: initial;
}

button {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: ${BUTTON_SIZE}px;
  height: ${BUTTON_SIZE}px;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 4px;
  color: #ffffff;
  background: #0096fa;
  cursor: pointer;
}

button:hover {
  filter: brightness(1.08);
}

button:focus-visible {
  outline: 2px solid #ffffff;
  outline-offset: -4px;
}

button.stashed {
  background: #0073c4;
}

svg {
  display: block;
}

button.stashed svg path {
  fill: currentColor;
}
`;

const ICON_SVG = `
<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M5 2.5h6a1 1 0 0 1 1 1v10l-4-2.75L4 13.5v-10a1 1 0 0 1 1-1Z" />
</svg>
`;

export interface ThumbHit {
  link: HTMLAnchorElement;
  illustId: string;
}

/** The work thumbnail (artwork link with an image) that contains `el`. */
export function findThumb(el: Element | null): ThumbHit | null {
  const link = el?.closest<HTMLAnchorElement>('a[href]') ?? null;
  if (!link) return null;
  if (link.closest('[data-pixstash-host]') || isInsidePbdPreview(link)) {
    return null;
  }
  const href = link.getAttribute('href');
  const illustId = href ? parseArtworkIdFromHref(href) : null;
  if (!illustId || !link.querySelector('img')) return null;
  return { link, illustId };
}

/**
 * The visible box of a thumbnail. The link itself can be an inline element
 * wrapping blocks, whose rect collapses to a zero-width box at the top-left,
 * so take the largest box among the image and its ancestors up to the link.
 */
export function thumbBox(link: HTMLAnchorElement): DOMRect | null {
  const img = link.querySelector('img');
  let best: DOMRect | null = null;
  let el: Element | null = img ?? link;
  while (el) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      if (!best || r.width * r.height > best.width * best.height) best = r;
    }
    if (el === link) break;
    el = el.parentElement;
  }
  return best;
}

/** The element PBD listens on for this thumbnail, if PBD is installed. */
export function pbdHoverElement(link: HTMLAnchorElement): HTMLElement | null {
  return (
    link.closest<HTMLElement>(`[${PBD_HOVER_ATTR}]`) ??
    link.querySelector<HTMLElement>(`[${PBD_HOVER_ATTR}]`)
  );
}

export function isPbdThumbButton(el: Element): boolean {
  const btn = el.closest('button.btnOnThumb');
  return btn !== null && btn.parentElement === el.ownerDocument.body;
}

export interface Point {
  left: number;
  top: number;
}

/**
 * Viewport position of our button: below the PBD buttons that belong to this
 * thumbnail (same left edge), else at the thumbnail's top-right corner.
 */
export function placeThumbButton(thumb: DOMRect, pbd: DOMRect[]): Point {
  const ours = pbd.filter(
    (r) =>
      r.width > 0 &&
      r.left >= thumb.left - BUTTON_SIZE &&
      r.left <= thumb.right &&
      r.top >= thumb.top - 1 &&
      r.top <= thumb.bottom,
  );
  if (ours.length > 0) {
    const lowest = ours.reduce((a, b) => (b.bottom > a.bottom ? b : a));
    return { left: lowest.left, top: lowest.bottom + BUTTON_GAP };
  }
  return { left: thumb.right - BUTTON_SIZE, top: thumb.top };
}

export interface ThumbButtonClick {
  stashed: boolean;
  withPicker: boolean;
  anchor: DOMRect;
}

export interface ThumbStashButtonOptions {
  store: StashStateStore;
  onClick: (illustId: string, click: ThumbButtonClick) => void;
  /** Press-hold or press-drag: open the radial menu for this work. */
  onRadial?: (illustId: string) => RadialGestureSession;
  /** Hold time in ms before the radial menu opens. */
  holdMs?: () => number;
  /** Hold time in ms before the radial menu opens on Pixiv's heart. */
  heartHoldMs?: () => number;
  doc?: Document;
}

export interface ThumbStashButtonController {
  setEnabled: (enabled: boolean) => void;
  setStyle: (style: ThumbButtonStyle) => void;
  refresh: () => void;
  dispose: () => void;
}

/** One shared button that follows the hovered work thumbnail. */
export function createThumbStashButton(
  opts: ThumbStashButtonOptions,
): ThumbStashButtonController {
  const doc = opts.doc ?? document;
  const view = doc.defaultView ?? window;
  const { store } = opts;

  let enabled = false;
  let style: ThumbButtonStyle = DEFAULT_SETTINGS.thumbButtonStyle;
  let host: HTMLDivElement | null = null;
  let button: HTMLButtonElement | null = null;
  let current: ThumbHit | null = null;
  let stashed = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let frame = 0;
  let unsubscribe: (() => void) | null = null;
  let unsubscribeRadialClose: (() => void) | null = null;
  let detachGesture: (() => void) | null = null;
  let radialSession: RadialGestureSession | null = null;
  let detachHeartGesture: (() => void) | null = null;
  let heartRadialSession: RadialGestureSession | null = null;
  const isMenuOpen = () => isPickerOpen() || isRadialMenuOpen();
  /** The pointer is on our button: keep it where it is. */
  let hovered = false;
  /**
   * Elements whose mouseleave was withheld because the pointer only moved
   * onto our button, inner first. Replayed once the pointer goes elsewhere.
   */
  let withheld: Element[] = [];
  /** Withheld elements the pointer came back into: their mouseenter is withheld too. */
  const reentered = new Set<Element>();
  // PBD toggles its buttons' inline style when it shows them; follow that.
  const pbdObserver = new MutationObserver(() => schedulePosition());
  const watchedPbd = new WeakSet<Element>();

  const ensureHost = () => {
    if (host && button) return;
    host = doc.createElement('div');
    host.setAttribute('data-pixstash-host', '');
    host.setAttribute(HOST_ATTR, '');
    host.style.display = 'none';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = BUTTON_STYLES;
    shadow.appendChild(style);

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.innerHTML = ICON_SVG;
    shadow.appendChild(btn);
    button = btn;

    detachGesture = attachPressGesture(host, {
      holdMs: () => opts.holdMs?.() ?? DEFAULT_SETTINGS.radialHoldMs,
      onPress: () => {
        radialSession?.cancel();
        radialSession = current ? (opts.onRadial?.(current.illustId) ?? null) : null;
      },
      onTap: ({ shiftKey }) => {
        radialSession?.cancel();
        radialSession = null;
        if (!current) return;
        opts.onClick(current.illustId, {
          stashed,
          withPicker: shiftKey,
          anchor: btn.getBoundingClientRect(),
        });
      },
      onOpen: (pt) => {
        radialSession?.open(pt);
      },
      onMove: (pt) => {
        radialSession?.move(pt);
      },
      onRelease: (pt) => {
        radialSession?.release(pt);
        radialSession = null;
      },
      onCancel: () => {
        radialSession?.cancel();
        radialSession = null;
      },
    });

    host.addEventListener('pointerenter', () => {
      hovered = true;
      cancelHide();
    });
    host.addEventListener('pointerleave', (ev) => {
      hovered = false;
      // Left the window: no pointerover follows.
      if (ev.relatedTarget === null && !isMenuOpen()) releaseWithheld(null);
    });
    host.addEventListener('wheel', onWheel, { passive: false });
  };

  /**
   * The pointer moving from a thumbnail onto our button (which lives outside
   * it) would make PBD close its preview and hide its buttons. Withhold those
   * mouseleave events until the pointer goes elsewhere, and the matching
   * mouseenter events when it comes back. Pixiv's own hover handling uses
   * mouseover / mouseout, which are left alone.
   */
  const onBoundary = (ev: MouseEvent) => {
    if (!host || ev.relatedTarget !== host) return;
    const target = ev.target;
    if (!(target instanceof Element) || target === host) return;
    if (ev.type === 'mouseleave') {
      if (!current) return;
      withheld.push(target);
      ev.stopPropagation();
    } else if (reentered.delete(target)) {
      ev.stopPropagation();
    }
  };

  /** Replays the withheld mouseleave events for the elements `to` is outside of. */
  const releaseWithheld = (to: Node | null) => {
    reentered.clear();
    const list = withheld;
    withheld = [];
    for (const el of list) {
      if (to && el.contains(to)) {
        reentered.add(el);
        continue;
      }
      el.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: to }));
    }
  };

  /** Lets the wheel on our button switch PBD's preview pages, as on the thumbnail. */
  const onWheel = (ev: WheelEvent) => {
    const target = current ? pbdHoverElement(current.link) : null;
    if (!target) return;
    const forwarded = new WheelEvent('wheel', {
      deltaX: ev.deltaX,
      deltaY: ev.deltaY,
      deltaZ: ev.deltaZ,
      deltaMode: ev.deltaMode,
      clientX: ev.clientX,
      clientY: ev.clientY,
      screenX: ev.screenX,
      screenY: ev.screenY,
      cancelable: true,
    });
    target.dispatchEvent(forwarded);
    if (forwarded.defaultPrevented) ev.preventDefault();
  };

  const render = () => {
    if (!current || !button) return;
    const state = store.get(current.illustId);
    if (state === undefined) store.request([current.illustId]);
    stashed = Boolean(state && state.work);
    button.classList.toggle('stashed', stashed);
    const label = t(stashed ? 'thumbButton.stashed' : 'thumbButton.stash');
    if (button.title !== label) {
      button.title = label;
      button.setAttribute('aria-label', label);
    }
  };

  const pbdRects = (): DOMRect[] => {
    const rects: DOMRect[] = [];
    for (const el of doc.querySelectorAll<HTMLElement>(
      PBD_THUMB_BUTTON_SELECTOR,
    )) {
      if (!watchedPbd.has(el)) {
        watchedPbd.add(el);
        pbdObserver.observe(el, {
          attributes: true,
          attributeFilter: ['style'],
        });
      }
      if (el.style.display === 'none') continue;
      rects.push(el.getBoundingClientRect());
    }
    return rects;
  };

  const position = () => {
    frame = 0;
    if (!current || !host) return;
    // Moving the button out from under the pointer would make the browser
    // report a new hover target, and PBD and us would keep toggling.
    if (hovered && host.isConnected) return;
    hovered = false;
    if (!current.link.isConnected) {
      hideNow();
      return;
    }
    const thumb = thumbBox(current.link);
    if (!thumb) {
      host.style.display = 'none';
      return;
    }
    const { left, top } = placeThumbButton(thumb, pbdRects());


    host.style.cssText =
      'position: absolute; z-index: 20; ' +
      `left: ${Math.round(left + view.scrollX)}px; ` +
      `top: ${Math.round(top + view.scrollY)}px;`;
    if (host.parentElement !== doc.documentElement) {
      doc.documentElement.appendChild(host);
    }
  };

  function schedulePosition() {
    if (!current || frame) return;
    frame = view.requestAnimationFrame(position);
  }

  const cancelHide = () => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  function hideNow() {
    cancelHide();
    current = null;
    hovered = false;
    if (host) host.style.display = 'none';
  }

  const scheduleHide = () => {
    if (!current || hideTimer !== null) return;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      hideNow();
    }, HIDE_DELAY_MS);
  };

  const show = (hit: ThumbHit) => {
    cancelHide();
    if (current?.link === hit.link && current.illustId === hit.illustId) {
      return;
    }
    ensureHost();
    current = hit;
    render();
    position();
    // PBD may show its buttons after us; place again on the next frame.
    schedulePosition();
  };

  const onPointerOver = (ev: PointerEvent) => {
    const el = ev.target instanceof Element ? ev.target : null;
    if (el && host && (el === host || host.contains(el))) {
      cancelHide();
      return;
    }
    // While our menu is open, keep the button and PBD's preview as they are.
    if (isMenuOpen()) {
      cancelHide();
      return;
    }
    if (withheld.length > 0) releaseWithheld(el);
    const hit = findThumb(el);
    if (hit) {
      if (style === 'heart' && thumbHasHeart(hit.link, hit.illustId)) {
        hideNow();
        return;
      }
      show(hit);
      return;
    }
    // Still on the same thumbnail as far as PBD is concerned: its buttons,
    // or another part of the element it listens on (e.g. the like button).
    if (el && current && isPbdThumbButton(el)) {
      cancelHide();
      return;
    }
    const pbdEl = current ? pbdHoverElement(current.link) : null;
    if (el && pbdEl && pbdEl.contains(el)) {
      cancelHide();
      return;
    }
    scheduleHide();
  };

  const onScroll = () => {
    if (current) schedulePosition();
  };

  const syncHeartGesture = () => {
    const active = enabled && style === 'heart';
    if (active && !detachHeartGesture) {
      detachHeartGesture = attachDelegatedPressGesture(doc, {
        resolve: findPixivHeart,
        holdMs: () => opts.heartHoldMs?.() ?? DEFAULT_SETTINGS.heartHoldMs,
        onPress: (hit) => {
          heartRadialSession?.cancel();
          heartRadialSession = opts.onRadial?.(hit.illustId) ?? null;
        },
        onOpen: (pt) => {
          heartRadialSession?.open(pt);
        },
        onMove: (pt) => {
          heartRadialSession?.move(pt);
        },
        onRelease: (pt) => {
          heartRadialSession?.release(pt);
          heartRadialSession = null;
        },
        onCancel: () => {
          heartRadialSession?.cancel();
          heartRadialSession = null;
        },
      });
    } else if (!active && detachHeartGesture) {
      detachHeartGesture();
      detachHeartGesture = null;
      heartRadialSession?.cancel();
      heartRadialSession = null;
    }
  };

  const start = () => {
    doc.addEventListener('pointerover', onPointerOver, true);
    view.addEventListener('mouseleave', onBoundary, true);
    view.addEventListener('mouseenter', onBoundary, true);
    view.addEventListener('scroll', onScroll, true);
    view.addEventListener('resize', onScroll);
    unsubscribe = store.subscribe(render);
    unsubscribeRadialClose = onRadialMenuClose(() => {
      if (!hovered && !isPickerOpen() && withheld.length > 0) {
        releaseWithheld(null);
      }
    });
    syncHeartGesture();
  };

  const stop = () => {
    doc.removeEventListener('pointerover', onPointerOver, true);
    view.removeEventListener('mouseleave', onBoundary, true);
    view.removeEventListener('mouseenter', onBoundary, true);
    releaseWithheld(null);
    view.removeEventListener('scroll', onScroll, true);
    view.removeEventListener('resize', onScroll);
    unsubscribe?.();
    unsubscribe = null;
    unsubscribeRadialClose?.();
    unsubscribeRadialClose = null;
    radialSession?.cancel();
    radialSession = null;
    syncHeartGesture();
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0;
    hideNow();
    host?.remove();
  };

  return {
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      if (enabled) start();
      else stop();
    },
    setStyle(next) {
      if (next === style) return;
      style = next;
      if (
        style === 'heart' &&
        current &&
        thumbHasHeart(current.link, current.illustId)
      ) {
        hideNow();
      }
      syncHeartGesture();
    },
    refresh() {
      render();
    },
    dispose() {
      enabled = false;
      stop();
      pbdObserver.disconnect();
      detachGesture?.();
      detachGesture = null;
      host = null;
      button = null;
    },
  };
}
