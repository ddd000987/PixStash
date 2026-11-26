import { t } from '../lib/i18n';
import { sendRequest } from '../lib/messages';
import { showToast } from './toast';

/** Floating button container that PBD adds on the right edge of the page. */
export const PBD_BUTTON_CONTAINER_ID = 'rightButtonContainer';

const BUTTON_STYLES = `
:host {
  all: initial;
  display: block;
}

button {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 30px;
  height: 32px;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: 4px;
  color: #ffffff;
  background: linear-gradient(180deg, #33abfb 0%, #0081d6 100%);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
  cursor: pointer;
}

button:hover {
  filter: brightness(1.08);
}

button:focus-visible {
  outline: 2px solid #ffffff;
  outline-offset: -4px;
}

svg {
  display: block;
}
`;

// Bookmark stacked on a card: "my stash".
const ICON_SVG = `
<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M5 2.5h6a1 1 0 0 1 1 1v10l-4-2.75L4 13.5v-10a1 1 0 0 1 1-1Z" />
</svg>
`;

export interface LibraryButtonController {
  setEnabled: (enabled: boolean) => void;
  /** Re-applies translated labels after a language change. */
  refresh: () => void;
  dispose: () => void;
}

/**
 * A button on the right edge of Pixiv pages that opens the library page.
 * When PBD's floating buttons are present, it joins the bottom of that
 * column; otherwise it floats on its own at the same spot.
 */
export function createLibraryButton(
  doc: Document = document,
): LibraryButtonController {
  let enabled = false;
  let host: HTMLDivElement | null = null;
  let button: HTMLButtonElement | null = null;
  let observer: MutationObserver | null = null;

  const applyLabel = () => {
    if (!button) return;
    const label = t('libraryButton.title');
    button.title = label;
    button.setAttribute('aria-label', label);
  };

  const ensureHost = (): HTMLDivElement => {
    if (host) return host;
    host = doc.createElement('div');
    host.setAttribute('data-pixstash-host', '');
    host.setAttribute('data-pixstash-library-button', '');
    const shadow = host.attachShadow({ mode: 'closed' });

    const style = doc.createElement('style');
    style.textContent = BUTTON_STYLES;
    shadow.appendChild(style);

    button = doc.createElement('button');
    button.type = 'button';
    button.innerHTML = ICON_SVG;
    button.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void openLibrary();
    });
    shadow.appendChild(button);
    applyLabel();
    return host;
  };

  /** Moves the host into PBD's column when it exists, else floats it. */
  const place = () => {
    if (!enabled) return;
    const el = ensureHost();
    const container = doc.getElementById(PBD_BUTTON_CONTAINER_ID);
    if (container) {
      // A flex item in PBD's column; `order` keeps it last even when PBD
      // appends more buttons later.
      el.style.cssText =
        'order: 2147483647; pointer-events: auto; position: static;';
      if (el.parentElement !== container) container.appendChild(el);
      return;
    }
    el.style.cssText =
      'position: fixed; top: 15%; right: 0; z-index: 1000; pointer-events: auto;';
    if (el.parentElement !== doc.body) doc.body.appendChild(el);
  };

  const startObserving = () => {
    if (observer || !doc.body) return;
    // PBD adds its column straight under <body>, possibly after we start.
    observer = new MutationObserver(() => {
      const container = doc.getElementById(PBD_BUTTON_CONTAINER_ID);
      const parent = host?.parentElement ?? null;
      const docked = container !== null && parent === container;
      const floating = container === null && parent === doc.body;
      if (!docked && !floating) place();
    });
    observer.observe(doc.body, { childList: true });
  };

  const stopObserving = () => {
    observer?.disconnect();
    observer = null;
  };

  return {
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      if (enabled) {
        place();
        startObserving();
      } else {
        stopObserving();
        host?.remove();
      }
    },
    refresh() {
      applyLabel();
    },
    dispose() {
      enabled = false;
      stopObserving();
      host?.remove();
      host = null;
      button = null;
    },
  };
}

async function openLibrary(): Promise<void> {
  try {
    await sendRequest({ type: 'openLibrary' });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('Extension context invalidated')) {
      showToast(t('toast.reload'), 'error');
    } else {
      showToast(t('libraryButton.error', { message }), 'error');
    }
  }
}
