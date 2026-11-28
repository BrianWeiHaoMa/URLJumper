// Keyboard and wheel navigation helpers for the popup search list (F13, G3, G5): background-tab modifier
// detection, PageUp/PageDown key classification, and a non-passive wheel listener over `.rows-area` (and `.cue`
// while `.view` is unscrolled) that prevents native `.view` double-scroll while the virtual window can move,
// chains to `.view` at the ends, and resets leftover wheel distance on query edits or direction reversals.
import { useEffect, useRef, type RefObject } from 'react';
import { outsideWindow, WINDOW_ROWS, type ListState } from './list-state';

/** Pixels of wheel movement that move the virtual window by one row. */
export const WHEEL_ROW_PIXELS = 40;

/** Whether a keyboard or click event asks for an inactive background tab (G5: Ctrl or ⌘, without Alt). */
export function isBackgroundModifier(event: Pick<KeyboardEvent | MouseEvent, 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey;
}

/** PageDown (1), PageUp (-1), or another key (0). */
export function isPageKey(key: string): 1 | -1 | 0 {
  if (key === 'PageDown') return 1;
  if (key === 'PageUp') return -1;
  return 0;
}

/** Normalizes a wheel event's vertical delta into pixels for `WHEEL_ROW_PIXELS` stepping. */
export function wheelDeltaPixels(event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>): number {
  const pixels = event.deltaMode === 0 ? event.deltaY : event.deltaY * WHEEL_ROW_PIXELS;
  return event.deltaMode === 2 ? pixels * WINDOW_ROWS : pixels;
}

/** Whether the virtual seven-row window can move further in `deltaPixels`'s direction. */
export function canWheelWindow(list: ListState, deltaPixels: number): boolean {
  if (deltaPixels === 0) return false;
  const { above, below } = outsideWindow(list);
  return deltaPixels > 0 ? below > 0 : above > 0;
}

/**
 * Advances the wheel pixel accumulator by `deltaPixels`, resetting any leftover distance when the user reverses
 * direction so trackpad reversals respond immediately.
 */
export function stepWheelAccumulator(pending: number, deltaPixels: number): { pending: number; rows: number } {
  if (deltaPixels === 0) return { pending, rows: 0 };
  const base = pending !== 0 && Math.sign(deltaPixels) !== Math.sign(pending) ? 0 : pending;
  const total = base + deltaPixels;
  const rows = Math.trunc(total / WHEEL_ROW_PIXELS);
  return { pending: total - rows * WHEEL_ROW_PIXELS, rows };
}

interface ListWheelOptions {
  view: RefObject<HTMLDivElement | null>;
  list: ListState;
  typed: string;
  active: boolean;
  onScroll(rows: number): void;
}

/**
 * Attaches a non-passive wheel listener to `.view` while search is active: drives the virtual window over
 * `.rows-area` (and over `.cue` while `.view.scrollTop === 0`), preventing native `.view` scroll only while the
 * virtual window can move in `deltaY`'s direction and chaining to `.view` at the ends.
 */
export function useListWheel({ view, list, typed, active, onScroll }: ListWheelOptions): void {
  const wheel = useRef(0);
  const latest = useRef({ list, onScroll });
  latest.current = { list, onScroll };

  useEffect(() => {
    wheel.current = 0;
  }, [typed]);

  useEffect(() => {
    const area = view.current;
    if (!active || area === null) return;
    const listener = (event: WheelEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target === null) return;
      const overRows = target.closest('.rows-area') !== null;
      const overUnscrolledCue = area.scrollTop === 0 && target.closest('.cue') !== null;
      if (!overRows && !overUnscrolledCue) return;

      const deltaPixels = wheelDeltaPixels(event);
      if (deltaPixels === 0) return;
      if (!canWheelWindow(latest.current.list, deltaPixels)) {
        wheel.current = 0;
        return;
      }
      event.preventDefault();
      const next = stepWheelAccumulator(wheel.current, deltaPixels);
      wheel.current = next.pending;
      if (next.rows !== 0) latest.current.onScroll(next.rows);
    };
    area.addEventListener('wheel', listener, { passive: false });
    return () => area.removeEventListener('wheel', listener);
  }, [view, active]);
}
