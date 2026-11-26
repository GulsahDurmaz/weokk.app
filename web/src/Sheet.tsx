import { useEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

/** Dragging the sheet down further than this closes it. */
const CLOSE_AFTER_PX = 80;

/**
 * The bottom sheet used across the app (designs 13, 23, 30). Closes by tapping outside,
 * by swiping it down from its handle, or with Escape.
 */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const grab = {
    onPointerDown: (event: PointerEvent) => {
      start.current = event.clientY;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent) => {
      if (start.current !== null) setDrag(Math.max(0, event.clientY - start.current));
    },
    onPointerUp: () => {
      start.current = null;
      if (drag > CLOSE_AFTER_PX) onClose();
      else setDrag(0);
    },
    onPointerCancel: () => {
      start.current = null;
      setDrag(0);
    },
  };

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div
        className="sheet"
        role="dialog"
        aria-label={label}
        style={{ transform: `translateY(${drag}px)`, transition: drag ? 'none' : 'transform 0.2s ease' }}
      >
        <div className="sheet-grab" {...grab}>
          <span className="sheet-handle" aria-hidden="true" />
        </div>
        {children}
      </div>
    </>
  );
}
