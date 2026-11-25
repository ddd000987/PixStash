export interface ParsedHotkey {
  code: string;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
}

export type KeyEventLike = Pick<
  KeyboardEvent,
  'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'
>;

export function parseHotkey(hotkey: string): ParsedHotkey | null {
  const trimmed = hotkey.trim();
  if (!trimmed) return null;

  const parts = trimmed.split('+').map((p) => p.trim());
  if (parts.some((p) => p.length === 0)) return null;

  const keyPart = parts.pop();
  if (!keyPart) return null;

  let code: string;
  if (/^[A-Za-z]$/.test(keyPart)) {
    code = `Key${keyPart.toUpperCase()}`;
  } else if (/^[0-9]$/.test(keyPart)) {
    code = `Digit${keyPart}`;
  } else {
    return null;
  }

  let shift = false;
  let ctrl = false;
  let alt = false;
  let meta = false;

  for (const mod of parts) {
    switch (mod.toLowerCase()) {
      case 'shift':
        if (shift) return null;
        shift = true;
        break;
      case 'ctrl':
        if (ctrl) return null;
        ctrl = true;
        break;
      case 'alt':
        if (alt) return null;
        alt = true;
        break;
      case 'meta':
        if (meta) return null;
        meta = true;
        break;
      default:
        return null;
    }
  }

  return { code, shift, ctrl, alt, meta };
}

export function matchesHotkey(ev: KeyEventLike, hotkey: string): boolean {
  const parsed = parseHotkey(hotkey);
  if (!parsed) return false;
  return (
    ev.code === parsed.code &&
    ev.shiftKey === parsed.shift &&
    ev.ctrlKey === parsed.ctrl &&
    ev.altKey === parsed.alt &&
    ev.metaKey === parsed.meta
  );
}

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  if (TYPING_TAGS.has(el.tagName)) return true;

  let cur: Element | null = el;
  while (cur) {
    if ((cur as HTMLElement).isContentEditable === true) return true;
    const attr = cur.getAttribute('contenteditable');
    if (attr !== null && attr.toLowerCase() !== 'false') return true;
    cur = cur.parentElement;
  }
  return false;
}
