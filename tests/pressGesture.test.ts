// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachPressGesture } from '../src/lib/radial/pressGesture';

function firePointer(
  target: Element,
  type: string,
  init: {
    button?: number;
    clientX?: number;
    clientY?: number;
    pointerId?: number;
    shiftKey?: boolean;
  } = {},
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    shiftKey: init.shiftKey ?? false,
  });
  Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
  target.dispatchEvent(ev);
  return ev;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('attachPressGesture', () => {
  function setup(holdMs = 150) {
    const button = document.createElement('button');
    document.body.appendChild(button);
    const onPress = vi.fn();
    const onTap = vi.fn();
    const onOpen = vi.fn();
    const onMove = vi.fn();
    const onRelease = vi.fn();
    const onCancel = vi.fn();
    const detach = attachPressGesture(button, {
      holdMs: () => holdMs,
      onPress,
      onTap,
      onOpen,
      onMove,
      onRelease,
      onCancel,
    });
    return { button, onPress, onTap, onOpen, onMove, onRelease, onCancel, detach };
  }

  it('treats quick release within 8 px as a tap', () => {
    vi.useFakeTimers();
    const { button, onPress, onTap, onOpen, detach } = setup(150);

    firePointer(button, 'pointerdown', { clientX: 100, clientY: 100 });
    expect(onPress).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(100);
    firePointer(button, 'pointermove', { clientX: 104, clientY: 103 });
    firePointer(button, 'pointerup', { clientX: 104, clientY: 103 });

    expect(onTap).toHaveBeenCalledWith({ shiftKey: false });
    expect(onOpen).not.toHaveBeenCalled();
    detach();
  });

  it('passes shiftKey on Shift+tap', () => {
    vi.useFakeTimers();
    const { button, onTap, detach } = setup(150);

    firePointer(button, 'pointerdown', { clientX: 50, clientY: 50, shiftKey: true });
    firePointer(button, 'pointerup', { clientX: 50, clientY: 50, shiftKey: true });

    expect(onTap).toHaveBeenCalledWith({ shiftKey: true });
    detach();
  });

  it('opens on hold timer and forwards subsequent move and release', () => {
    vi.useFakeTimers();
    const { button, onTap, onOpen, onMove, onRelease, detach } = setup(150);

    firePointer(button, 'pointerdown', { clientX: 100, clientY: 100 });
    vi.advanceTimersByTime(150);

    expect(onOpen).toHaveBeenCalledWith({ x: 100, y: 100 });
    firePointer(button, 'pointermove', { clientX: 140, clientY: 100 });
    expect(onMove).toHaveBeenCalledWith({ x: 140, y: 100 });

    firePointer(button, 'pointerup', { clientX: 160, clientY: 100 });
    expect(onRelease).toHaveBeenCalledWith({ x: 160, y: 100 });
    expect(onTap).not.toHaveBeenCalled();
    detach();
  });

  it('opens immediately when dragged past 8 px before holdMs', () => {
    vi.useFakeTimers();
    const { button, onTap, onOpen, onMove, onRelease, detach } = setup(200);

    firePointer(button, 'pointerdown', { clientX: 100, clientY: 100 });
    vi.advanceTimersByTime(20);
    firePointer(button, 'pointermove', { clientX: 112, clientY: 100 });

    expect(onOpen).toHaveBeenCalledWith({ x: 100, y: 100 });
    expect(onMove).toHaveBeenCalledWith({ x: 112, y: 100 });

    // Hold timer should not fire a second open.
    vi.advanceTimersByTime(250);
    expect(onOpen).toHaveBeenCalledTimes(1);

    firePointer(button, 'pointerup', { clientX: 130, clientY: 100 });
    expect(onRelease).toHaveBeenCalledWith({ x: 130, y: 100 });
    expect(onTap).not.toHaveBeenCalled();
    detach();
  });

  it('triggers onTap for keyboard clicks (detail === 0) and swallows pointer clicks (detail > 0)', () => {
    const parent = document.createElement('a');
    const parentClicks = vi.fn();
    parent.addEventListener('click', parentClicks);
    const { button, onTap, detach } = setup();
    parent.appendChild(button);
    document.body.appendChild(parent);

    const pointerClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    button.dispatchEvent(pointerClick);
    expect(pointerClick.defaultPrevented).toBe(true);
    expect(parentClicks).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();

    const keyClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 0,
      shiftKey: true,
    });
    button.dispatchEvent(keyClick);
    expect(keyClick.defaultPrevented).toBe(true);
    expect(parentClicks).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledWith({ shiftKey: true });
    detach();
  });

  it('ignores non-primary mouse buttons', () => {
    vi.useFakeTimers();
    const { button, onPress, onTap, onOpen, detach } = setup(100);

    const ev = firePointer(button, 'pointerdown', { button: 2, clientX: 10, clientY: 10 });
    vi.advanceTimersByTime(200);
    firePointer(button, 'pointerup', { button: 2, clientX: 10, clientY: 10 });

    expect(ev.defaultPrevented).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    detach();
  });

  it('cancels on pointercancel and lostpointercapture', () => {
    vi.useFakeTimers();
    const { button, onOpen, onCancel, onRelease, detach } = setup(100);

    firePointer(button, 'pointerdown', { clientX: 10, clientY: 10 });
    vi.advanceTimersByTime(100);
    expect(onOpen).toHaveBeenCalledTimes(1);

    firePointer(button, 'pointercancel', { clientX: 10, clientY: 10 });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onRelease).not.toHaveBeenCalled();
    detach();
  });
});
