export interface SelectionState {
  selected: Set<string>;
  anchor: string | null;
}

export function createSelection(): SelectionState {
  return { selected: new Set(), anchor: null };
}

export interface ClickSelectOptions {
  shift?: boolean;
  toggle?: boolean;
}

export function clickSelect(
  state: SelectionState,
  orderedKeys: readonly string[],
  key: string,
  opts: ClickSelectOptions = {},
): SelectionState {
  const { shift = false, toggle = false } = opts;

  if (shift) {
    const anchorIdx =
      state.anchor !== null ? orderedKeys.indexOf(state.anchor) : -1;
    const keyIdx = orderedKeys.indexOf(key);

    if (anchorIdx !== -1 && keyIdx !== -1) {
      const lo = Math.min(anchorIdx, keyIdx);
      const hi = Math.max(anchorIdx, keyIdx);
      const next = toggle ? new Set(state.selected) : new Set<string>();
      for (let i = lo; i <= hi; i++) {
        next.add(orderedKeys[i]!);
      }
      return { selected: next, anchor: state.anchor };
    }

    // Fallback when anchor is missing or not in orderedKeys.
    const next = toggle ? new Set(state.selected) : new Set<string>();
    next.add(key);
    return { selected: next, anchor: key };
  }

  if (toggle) {
    const next = new Set(state.selected);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    return { selected: next, anchor: key };
  }

  return { selected: new Set([key]), anchor: key };
}

export function pruneSelection(
  state: SelectionState,
  visibleKeys: Iterable<string>,
): SelectionState {
  const visible =
    visibleKeys instanceof Set ? visibleKeys : new Set(visibleKeys);
  const next = new Set<string>();
  for (const k of state.selected) {
    if (visible.has(k)) next.add(k);
  }
  const anchor =
    state.anchor !== null && visible.has(state.anchor) ? state.anchor : null;
  return { selected: next, anchor };
}

export function marqueeSelect(
  base: SelectionState,
  keysInRect: readonly string[],
  additive: boolean,
): SelectionState {
  if (additive) {
    const next = new Set(base.selected);
    for (let i = 0; i < keysInRect.length; i++) {
      next.add(keysInRect[i]!);
    }
    return {
      selected: next,
      anchor: base.anchor ?? keysInRect[0] ?? null,
    };
  }

  const next = new Set<string>();
  for (let i = 0; i < keysInRect.length; i++) {
    next.add(keysInRect[i]!);
  }
  return {
    selected: next,
    anchor: keysInRect[0] ?? null,
  };
}
