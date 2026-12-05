import { useCallback, useRef } from 'react';

const DEFAULT_DELAY_MS = 500;
/** Finger movement beyond this many pixels means the user is scrolling, not pressing. */
const MOVE_TOLERANCE_PX = 10;

/**
 * Calls `onLongPress` when the pointer stays down on the element for `delay` ms.
 * Scrolling or lifting the finger earlier cancels it. The click that follows a long
 * press is swallowed, so a long press on a link or button does not also activate it.
 */
export function useLongPress(onLongPress: () => void, delay = DEFAULT_DELAY_MS) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const pointerType = useRef<string>('mouse');

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    start.current = null;
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    pointerType.current = e.pointerType;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    fired.current = false;
    start.current = { x: e.clientX, y: e.clientY };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      fired.current = true;
      start.current = null;
      navigator.vibrate?.(15);
      onLongPress();
    }, delay);
  }, [onLongPress, delay]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    const dy = e.clientY - start.current.y;
    if (Math.hypot(dx, dy) > MOVE_TOLERANCE_PX) cancel();
  }, [cancel]);

  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (!fired.current) return;
    fired.current = false;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    // Touch browsers open a context menu on long press; the long press replaces it.
    // A mouse right-click keeps its normal menu (e.g. "Open in new tab" on Play).
    if (pointerType.current !== 'mouse') e.preventDefault();
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClickCapture,
    onContextMenu,
  };
}
