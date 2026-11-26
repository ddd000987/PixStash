// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  conflictsWithPbd,
  hotkeyFromEvent,
  isTypingTarget,
  matchesHotkey,
  parseHotkey,
  PBD_KEYS,
} from '../src/lib/hotkey';

describe('parseHotkey', () => {
  it('parses letters, digits, and modifiers case-insensitively', () => {
    expect(parseHotkey('S')).toEqual({
      code: 'KeyS',
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
    });
    expect(parseHotkey('Shift+S')).toEqual({
      code: 'KeyS',
      shift: true,
      ctrl: false,
      alt: false,
      meta: false,
    });
    expect(parseHotkey('ctrl+alt+meta+shift+9')).toEqual({
      code: 'Digit9',
      shift: true,
      ctrl: true,
      alt: true,
      meta: true,
    });
  });

  it('rejects invalid hotkeys', () => {
    expect(parseHotkey('')).toBeNull();
    expect(parseHotkey('Shift+')).toBeNull();
    expect(parseHotkey('Unknown+S')).toBeNull();
    expect(parseHotkey('Shift+Shift+S')).toBeNull();
    expect(parseHotkey('Enter')).toBeNull();
  });
});

describe('matchesHotkey', () => {
  const baseEvent = {
    code: 'KeyS',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  };

  it('matches exact modifiers only', () => {
    expect(matchesHotkey(baseEvent, 'S')).toBe(true);
    expect(matchesHotkey(baseEvent, 'Shift+S')).toBe(false);
    expect(matchesHotkey({ ...baseEvent, shiftKey: true }, 'S')).toBe(false);
    expect(matchesHotkey({ ...baseEvent, shiftKey: true }, 'Shift+S')).toBe(
      true,
    );
    expect(matchesHotkey({ ...baseEvent, ctrlKey: true }, 'S')).toBe(false);
  });

  it('returns false for invalid hotkey strings', () => {
    expect(matchesHotkey(baseEvent, 'Bad+Key')).toBe(false);
  });
});

describe('isTypingTarget', () => {
  it('detects form inputs and contenteditable elements', () => {
    expect(isTypingTarget(null)).toBe(false);

    const div = document.createElement('div');
    expect(isTypingTarget(div)).toBe(false);

    const input = document.createElement('input');
    expect(isTypingTarget(input)).toBe(true);

    const textarea = document.createElement('textarea');
    expect(isTypingTarget(textarea)).toBe(true);

    const select = document.createElement('select');
    expect(isTypingTarget(select)).toBe(true);

    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    editable.appendChild(child);
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(child)).toBe(true);

    const nonEditable = document.createElement('div');
    nonEditable.setAttribute('contenteditable', 'false');
    expect(isTypingTarget(nonEditable)).toBe(false);
  });
});

describe('hotkeyFromEvent', () => {
  const base = {
    code: 'KeyS',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  };

  it('formats letters, digits, and modifiers in canonical order', () => {
    expect(hotkeyFromEvent(base)).toBe('S');
    expect(hotkeyFromEvent({ ...base, code: 'Digit5' })).toBe('5');
    expect(
      hotkeyFromEvent({
        code: 'KeyS',
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
        metaKey: true,
      }),
    ).toBe('Ctrl+Alt+Shift+Meta+S');
    expect(hotkeyFromEvent({ ...base, shiftKey: true, ctrlKey: true })).toBe(
      'Ctrl+Shift+S',
    );
  });

  it('round-trips with parseHotkey and matchesHotkey', () => {
    const events = [
      { code: 'KeyA', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
      { code: 'KeyZ', ctrlKey: true, altKey: false, shiftKey: true, metaKey: false },
      { code: 'Digit0', ctrlKey: false, altKey: true, shiftKey: false, metaKey: true },
    ];
    for (const ev of events) {
      const hk = hotkeyFromEvent(ev);
      expect(hk).not.toBeNull();
      expect(parseHotkey(hk!)).not.toBeNull();
      expect(matchesHotkey(ev, hk!)).toBe(true);
    }
  });

  it('returns null for unsupported keys', () => {
    expect(hotkeyFromEvent({ ...base, code: 'Escape' })).toBeNull();
    expect(hotkeyFromEvent({ ...base, code: 'ShiftLeft' })).toBeNull();
    expect(hotkeyFromEvent({ ...base, code: 'Space' })).toBeNull();
    expect(hotkeyFromEvent({ ...base, code: 'F1' })).toBeNull();
    expect(hotkeyFromEvent({ ...base, code: 'Numpad1' })).toBeNull();
  });
});

describe('conflictsWithPbd', () => {
  it('flags bare PBD keys and ignores modified or other keys', () => {
    for (const key of PBD_KEYS) {
      expect(conflictsWithPbd(key)).toBe(true);
      expect(conflictsWithPbd(key.toLowerCase())).toBe(true);
      expect(conflictsWithPbd(`Shift+${key}`)).toBe(false);
      expect(conflictsWithPbd(`Ctrl+${key}`)).toBe(false);
    }
    expect(conflictsWithPbd('S')).toBe(false);
    expect(conflictsWithPbd('1')).toBe(false);
    expect(conflictsWithPbd('invalid')).toBe(false);
  });
});
