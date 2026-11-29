export type ToastKind = 'success' | 'info' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  actions?: ToastAction[];
  durationMs?: number;
}

export interface ToastHandle {
  dismiss: () => void;
}

const MAX_VISIBLE_TOASTS = 3;
const DEFAULT_DURATION_MS = 3000;
const ACTION_DURATION_MS = 5000;
const FADE_OUT_MS = 200;

let containerEl: HTMLDivElement | null = null;

const TOAST_STYLES = `
:host {
  all: initial;
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: 2147483647;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.toast {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(520px, 92vw);
  padding: 10px 16px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.4;
  color: #1a1a1a;
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.12);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
  opacity: 1;
  transform: translateY(0);
  transition: opacity ${FADE_OUT_MS}ms ease, transform ${FADE_OUT_MS}ms ease;
  word-break: break-word;
  pointer-events: none;
}

.toast.interactive {
  pointer-events: auto;
}

.toast.success {
  border-left: 4px solid #16a34a;
}

.toast.info {
  border-left: 4px solid #2563eb;
}

.toast.error {
  border-left: 4px solid #dc2626;
}

.toast.leaving {
  opacity: 0;
  transform: translateY(6px);
}

.message {
  flex: 1 1 auto;
  min-width: 0;
}

.actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.action-btn {
  all: unset;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 600;
  color: #2563eb;
  background: rgba(37, 99, 235, 0.08);
  white-space: nowrap;
}

.action-btn:hover {
  background: rgba(37, 99, 235, 0.16);
}

.action-btn:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: 1px;
}

@media (prefers-color-scheme: dark) {
  .toast {
    color: #f3f4f6;
    background: #1f2937;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
  }

  .action-btn {
    color: #93c5fd;
    background: rgba(147, 197, 253, 0.14);
  }

  .action-btn:hover {
    background: rgba(147, 197, 253, 0.24);
  }
}
`;

function ensureContainer(): HTMLDivElement {
  if (containerEl && containerEl.isConnected) {
    return containerEl;
  }

  const host = document.createElement('div');
  host.setAttribute('data-pixstash-host', '');
  host.setAttribute('data-pixstash-toast-host', '');
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = TOAST_STYLES;
  shadow.appendChild(style);

  const stack = document.createElement('div');
  stack.className = 'stack';
  stack.setAttribute('role', 'status');
  stack.setAttribute('aria-live', 'polite');
  shadow.appendChild(stack);

  document.documentElement.appendChild(host);
  containerEl = stack;
  return stack;
}

export function showToast(
  message: string,
  kind: ToastKind = 'info',
  opts: ToastOptions = {},
): ToastHandle {
  const container = ensureContainer();

  while (container.childElementCount >= MAX_VISIBLE_TOASTS) {
    container.firstElementChild?.remove();
  }

  const actions = opts.actions ?? [];
  const hasActions = actions.length > 0;
  const durationMs =
    opts.durationMs ?? (hasActions ? ACTION_DURATION_MS : DEFAULT_DURATION_MS);

  const el = document.createElement('div');
  el.className = hasActions ? `toast ${kind} interactive` : `toast ${kind}`;

  const msgEl = document.createElement('span');
  msgEl.className = 'message';
  msgEl.textContent = message;
  el.appendChild(msgEl);

  let dismissed = false;
  let hideTimer: number | null = null;
  let removeTimer: number | null = null;
  let remainingMs = durationMs;
  let timerStartedAt = 0;

  const clearTimers = () => {
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (removeTimer !== null) {
      window.clearTimeout(removeTimer);
      removeTimer = null;
    }
  };

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    clearTimers();
    el.classList.add('leaving');
    removeTimer = window.setTimeout(() => {
      el.remove();
    }, FADE_OUT_MS);
  };

  const startTimer = () => {
    if (dismissed) return;
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    timerStartedAt = Date.now();
    hideTimer = window.setTimeout(() => {
      hideTimer = null;
      dismiss();
    }, Math.max(0, remainingMs));
  };

  const pauseTimer = () => {
    if (dismissed || hideTimer === null) return;
    window.clearTimeout(hideTimer);
    hideTimer = null;
    remainingMs = Math.max(0, remainingMs - (Date.now() - timerStartedAt));
  };

  if (hasActions) {
    const actionsEl = document.createElement('div');
    actionsEl.className = 'actions';
    for (const action of actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'action-btn';
      btn.textContent = action.label;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        dismiss();
        action.onClick();
      });
      actionsEl.appendChild(btn);
    }
    el.appendChild(actionsEl);

    el.addEventListener('mouseenter', pauseTimer);
    el.addEventListener('mouseleave', startTimer);
  }

  container.appendChild(el);
  startTimer();

  return { dismiss };
}
