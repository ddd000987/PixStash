import { t } from '../lib/i18n';
import type { StashStateStore } from './markers';
import { watchPbdPreview, type PbdPreview } from './pbd';

const BADGE_OFFSET_PX = 8;

const BADGE_STYLES = `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.badge {
  display: inline-block;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  color: #ffffff;
  background: rgba(0, 150, 250, 0.92);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  white-space: nowrap;
}
`;

export interface PbdBadgeController {
  setEnabled: (enabled: boolean) => void;
  refresh: () => void;
  dispose: () => void;
}

export function createPbdBadge(
  store: StashStateStore,
  doc: Document = document,
): PbdBadgeController {
  let enabled = false;
  let currentPreview: PbdPreview | null = null;
  let host: HTMLDivElement | null = null;
  let badgeEl: HTMLSpanElement | null = null;
  let visible = false;
  let unwatchPbd: (() => void) | null = null;
  let unsubStore: (() => void) | null = null;

  const view = doc.defaultView ?? window;

  const ensureHost = () => {
    if (host && host.isConnected && badgeEl) return;
    host = doc.createElement('div');
    host.setAttribute('data-pixstash-host', '');
    host.setAttribute('data-pixstash-badge-host', '');
    host.style.display = 'none';
    const shadow = host.attachShadow({ mode: 'closed' });

    const style = doc.createElement('style');
    style.textContent = BADGE_STYLES;
    shadow.appendChild(style);

    badgeEl = doc.createElement('span');
    badgeEl.className = 'badge';
    shadow.appendChild(badgeEl);

    doc.documentElement.appendChild(host);
  };

  const updatePosition = () => {
    if (!visible || !host || !currentPreview || !currentPreview.wrap.isConnected) {
      return;
    }
    const rect = currentPreview.wrap.getBoundingClientRect();
    host.style.left = `${Math.round(rect.left + BADGE_OFFSET_PX)}px`;
    host.style.top = `${Math.round(rect.top + BADGE_OFFSET_PX)}px`;
  };

  const onViewportChange = () => {
    updatePosition();
  };

  const hide = () => {
    if (!visible) return;
    visible = false;
    if (host) {
      host.style.display = 'none';
    }
    view.removeEventListener('scroll', onViewportChange, true);
    view.removeEventListener('resize', onViewportChange);
  };

  const render = () => {
    if (!enabled || !currentPreview || !currentPreview.wrap.isConnected) {
      hide();
      return;
    }

    const state = store.get(currentPreview.illustId);
    if (state === undefined) {
      store.request([currentPreview.illustId]);
      hide();
      return;
    }

    let text: string | null = null;
    if (state && state.pages.includes(currentPreview.page)) {
      text = t('pbd.imageStashed');
    } else if (state && state.work) {
      text = t('pbd.workStashed');
    }

    if (!text) {
      hide();
      return;
    }

    ensureHost();
    if (!host || !badgeEl) return;
    badgeEl.textContent = text;
    host.style.display = '';

    if (!visible) {
      visible = true;
      view.addEventListener('scroll', onViewportChange, {
        capture: true,
        passive: true,
      });
      view.addEventListener('resize', onViewportChange, { passive: true });
    }
    updatePosition();
  };

  const start = () => {
    if (!unsubStore) {
      unsubStore = store.subscribe(render);
    }
    if (!unwatchPbd) {
      unwatchPbd = watchPbdPreview((preview) => {
        currentPreview = preview;
        render();
      }, doc);
    }
    render();
  };

  const stop = () => {
    hide();
    unwatchPbd?.();
    unwatchPbd = null;
    unsubStore?.();
    unsubStore = null;
    currentPreview = null;
    host?.remove();
    host = null;
    badgeEl = null;
  };

  return {
    setEnabled(next: boolean) {
      if (next === enabled) return;
      enabled = next;
      if (enabled) {
        start();
      } else {
        stop();
      }
    },
    refresh() {
      render();
    },
    dispose() {
      enabled = false;
      stop();
    },
  };
}
