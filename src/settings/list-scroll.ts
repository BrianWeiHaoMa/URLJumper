// List view scroll retention, sticky clearance, and off-screen-safe focus keeping (G15, G16, G31, G32):
// pure line-return and viewport-visibility math plus DOM helpers that work identically in `.popup .view`
// and on `options.html` (`window` scroll).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from 'react';
import { splitLines } from '../document/lines';
import { offersUndo, type Confirmed } from '../line-changes/outcomes';
import type { ListEntry, Place } from './list-view';

/** State captured when leaving `ListView` via *Fix line N in text*. */
export interface ListReturnTarget {
  line: number;
  beforeDocument: string;
  scrollOffset: number;
}

/** One-shot host request to restore/reveal a repaired line on accepted return to `ListView`. */
export interface ListReturnRequest extends ListReturnTarget {
  id: number;
}

export interface ViewportRect {
  top: number;
  bottom: number;
  height: number;
}

/**
 * Shared host hook owning the one-shot *Fix line N in text* return lifecycle (G16, G31):
 * preserved across declined Stay prompts, published once on accepted return to List,
 * cleared on leaving to any other view or once consumed by `ListView`.
 */
export function useListReturn() {
  const nextId = useRef(0);
  const pending = useRef<ListReturnRequest | null>(null);
  const [listReturn, setListReturn] = useState<ListReturnRequest>();
  const stage = useCallback((target: ListReturnTarget | undefined) => {
    if (target !== undefined) {
      nextId.current += 1;
      pending.current = { ...target, id: nextId.current };
    } else {
      pending.current = null;
    }
    setListReturn(undefined);
  }, []);
  const onAcceptedView = useCallback((isList: boolean) => {
    if (isList) {
      setListReturn(pending.current ?? undefined);
      pending.current = null;
    } else {
      pending.current = null;
      setListReturn(undefined);
    }
  }, []);
  const consume = useCallback((id: number) => {
    setListReturn((current) => (current?.id === id ? undefined : current));
  }, []);
  return { listReturn, stage, onAcceptedView, consume };
}

/**
 * Finds the 1-based line number of a repaired line after editing in Text view:
 * 1. If the lines before `line` are unchanged from the start of the document (e.g. in-place fix or edits/appends below), keeps `line`.
 * 2. Otherwise matches the context lines immediately preceding `line` (or following line 1) in `afterDocument` nearest the shifted position.
 * 3. Falls back to clamping `line + (afterLineCount - beforeLineCount)` into `[1, afterLineCount]`.
 */
export function resolveReturnLine(target: { line: number; beforeDocument: string }, afterDocument: string): number {
  const before = splitLines(target.beforeDocument).map((l) => l.text);
  const after = splitLines(afterDocument).map((l) => l.text);
  const afterCount = after.length;
  if (afterCount <= 0) return 1;
  const line = Math.max(1, target.line);

  // Fast path: every line above `line` is still in the exact same position (in-place fix or appends/edits below).
  const aboveCount = Math.min(line - 1, before.length);
  if (aboveCount > 0 && aboveCount <= afterCount && before.slice(0, aboveCount).every((text, i) => after[i] === text)) {
    return Math.min(afterCount, line);
  }

  const delta = afterCount - before.length;
  const expectedIndex = Math.max(0, Math.min(afterCount - 1, line - 1 + delta));

  // Match up to 3 lines immediately preceding `line` (handles prepends/deletes above even when edits below cancel delta).
  if (aboveCount > 0) {
    for (let windowSize = Math.min(3, aboveCount); windowSize >= 1; windowSize -= 1) {
      const needle = before.slice(aboveCount - windowSize, aboveCount);
      let best = -1;
      let bestDist = Infinity;
      for (let i = 0; i + windowSize <= afterCount; i += 1) {
        let match = true;
        for (let j = 0; j < windowSize; j += 1) {
          if (after[i + j] !== needle[j]) {
            match = false;
            break;
          }
        }
        if (match) {
          const candidateIndex = i + windowSize;
          const dist = Math.abs(candidateIndex - expectedIndex);
          if (dist < bestDist) {
            bestDist = dist;
            best = candidateIndex;
          }
        }
      }
      if (best !== -1) return Math.max(1, Math.min(afterCount, best + 1));
    }
  } else if (before.length > 1) {
    // Line 1 was repaired and lines may have been prepended above it: match lines immediately after line 1.
    const windowSize = Math.min(3, before.length - 1);
    const needle = before.slice(1, 1 + windowSize);
    for (let i = 1; i + windowSize <= afterCount; i += 1) {
      if (needle.every((text, j) => after[i + j] === text)) {
        return Math.max(1, Math.min(afterCount, i));
      }
    }
  }

  return Math.max(1, Math.min(afterCount, line + delta));
}

