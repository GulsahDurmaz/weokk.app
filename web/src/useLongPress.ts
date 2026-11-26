import { useEffect, useRef } from 'react';
import type { MouseEvent } from 'react';

const LONG_PRESS_MS = 500;

/**
 * Handlers for an element that does one thing on a tap and another when held.
 * Spread the result onto a button.
 */
export function useLongPress(onLongPress: () => void, onTap?: () => void) {
  const timer = useRef(0);
  const held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, []);

  return {
    onPointerDown: () => {
      held.current = false;
      cancel();
      timer.current = window.setTimeout(() => {
        held.current = true;
        onLongPress();
      }, LONG_PRESS_MS);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent) => event.preventDefault(),
    // The click that ends a long press is not a tap.
    onClick: () => {
      if (!held.current) onTap?.();
      held.current = false;
    },
  };
}
