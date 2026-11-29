import { MOVE_THRESHOLD, type Point } from './radialGeometry';

export interface PressGestureOptions {
  holdMs: () => number;
  onPress?: (ev: PointerEvent) => void;
  onTap: (ev: { shiftKey: boolean }) => void;
  onOpen: (point: Point) => void;
  onMove: (point: Point) => void;
  onRelease: (point: Point | null) => void;
  onCancel?: () => void;
}

/**
 * Attaches the shared press-hold / press-drag / tap gesture to a stash button.
 * Returns a detach function that removes all listeners and clears any timer.
 */
export function attachPressGesture(
  button: HTMLElement,
  opts: PressGestureOptions,
): () => void {
  let activePointerId: number | null = null;
  let startPoint: Point = { x: 0, y: 0 };
  let startShiftKey = false;
  let opened = false;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  const reset = () => {
    clearTimer();
    activePointerId = null;
    opened = false;
  };

  const onPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();

    if (activePointerId !== null) {
      clearTimer();
    }

    activePointerId = ev.pointerId;
    startPoint = { x: ev.clientX, y: ev.clientY };
    startShiftKey = ev.shiftKey;
    opened = false;

    try {
      button.setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore synthetic events or environments without pointer capture.
    }

    opts.onPress?.(ev);

    const delay = Math.max(0, opts.holdMs());
    holdTimer = setTimeout(() => {
      holdTimer = null;
      if (activePointerId === null || opened) return;
      opened = true;
      opts.onOpen(startPoint);
    }, delay);
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    const pt: Point = { x: ev.clientX, y: ev.clientY };
    if (!opened) {
      if (Math.hypot(pt.x - startPoint.x, pt.y - startPoint.y) > MOVE_THRESHOLD) {
        clearTimer();
        opened = true;
        opts.onOpen(startPoint);
        opts.onMove(pt);
      }
      return;
    }
    opts.onMove(pt);
  };

  const onPointerUp = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    const wasOpened = opened;
    const shiftKey = ev.shiftKey || startShiftKey;
    reset();
    try {
      button.releasePointerCapture?.(ev.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
    if (!wasOpened) {
      opts.onTap({ shiftKey });
    } else {
      opts.onRelease({ x: ev.clientX, y: ev.clientY });
    }
  };

  const handleCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    const wasOpened = opened;
    reset();
    if (opts.onCancel) {
      opts.onCancel();
    } else if (wasOpened) {
      opts.onRelease(null);
    }
  };

  const onClick = (ev: MouseEvent) => {
    // Always keep clicks from triggering surrounding links (e.g. image viewer).
    ev.preventDefault();
    ev.stopPropagation();
    // Keyboard activation (Enter / Space) fires click with detail === 0.
    if (ev.detail === 0) {
      opts.onTap({ shiftKey: ev.shiftKey });
    }
  };

  const onDragStart = (ev: DragEvent) => {
    ev.preventDefault();
  };

  button.addEventListener('pointerdown', onPointerDown);
  button.addEventListener('pointermove', onPointerMove);
  button.addEventListener('pointerup', onPointerUp);
  button.addEventListener('pointercancel', handleCancel);
  button.addEventListener('lostpointercapture', handleCancel);
  button.addEventListener('click', onClick);
  button.addEventListener('dragstart', onDragStart);

  return () => {
    reset();
    button.removeEventListener('pointerdown', onPointerDown);
    button.removeEventListener('pointermove', onPointerMove);
    button.removeEventListener('pointerup', onPointerUp);
    button.removeEventListener('pointercancel', handleCancel);
    button.removeEventListener('lostpointercapture', handleCancel);
    button.removeEventListener('click', onClick);
    button.removeEventListener('dragstart', onDragStart);
  };
}

