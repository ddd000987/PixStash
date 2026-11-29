import { t } from '../lib/i18n';
import type { DbChangedMessage } from '../lib/messages';
import {
  parseArtworkIdFromPath,
  parseUserIdFromHref,
  parseUserIdFromPath,
} from '../lib/pixiv/parse';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { itemKey } from '../lib/types';
import type { RadialGestureSession } from './actions';
import { attachPressGesture } from '../lib/radial/pressGesture';

/**
 * Pixiv's follow buttons. The label stays "follow" while following too. The
 * one in a user page's header has a `gtm-profile-follow-button-*` class only
 * while not following, so it is also recognized by its user id attribute.
 */
export const FOLLOW_BUTTON_SELECTOR = 'button[data-click-label="follow"]';
export const PROFILE_FOLLOW_BUTTON_SELECTOR =
  'button[class*="gtm-profile-follow-button"]';
/** The followed user's id, set on follow buttons when signed in. */
const FOLLOW_USER_ID_ATTR = 'data-gtm-user-id';

/** How many ancestors of a follow button are searched for its user link. */
const USER_LINK_DEPTH = 3;

const HOST_ATTR = 'data-pixstash-author-button';
/** The follow button's height, set on the host for the shadow button. */
const HEIGHT_VAR = '--pixstash-follow-height';

