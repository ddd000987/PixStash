// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  isTypingTarget,
  matchesHotkey,
  parseHotkey,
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
