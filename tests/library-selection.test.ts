import { describe, expect, it } from 'vitest';
import {
  clickSelect,
  createSelection,
  marqueeSelect,
  pruneSelection,
} from '../src/lib/library/selection';

describe('selection', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];

  it('handles plain click, toggle, shift range, and shift+toggle', () => {
    let s = createSelection();

    // Plain click
    s = clickSelect(s, keys, 'b');
    expect([...s.selected]).toEqual(['b']);
    expect(s.anchor).toBe('b');

    // Shift-click replaces with range b..d, keeps anchor b
    s = clickSelect(s, keys, 'd', { shift: true });
    expect([...s.selected]).toEqual(['b', 'c', 'd']);
    expect(s.anchor).toBe('b');

    // Shift-click backwards b..a replaces with a..b
    s = clickSelect(s, keys, 'a', { shift: true });
    expect([...s.selected]).toEqual(['a', 'b']);
    expect(s.anchor).toBe('b');

    // Toggle adds e and moves anchor to e
    s = clickSelect(s, keys, 'e', { toggle: true });
    expect([...s.selected].sort()).toEqual(['a', 'b', 'e']);
    expect(s.anchor).toBe('e');

    // Toggle removes b
    s = clickSelect(s, keys, 'b', { toggle: true });
    expect([...s.selected].sort()).toEqual(['a', 'e']);
    expect(s.anchor).toBe('b');

    // Shift+toggle adds range b..d without clearing existing 'a' and 'e'
    s = clickSelect(s, keys, 'd', { shift: true, toggle: true });
    expect([...s.selected].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('prunes selection and anchor against visible keys', () => {
    const s = { selected: new Set(['a', 'b', 'd']), anchor: 'd' };
    const pruned = pruneSelection(s, ['a', 'c']);
    expect([...pruned.selected]).toEqual(['a']);
    expect(pruned.anchor).toBeNull();
  });

  it('supports replace and additive marquee selection', () => {
    const base = { selected: new Set(['a']), anchor: 'a' };

    const replaced = marqueeSelect(base, ['c', 'd'], false);
    expect([...replaced.selected]).toEqual(['c', 'd']);
    expect(replaced.anchor).toBe('c');

    const added = marqueeSelect(base, ['c', 'd'], true);
    expect([...added.selected].sort()).toEqual(['a', 'c', 'd']);
    expect(added.anchor).toBe('a');
  });
});