/** Whether `rect` intersects the visible vertical viewport `[viewport.top, viewport.bottom]`. */
export function isRectInViewport(rect: ViewportRect, viewport: { top: number; bottom: number }): boolean {
  return rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom;
}

/**
 * Picks the first control fully inside `[viewport.top, viewport.bottom]`, else the first intersecting it,
 * else -1 when no control is visible.
 */
export function pickVisibleControlIndex(rects: readonly ViewportRect[], viewport: { top: number; bottom: number }): number {
  let intersecting = -1;
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects[i]!;
    if (rect.height <= 0) continue;
    if (rect.top >= viewport.top && rect.bottom <= viewport.bottom) return i;
    if (intersecting === -1 && isRectInViewport(rect, viewport)) intersecting = i;
  }
  return intersecting;
}

/** Scroll offset adjustment needed to place `elementTop` cleanly at `viewportTop + clearance`. */
export function stickyScrollDelta(elementTop: number, viewportTop: number, clearance: number): number {
  return elementTop - (viewportTop + clearance);
}

/** The scroll container owning `view`: `.popup .view` in the popup, or `window` on `options.html`. */
export function scrollContainerFor(view: HTMLElement | null): HTMLElement | Window | null {
  if (view === null) return null;
  return view.closest<HTMLElement>('.popup .view') ?? window;
}

export function readScrollOffset(view: HTMLElement | null): number {
  const container = scrollContainerFor(view);
  if (container === null) return 0;
  return container === window ? window.scrollY : (container as HTMLElement).scrollTop;
}

export function writeScrollOffset(view: HTMLElement | null, offset: number): void {
  const container = scrollContainerFor(view);
  if (container === null) return;
  const clamped = Math.max(0, offset);
  if (container === window) window.scrollTo(0, clamped);
  else (container as HTMLElement).scrollTop = clamped;
}

/**
 * Single home for `options.html` sticky header + sticky List filter bar clearance (G32):
 * offsets `.options-view .list-filter-bar` directly beneath sticky `.options-header` and updates
 * `document.documentElement.style.scrollPaddingTop` so keyboard Tab/Shift+Tab and `scrollIntoView`
 * never land under either sticky bar.
 */
export function syncOptionsScrollClearance(excludeBar: HTMLElement | null = null): void {
  const header = document.querySelector<HTMLElement>('.options-header');
  if (header === null) return;
  const headerSticky = getComputedStyle(header).position === 'sticky';
  const headerHeight = headerSticky ? Math.ceil(header.getBoundingClientRect().height) : 0;

  const foundBar = document.querySelector<HTMLElement>('.options-view .list-filter-bar');
  const bar = foundBar === excludeBar ? null : foundBar;
  let barHeight = 0;
  if (bar !== null) {
    const barSticky = getComputedStyle(bar).position === 'sticky';
    bar.style.top = barSticky ? `${headerHeight}px` : '';
    if (barSticky) barHeight = Math.ceil(bar.getBoundingClientRect().height);
  }

  const total = headerHeight + barHeight;
  document.documentElement.style.scrollPaddingTop = total > 0 ? `${total + 12}px` : '0px';
}

/** Visible vertical viewport bounds for `view`, excluding any sticky header/filter bar above the list. */
export function visibleViewportBounds(view: HTMLElement): { top: number; bottom: number } {
  const popupView = view.closest<HTMLElement>('.popup .view');
  const bar = view.querySelector<HTMLElement>('.list-filter-bar');
  const barHeight = bar !== null && getComputedStyle(bar).position === 'sticky' ? Math.ceil(bar.getBoundingClientRect().height) : 0;

  if (popupView !== null) {
    const rect = popupView.getBoundingClientRect();
    return { top: rect.top + barHeight, bottom: rect.bottom };
  }

  const header = document.querySelector<HTMLElement>('.options-header');
  const headerHeight = header !== null && getComputedStyle(header).position === 'sticky' ? Math.ceil(header.getBoundingClientRect().height) : 0;
  return { top: headerHeight + barHeight, bottom: window.innerHeight };
}

