'use client';

import { useEffect, useRef, type RefObject } from 'react';

/* Taps on these never count, so buttons, links, the composer and open sheets keep working normally. */
const CONTROLS = 'button, a, input, textarea, select, label, form, [role="dialog"], [data-no-double-tap]';
const WINDOW_MS = 320;
const SLOP_PX = 40;
/* After a double tap, single taps this close together keep liking. */
const STREAK_MS = 700;

/* Calls `onDoubleTap` with the tap position (relative to `target`) when the stage is tapped or clicked twice in quick
   succession in about the same place, and again for each quick tap that follows. Pointer events cover mouse, touch and pen alike. */
export function useDoubleTap(target: RefObject<HTMLElement | null>, onDoubleTap: (point: { x: number; y: number }) => void, enabled = true) {
  const callback = useRef(onDoubleTap);
  useEffect(() => { callback.current = onDoubleTap; }, [onDoubleTap]);

  useEffect(() => {
    const element = target.current;
    if (!element || !enabled) return;
    let last: { time: number; x: number; y: number } | null = null;
    let liked = -Infinity;
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (event.target instanceof Element && event.target.closest(CONTROLS)) { last = null; return; }
      const rect = element.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (event.timeStamp - liked <= STREAK_MS) {
        liked = event.timeStamp;
        callback.current(point);
        return;
      }
      if (last && event.timeStamp - last.time <= WINDOW_MS && Math.hypot(point.x - last.x, point.y - last.y) <= SLOP_PX) {
        last = null;
        liked = event.timeStamp;
        callback.current(point);
        return;
      }
      last = { time: event.timeStamp, ...point };
    };
    element.addEventListener('pointerup', onPointerUp);
    return () => element.removeEventListener('pointerup', onPointerUp);
  }, [enabled, target]);
}
