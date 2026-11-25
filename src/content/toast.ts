export type ToastKind = 'success' | 'info' | 'error';

const MAX_VISIBLE_TOASTS = 3;
const AUTO_HIDE_MS = 3000;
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
  max-width: min(440px, 90vw);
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

@media (prefers-color-scheme: dark) {
  .toast {
    color: #f3f4f6;
    background: #1f2937;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
  }
}
`;

function ensureContainer(): HTMLDivElement {
  if (containerEl && containerEl.isConnected) {
    return containerEl;
  }

  const host = document.createElement('div');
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

export function showToast(message: string, kind: ToastKind = 'info'): void {
  const container = ensureContainer();

  while (container.childElementCount >= MAX_VISIBLE_TOASTS) {
    container.firstElementChild?.remove();
  }

  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  container.appendChild(el);

  window.setTimeout(() => {
    el.classList.add('leaving');
    window.setTimeout(() => {
      el.remove();
    }, FADE_OUT_MS);
  }, AUTO_HIDE_MS);
}