/** Scrolls `element` so its top sits cleanly below any sticky header/filter bar in either host. */
export function scrollElementBelowSticky(view: HTMLElement, element: HTMLElement, clearance = 8): void {
  const viewport = visibleViewportBounds(view);
  const delta = stickyScrollDelta(element.getBoundingClientRect().top, viewport.top, clearance);
  writeScrollOffset(view, readScrollOffset(view) + delta);
}

/** Whether `element` currently intersects `view`'s unobstructed viewport. */
export function isElementVisible(view: HTMLElement, element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  const rect = element.getBoundingClientRect();
  return isRectInViewport({ top: rect.top, bottom: rect.bottom, height: rect.height }, visibleViewportBounds(view));
}

/** First interactive row/list control currently visible in `view`'s unobstructed viewport, falling back to a visible sticky filter control (G32). */
export function firstVisibleControl(view: HTMLElement): HTMLElement | undefined {
  const buttons = [...view.querySelectorAll<HTMLElement>('li[data-line] button')].filter((b) => b.tabIndex >= 0 && !b.matches(':disabled'));
  if (buttons.length > 0) {
    const viewport = visibleViewportBounds(view);
    const rects = buttons.map((b) => {
      const r = b.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    });
    const index = pickVisibleControlIndex(rects, viewport);
    if (index !== -1) return buttons[index];
  }
  const filterControls = [...view.querySelectorAll<HTMLElement>('.list-filter-bar input, .list-filter-bar button, .list-filter-bar select')].filter(
    (c) => c.tabIndex >= 0 && !c.matches(':disabled') && c.getBoundingClientRect().height > 0,
  );
  return filterControls[0];
}

/** The control of the row of `line` in `view`, a pencil or *Fix in text*; null while no row lists that line. */
export function rowControl(view: HTMLElement, line: number): HTMLElement | null {
  return view.querySelector<HTMLElement>(`li[data-line="${line}"] button`);
}

/**
 * The row control nearest `line` in `view`, at it or above, else the first; with none, Undo while it is
 * offered, else the control just before the view, where Shift+Tab from it would go.
 */
export function nearestControl(view: HTMLElement, line: number, confirmation: HTMLElement | null): HTMLElement | undefined {
  const rows = [...view.querySelectorAll<HTMLElement>('li[data-line]')];
  const row = rows.filter((each) => Number(each.dataset.line) <= line).at(-1) ?? rows[0];
  return row?.querySelector<HTMLElement>('button') ?? confirmation?.querySelector<HTMLElement>('button') ?? controlBefore(view);
}

function controlBefore(view: HTMLElement): HTMLElement | undefined {
  const controls = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')];
  return controls.filter((control) => control.tabIndex >= 0 && view.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING).at(-1);
}

/**
 * Where the focus goes once the next change is drawn: the confirmation's Undo, or the control of a line's row;
 * `meanwhile`, the control it went to while that row was not yet drawn, as a line a change added before the
 * read that lists it.
 */
export interface FocusRequest {
  to: 'undo' | { line: number };
  meanwhile?: Element;
}

/**
 * Keeps focus sane across list redraws (G15, G32) without yanking scroll when the user has scrolled away
 * from either a surviving control (e.g. focused pencil) or a vanishing control (e.g. expiring Undo).
 */