export interface DelegatedPressGestureOptions<T> {
  resolve: (target: Element | null) => T | null;
  holdMs: () => number;
  onPress?: (hit: T, ev: PointerEvent) => void;
  onOpen: (point: Point) => void;
  onMove: (point: Point) => void;
  onRelease: (point: Point | null) => void;
  onCancel?: () => void;
}

/**
 * Pass-through delegated press-hold / press-drag gesture on a document.
 * Does not modify target DOM or cancel/stop pointerdown; short presses pass
 * through untouched, and after opening it swallows the next click that follows
 * release.
 */
export function attachDelegatedPressGesture<T>(
  doc: Document,
  opts: DelegatedPressGestureOptions<T>,
): () => void {
  let activePointerId: number | null = null;
  let startPoint: Point = { x: 0, y: 0 };
  let opened = false;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let swallowTimer: ReturnType<typeof setTimeout> | null = null;
  let swallowListener: ((ev: MouseEvent) => void) | null = null;

  const clearTimer = () => {
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  const clearSwallow = () => {
    if (swallowTimer !== null) {
      clearTimeout(swallowTimer);
      swallowTimer = null;
    }
    if (swallowListener !== null) {
      doc.removeEventListener('click', swallowListener, true);
      swallowListener = null;
    }
  };

  const detachActive = () => {
    doc.removeEventListener('pointermove', onPointerMove, true);
    doc.removeEventListener('pointerup', onPointerUp, true);
    doc.removeEventListener('pointercancel', onPointerCancel, true);
  };

  const reset = () => {
    clearTimer();
    detachActive();
    activePointerId = null;
    opened = false;
  };

  const swallowNextClick = () => {
    clearSwallow();
    swallowListener = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      clearSwallow();
    };
    doc.addEventListener('click', swallowListener, true);
    swallowTimer = setTimeout(clearSwallow, 0);
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    const pt: Point = { x: ev.clientX, y: ev.clientY };
    if (!opened) {
      if (Math.hypot(pt.x - startPoint.x, pt.y - startPoint.y) > MOVE_THRESHOLD) {
        clearTimer();
        opened = true;
        opts.onOpen(startPoint);
        opts.onMove(pt);
      }
      return;
    }
    opts.onMove(pt);
  };

  const onPointerUp = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    const wasOpened = opened;
    reset();
    if (!wasOpened) {
      opts.onCancel?.();
      return;
    }
    swallowNextClick();
    opts.onRelease({ x: ev.clientX, y: ev.clientY });
  };

  const onPointerCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    const wasOpened = opened;
    reset();
    if (opts.onCancel) {
      opts.onCancel();
    } else if (wasOpened) {
      opts.onRelease(null);
    }
  };

  const onPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const target = ev.target instanceof Element ? ev.target : null;
    const hit = opts.resolve(target);
    if (!hit) return;

    if (activePointerId !== null) {
      reset();
      opts.onCancel?.();
    }

    activePointerId = ev.pointerId;
    startPoint = { x: ev.clientX, y: ev.clientY };
    opened = false;

    doc.addEventListener('pointermove', onPointerMove, true);
    doc.addEventListener('pointerup', onPointerUp, true);
    doc.addEventListener('pointercancel', onPointerCancel, true);

    // Capture keeps the release reachable outside the window. It changes no
    // DOM, and a short tap still ends in a click on the same element.
    try {
      target?.setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore synthetic events or environments without pointer capture.
    }

    opts.onPress?.(hit, ev);

    const delay = Math.max(0, opts.holdMs());
    holdTimer = setTimeout(() => {
      holdTimer = null;
      if (activePointerId === null || opened) return;
      opened = true;
      opts.onOpen(startPoint);
    }, delay);
  };

  doc.addEventListener('pointerdown', onPointerDown, true);

  return () => {
    const hadActive = activePointerId !== null;
    reset();
    clearSwallow();
    doc.removeEventListener('pointerdown', onPointerDown, true);
    if (hadActive) opts.onCancel?.();
  };
}
