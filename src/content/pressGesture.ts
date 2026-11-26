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
