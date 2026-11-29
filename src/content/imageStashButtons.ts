import { t } from '../lib/i18n';
import { parseImageUrl } from '../lib/pixiv/parse';
import { DEFAULT_SETTINGS } from '../lib/settings';
import type { RadialGestureSession } from './actions';
import type { StashStateStore } from './markers';
import { attachPressGesture } from '../lib/radial/pressGesture';

/** Link around each full-size image on a Pixiv artwork page. */
export const ARTWORK_IMAGE_LINK_SELECTOR = 'a.gtm-expand-full-size-illust';
/** Class of the buttons PBD adds beside those images. */
export const PBD_IMAGE_BUTTON_CLASS = 'buttonsOnArtworkPage';

const BUTTON_SIZE = 32;
const BUTTON_GAP = 8;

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

export interface ImageButtonPlacement {
  side: 'left' | 'right';
  top: number;
}

/**
 * Where our button goes beside one image: under PBD's buttons when present,
 * on the same side as them; otherwise at the top on the right.
 */
export function computeImageButtonPlacement(
  link: Element,
): ImageButtonPlacement {
  const pbdButtons = Array.from(link.children).filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement &&
      el.classList.contains(PBD_IMAGE_BUTTON_CLASS) &&
      el.style.display !== 'none',
  );
  const last = pbdButtons[pbdButtons.length - 1];
  const side = last && last.style.right === 'unset' ? 'left' : 'right';
  return { side, top: pbdButtons.length * (BUTTON_SIZE + BUTTON_GAP) };
}

export interface ImageStashTarget {
  illustId: string;
  page: number;
  pageless: boolean;
}

export interface ImageButtonClick {
  /** Whether the page was stashed when clicked. */
  stashed: boolean;
  /** Shift was held: open the folder picker instead. */
  withPicker: boolean;
  anchor: DOMRect;
}

export interface ImageStashButtonsOptions {
  store: StashStateStore;
  /** Stash the image, or remove it when it is already stashed. */
  onClick: (target: ImageStashTarget, click: ImageButtonClick) => void;
  /** Press-hold or press-drag: open the radial menu for this image. */
  onRadial?: (target: ImageStashTarget) => RadialGestureSession;
  /** Hold time in ms before the radial menu opens. */
  holdMs?: () => number;
  doc?: Document;
}

export interface ImageStashButtonsController {
  setEnabled: (enabled: boolean) => void;
  /** Re-applies translated labels after a language change. */
  refresh: () => void;
  dispose: () => void;
}

interface Mounted {
  host: HTMLDivElement;
  button: HTMLButtonElement;
  target: ImageStashTarget;
  stashed: boolean;
  detachGesture: () => void;
}

const HOST_ATTR = 'data-pixstash-image-button';

/**
 * A "stash this image" button beside each full-size image on artwork pages,
 * below PBD's buttons for that image when PBD is installed.
 */