const BUTTON_STYLES = `
:host {
  all: initial;
  display: inline-flex;
  flex: none;
  font-family: inherit;
}

button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  box-sizing: border-box;
  height: var(--pixstash-follow-height, 40px);
  margin: 0;
  padding: 0 16px 0 12px;
  border: none;
  border-radius: 999px;
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  line-height: 22px;
  white-space: nowrap;
  color: #0096fa;
  background: rgba(0, 150, 250, 0.12);
  cursor: pointer;
}

button:hover {
  background: rgba(0, 150, 250, 0.2);
}

button:focus-visible {
  outline: 2px solid #0096fa;
  outline-offset: 2px;
}

button.stashed {
  color: #ffffff;
  background: #0096fa;
}

button.stashed:hover {
  background: #0089e6;
}

svg {
  display: block;
  flex: none;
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

/** The user id Pixiv put on a follow button, if any. */
function taggedUserId(button: Element): string | null {
  const id = button.getAttribute(FOLLOW_USER_ID_ATTR);
  return id && /^\d+$/.test(id) ? id : null;
}

/**
 * Whether a follow button is the one in a user page's header: it has the
 * header's class (not following), or it follows the page's user.
 */
function isProfileFollowButton(button: Element, pageUserId: string): boolean {
  return (
    button.matches(PROFILE_FOLLOW_BUTTON_SELECTOR) ||
    taggedUserId(button) === pageUserId
  );
}

/**
 * In the artwork page's sidebar the follow button spans the column below the
 * author's avatar row. Returns that row (a full-width flex `h2`) so the button
 * can sit at its right end, lined up with the follow button's right edge.
 */
function sidebarAvatarRow(follow: Element, userId: string): HTMLElement | null {
  const aside = follow.closest('aside');
  if (!aside) return null;
  for (let cur = follow.parentElement; cur; cur = cur.parentElement) {
    for (const h2 of cur.querySelectorAll<HTMLElement>(':scope > h2')) {
      if (h2.querySelector(`a[href="/users/${userId}"]`)) return h2;
    }
    if (cur === aside) break;
  }
  return null;
}

/**
 * The user a follow button belongs to: the id Pixiv put on it, the user page
 * for the header's button, else the only user linked from the button's row
 * (or a few ancestors up).
 */
export function followButtonUserId(
  button: Element,
  pathname: string,
): string | null {
  const tagged = taggedUserId(button);
  if (tagged) return tagged;
  if (button.matches(PROFILE_FOLLOW_BUTTON_SELECTOR)) {
    const pageUserId = parseUserIdFromPath(pathname);
    if (pageUserId) return pageUserId;
  }
  let cur: Element | null = button.parentElement;
  for (let depth = 0; depth < USER_LINK_DEPTH && cur; depth++) {
    const ids = new Set<string>();
    for (const link of cur.querySelectorAll('a[href]')) {
      const id = parseUserIdFromHref(link.getAttribute('href') ?? '');
      if (id) ids.add(id);
    }
    if (ids.size === 1) return [...ids][0]!;
    // Several users here (a list of recommendations): not an author row.
    if (ids.size > 1) return null;
    cur = cur.parentElement;
  }
  return null;
}

export interface AuthorButtonClick {
  /** Whether the author was stashed when clicked. */
  stashed: boolean;
  /** Shift was held: open the folder picker instead. */
  withPicker: boolean;
  anchor: DOMRect;
}

export interface AuthorStashButtonOptions {
  /** Whether the author is in the library. */
  isStashed: (userId: string) => Promise<boolean>;
  /** Stash the author, or remove them when already stashed. */
  onClick: (userId: string, click: AuthorButtonClick) => void;
  /** Press-hold or press-drag: open the radial menu for the author. */
  onRadial?: (userId: string) => RadialGestureSession;
  /** Hold time in ms before the radial menu opens. */
  holdMs?: () => number;
  doc?: Document;
  getPathname?: () => string;
}

export interface AuthorStashButtonController {
  setEnabled: (enabled: boolean) => void;
  /** Re-scans the page and re-applies translated labels. */
  refresh: () => void;
  handleDbChanged: (msg: DbChangedMessage) => void;
  dispose: () => void;
}

interface Mounted {
  host: HTMLDivElement;
  button: HTMLButtonElement;
  text: HTMLSpanElement;
  userId: string;
  detachGesture: () => void;
}

/**
 * A "stash this author" button next to Pixiv's follow buttons: in a user
 * page's header and beside the author on artwork pages.
 */
export function createAuthorStashButton(
  opts: AuthorStashButtonOptions,
): AuthorStashButtonController {
  const doc = opts.doc ?? document;
  const getPathname = opts.getPathname ?? (() => doc.location.pathname);
  let enabled = false;
  let observer: MutationObserver | null = null;
  let scanQueued = false;

  const mounted = new Map<HTMLButtonElement, Mounted>();
  /** Known state per author; missing until the first answer arrives. */
  const states = new Map<string, boolean>();
  /** Latest request per author, so a late answer is dropped. */
  const requests = new Map<string, number>();
  let requestSeq = 0;

  const applyLabel = (m: Mounted) => {
    const stashed = states.get(m.userId) ?? false;
    m.button.classList.toggle('stashed', stashed);
    const label = t(stashed ? 'authorButton.stashed' : 'authorButton.stash');
    if (m.text.textContent !== label) m.text.textContent = label;
    const title = t(
      stashed ? 'authorButton.stashedTitle' : 'authorButton.stashTitle',
    );
    if (m.button.title !== title) {
      m.button.title = title;
      m.button.setAttribute('aria-label', title);
    }
  };

  const loadState = (userId: string) => {
    const seq = ++requestSeq;
    requests.set(userId, seq);
    opts.isStashed(userId).then(
      (value) => {
        if (requests.get(userId) !== seq) return;
        states.set(userId, value);
        for (const m of mounted.values()) {
          if (m.userId === userId) applyLabel(m);
        }
      },
      () => {
        // Keep the last known state; the next scan or change retries.
        if (requests.get(userId) === seq) requests.delete(userId);
      },
    );
  };

  const mount = (userId: string): Mounted => {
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
    const text = doc.createElement('span');
    button.appendChild(text);
    shadow.appendChild(button);

    let session: RadialGestureSession | null = null;
    const m: Mounted = {
      host,
      button,
      text,
      userId,
      detachGesture: () => {},
    };
    // On the host, so events from the shadow root and from tests both arrive.
    m.detachGesture = attachPressGesture(host, {
      holdMs: () => opts.holdMs?.() ?? DEFAULT_SETTINGS.radialHoldMs,
      onPress: () => {
        session?.cancel();
        session = opts.onRadial?.(m.userId) ?? null;
      },
      onTap: ({ shiftKey }) => {
        session?.cancel();
        session = null;
        opts.onClick(m.userId, {
          stashed: states.get(m.userId) ?? false,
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
    return m;
  };

  const scan = () => {
    scanQueued = false;
    if (!enabled) return;
    const pathname = getPathname();
    const pageUserId = parseUserIdFromPath(pathname);
    const onUserPage = pageUserId !== null;
    const onArtworkPage = parseArtworkIdFromPath(pathname) !== null;
    const seen = new Set<HTMLButtonElement>();

    if (onUserPage || onArtworkPage) {
      const found: [HTMLButtonElement, string][] = [];
      const buttons = doc.querySelectorAll<HTMLButtonElement>(
        `${FOLLOW_BUTTON_SELECTOR}, ${PROFILE_FOLLOW_BUTTON_SELECTOR}`,
      );
      for (const follow of buttons) {
        if (pageUserId !== null) {
          // Only the header's button; recommended users are left alone.
          if (isProfileFollowButton(follow, pageUserId)) {
            found.push([follow, pageUserId]);
          }
          continue;
        }
        const userId = followButtonUserId(follow, pathname);
        if (userId) found.push([follow, userId]);
      }
      // On artwork pages the author's row is the first one in <main>; follow
      // buttons of other users (recommendations) are left alone.
      const authorId = onUserPage
        ? null
        : (found.find(([follow]) => follow.closest('main'))?.[1] ??
          found[0]?.[1]);
      for (const [follow, userId] of found) {
        if (authorId && userId !== authorId) continue;
        seen.add(follow);
        let m = mounted.get(follow);
        if (m && m.userId !== userId) {
          m.detachGesture();
          m.host.remove();
          m = undefined;
        }
        if (!m) {
          m = mount(userId);
          mounted.set(follow, m);
          if (!states.has(userId) && !requests.has(userId)) loadState(userId);
        }
        const avatarRow = sidebarAvatarRow(follow, userId);
        let margin: string;
        if (avatarRow) {
          // Right end of the avatar row, above the follow button's right edge.
          if (m.host.parentElement !== avatarRow || m.host.nextElementSibling) {
            avatarRow.appendChild(m.host);
          }
          margin = 'auto';
        } else {
          if (follow.nextElementSibling !== m.host) follow.after(m.host);
          // The user page row has a gap; the artwork author row does not.
          const row = follow.parentElement;
          const gap = row ? doc.defaultView?.getComputedStyle(row).columnGap : '';
          margin = !gap || gap === 'normal' || gap === '0px' ? '8px' : '';
        }
        if (m.host.style.marginLeft !== margin) m.host.style.marginLeft = margin;
        // Match the follow button's height; Pixiv uses smaller ones in places.
        const followHeight = follow.getBoundingClientRect().height;
        const height = followHeight > 0 ? `${Math.round(followHeight)}px` : '';
        if (m.host.style.getPropertyValue(HEIGHT_VAR) !== height) {
          if (height) m.host.style.setProperty(HEIGHT_VAR, height);
          else m.host.style.removeProperty(HEIGHT_VAR);
        }
        applyLabel(m);
      }
    }

    for (const [follow, m] of mounted) {
      if (!seen.has(follow)) {
        m.detachGesture();
        m.host.remove();
        mounted.delete(follow);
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
      // Ignore changes we make ourselves (moving our own hosts).
      const ours = records.every((r) =>
        [...r.addedNodes, ...r.removedNodes].every(
          (n) => n instanceof Element && n.hasAttribute(HOST_ATTR),
        ),
      );
      if (!ours) queueScan();
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    scan();
  };

  const stop = () => {
    observer?.disconnect();
    observer = null;
    for (const m of mounted.values()) {
      m.detachGesture();
      m.host.remove();
    }
    mounted.clear();
    // Forget states so the next start reads them fresh.
    states.clear();
    requests.clear();
  };

  return {
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      if (enabled) start();
      else stop();
    },
    refresh() {
      scan();
    },
    handleDbChanged(msg) {
      if (!enabled) return;
      const users = new Set([...mounted.values()].map((m) => m.userId));
      for (const userId of users) {
        if (msg.all || msg.keys.includes(itemKey.user(userId))) {
          loadState(userId);
        }
      }
      // Authors no longer shown are read again when they come back.
      for (const userId of [...states.keys()]) {
        if (!users.has(userId)) {
          states.delete(userId);
          requests.delete(userId);
        }
      }
    },
    dispose() {
      enabled = false;
      stop();
    },
  };
}