export function useListFocusKeeping(
  root: RefObject<HTMLElement | null>,
  own: RefObject<HTMLElement | null>,
  entries: readonly ListEntry[],
  confirmed: Confirmed | null,
  onMoved: () => void,
) {
  const request = useRef<FocusRequest | null>(null);
  const line = useRef(1);
  const held = useRef(false);
  const wasActiveVisible = useRef(true);

  useEffect(() => {
    const view = root.current;
    const container = scrollContainerFor(view);
    if (view === null || container === null) return;
    const syncVisibility = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && view.contains(active)) {
        wasActiveVisible.current = active.closest('.list-filter-bar') !== null || isElementVisible(view, active);
      }
    };
    container.addEventListener('scroll', syncVisibility, { passive: true });
    return () => container.removeEventListener('scroll', syncVisibility);
  }, [root]);

  useLayoutEffect(() => {
    const view = root.current;
    const asked = request.current;
    request.current = null;
    if (view === null) return;
    const active = document.activeElement;
    const row = active?.closest<HTMLElement>('li[data-line]');
    if (row !== null && row !== undefined && view.contains(row)) line.current = Number(row.dataset.line);
    const lost = held.current && active === document.body;
    const due = asked !== null && (asked.meanwhile === undefined || active === asked.meanwhile || active === document.body);
    if (!due && !lost) {
      // Scroll a surviving focused control into view only when it was already visible before the redraw
      // (and never scrollIntoView sticky filter controls, which can jump the scroll container to 0).
      if (active instanceof HTMLElement && view.contains(active) && active.closest('.list-filter-bar') === null && wasActiveVisible.current) {
        active.scrollIntoView({ block: 'nearest' });
      }
      if (active instanceof HTMLElement && view.contains(active)) {
        wasActiveVisible.current = active.closest('.list-filter-bar') !== null || isElementVisible(view, active);
      }
      return;
    }

    if (lost && !due && !wasActiveVisible.current) {
      // An off-screen focused control (such as an expiring Undo button 150 rows above) vanished:
      // move focus to a currently visible control without scrolling back to the vanished row.
      const visibleTarget = firstVisibleControl(view) ?? nearestControl(view, line.current, own.current);
      if (visibleTarget !== undefined && visibleTarget !== active) {
        onMoved();
        visibleTarget.focus({ preventScroll: true });
        wasActiveVisible.current = isElementVisible(view, visibleTarget);
      }
      return;
    }

    const to = due ? asked.to : { line: line.current };
    let target = to === 'undo' && offersUndo(confirmed) ? (own.current?.querySelector<HTMLElement>('button') ?? undefined) : undefined;
    if (target === undefined) {
      const at = to === 'undo' ? line.current : to.line;
      target = rowControl(view, at) ?? undefined;
      if (target === undefined) {
        target = nearestControl(view, at, own.current);
        if (due && asked.meanwhile === undefined && target !== undefined) request.current = { to, meanwhile: target };
      }
    }
    if (target !== undefined && target !== active) {
      onMoved();
      target.focus();
    }
    if (due) own.current?.scrollIntoView({ block: 'nearest' });
    const nowActive = document.activeElement;
    if (nowActive instanceof HTMLElement && view.contains(nowActive)) {
      wasActiveVisible.current = nowActive.closest('.list-filter-bar') !== null || isElementVisible(view, nowActive);
    }
  }, [entries, confirmed]);

  return {
    line,
    ask: (to: FocusRequest['to']) => (request.current = { to }),
    watch: {
      onFocus: () => {
        held.current = true;
        const view = root.current;
        const active = document.activeElement;
        if (view !== null && active instanceof HTMLElement && view.contains(active)) {
          wasActiveVisible.current = active.closest('.list-filter-bar') !== null || isElementVisible(view, active);
        }
      },
      onBlur: (event: FocusEvent) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) held.current = false;
      },
    },
  };
}

/**
 * Brings a move's confirmation into view below the editor once the read lists the moved line where the move
 * put it (`place`, the editor's), the focus staying, in view, on the control that moved it (G15, G32).
 */
export function useMoveRevealing(own: RefObject<HTMLElement | null>, place: Place | null) {
  const due = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (due.current === null || place?.line !== due.current) return;
    due.current = null;
    own.current?.scrollIntoView({ block: 'nearest' });
    if (document.activeElement instanceof HTMLElement) document.activeElement.scrollIntoView({ block: 'nearest' });
  }, [own, place]);
  return (line: number) => {
    due.current = line;
  };
}

/**
 * One-shot popup focus handoff (G32): when the List view's initial async storage read resolves in the popup,
 * moves focus to its first interactive control only if focus is still on the active settings tab or document body,
 * never stealing focus the user already moved elsewhere or firing again on later redraws.
 */
export function useInitialPopupFocus(root: RefObject<HTMLElement | null>, enabled: boolean, ready: boolean) {
  const done = useRef(false);
  useLayoutEffect(() => {
    if (!enabled || !ready || done.current) return;
    done.current = true;
    const view = root.current;
    if (view === null) return;
    const active = document.activeElement;
    if (active !== document.body && !active?.matches('.settings-nav [aria-current="page"]')) return;
    const controls = view.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]');
    const first = [...controls].find((control) => control.tabIndex >= 0 && !control.matches(':disabled'));
    first?.focus();
  }, [root, enabled, ready]);
}