export function createImageStashButtons(
  opts: ImageStashButtonsOptions,
): ImageStashButtonsController {
  const doc = opts.doc ?? document;
  const { store } = opts;
  let enabled = false;
  let observer: MutationObserver | null = null;
  let unsubscribe: (() => void) | null = null;
  let scanQueued = false;
  const mounted = new Map<HTMLAnchorElement, Mounted>();

  const applyState = (m: Mounted) => {
    const state = store.get(m.target.illustId);
    if (state === undefined) store.request([m.target.illustId]);
    const stashed = Boolean(state && state.pages.includes(m.target.page));
    m.stashed = stashed;
    m.button.classList.toggle('stashed', stashed);
    const label = t(stashed ? 'imageButton.stashed' : 'imageButton.stash');
    if (m.button.title !== label) {
      m.button.title = label;
      m.button.setAttribute('aria-label', label);
    }
  };

  const mount = (link: HTMLAnchorElement, target: ImageStashTarget) => {
    const host = doc.createElement('div');
    host.setAttribute('data-pixstash-host', '');
    host.setAttribute(HOST_ATTR, '');
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = BUTTON_STYLES;
    shadow.appendChild(style);

    const button = doc.createElement('button');
    button.type = 'button';
    button.innerHTML = ICON_SVG;
    shadow.appendChild(button);

    let session: RadialGestureSession | null = null;
    const m: Mounted = {
      host,
      button,
      target,
      stashed: false,
      detachGesture: () => {},
    };
    // On the host, so events from the shadow root and from tests both arrive.
    m.detachGesture = attachPressGesture(host, {
      holdMs: () => opts.holdMs?.() ?? DEFAULT_SETTINGS.radialHoldMs,
      onPress: () => {
        session?.cancel();
        session = opts.onRadial?.(m.target) ?? null;
      },
      onTap: ({ shiftKey }) => {
        session?.cancel();
        session = null;
        opts.onClick(m.target, {
          stashed: m.stashed,
          withPicker: shiftKey,
          anchor: button.getBoundingClientRect(),
        });
      },
      onOpen: (pt) => {
        session?.open(pt);
      },
      onMove: (pt) => {
        session?.move(pt);
      },
      onRelease: (pt) => {
        session?.release(pt);
        session = null;
      },
      onCancel: () => {
        session?.cancel();
        session = null;
      },
    });

    link.appendChild(host);
    mounted.set(link, m);
    return m;
  };

  const position = (link: HTMLAnchorElement, m: Mounted) => {
    if (doc.defaultView?.getComputedStyle(link).position === 'static') {
      link.style.position = 'relative';
    }
    // The button sits outside the image, so the wrapper must not clip it.
    const parent = link.parentElement;
    if (parent && doc.defaultView?.getComputedStyle(parent).overflow === 'hidden') {
      parent.style.overflow = 'visible';
    }
    const { side, top } = computeImageButtonPlacement(link);
    const offset = `-${BUTTON_SIZE}px`;
    const css =
      `position: absolute; z-index: 20; top: ${top}px; ` +
      (side === 'left' ? `left: ${offset};` : `right: ${offset};`);
    if (m.host.style.cssText !== css) m.host.style.cssText = css;
    // Stay the last child so PBD's buttons keep their own order.
    if (m.host !== link.lastElementChild) link.appendChild(m.host);
  };

  const scan = () => {
    scanQueued = false;
    if (!enabled) return;
    const links = doc.querySelectorAll<HTMLAnchorElement>(
      ARTWORK_IMAGE_LINK_SELECTOR,
    );
    const seen = new Set<HTMLAnchorElement>();
    for (const link of links) {
      const parsed = parseImageUrl(link.href);
      if (!parsed) continue;
      seen.add(link);
      const target: ImageStashTarget = {
        illustId: parsed.illustId,
        page: parsed.page,
        pageless: parsed.pageless,
      };
      let m = mounted.get(link);
      if (!m || !m.host.isConnected) {
        m?.detachGesture();
        m?.host.remove();
        m = mount(link, target);
      } else {
        m.target = target;
      }
      position(link, m);
      applyState(m);
    }
    for (const [link, m] of mounted) {
      if (!seen.has(link)) {
        m.detachGesture();
        m.host.remove();
        mounted.delete(link);
      }
    }
  };

  const queueScan = () => {
    if (scanQueued) return;
    scanQueued = true;
    const view = doc.defaultView;
    if (view?.requestAnimationFrame) view.requestAnimationFrame(scan);
    else setTimeout(scan, 16);
  };

  const start = () => {
    if (!doc.body) return;
    observer = new MutationObserver((records) => {
      // Ignore changes we make ourselves (inserting our own hosts).
      const ours = records.every((r) =>
        [...r.addedNodes, ...r.removedNodes].every(
          (n) => n instanceof Element && n.hasAttribute(HOST_ATTR),
        ),
      );
      if (!ours) queueScan();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    unsubscribe = store.subscribe(() => {
      for (const m of mounted.values()) applyState(m);
    });
    scan();
  };

  const stop = () => {
    observer?.disconnect();
    observer = null;
    unsubscribe?.();
    unsubscribe = null;
    for (const m of mounted.values()) {
      m.detachGesture();
      m.host.remove();
    }
    mounted.clear();
  };

  return {
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      if (enabled) start();
      else stop();
    },
    refresh() {
      for (const m of mounted.values()) applyState(m);
    },
    dispose() {
      enabled = false;
      stop();
    },
  };
}
