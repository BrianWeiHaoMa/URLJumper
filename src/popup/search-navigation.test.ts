import { expect, test } from 'vitest';
import { newList, scroll } from './list-state';
import { canWheelWindow, isBackgroundModifier, isPageKey, stepWheelAccumulator, WHEEL_ROW_PIXELS, wheelDeltaPixels } from './search-navigation';

const NOW = Date.UTC(2026, 9, 18, 12);
const lines = (count: number) => Array.from({ length: count }, (_, i) => `m${i + 1}  https://e.example/${i + 1}`).join('\n');

test('isBackgroundModifier matches Ctrl or Meta without Alt', () => {
  expect(isBackgroundModifier({ ctrlKey: true, metaKey: false, altKey: false })).toBe(true);
  expect(isBackgroundModifier({ ctrlKey: false, metaKey: true, altKey: false })).toBe(true);
  expect(isBackgroundModifier({ ctrlKey: true, metaKey: false, altKey: true })).toBe(false);
  expect(isBackgroundModifier({ ctrlKey: false, metaKey: true, altKey: true })).toBe(false);
  expect(isBackgroundModifier({ ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
});

test('isPageKey classifies PageDown, PageUp, and other keys', () => {
  expect(isPageKey('PageDown')).toBe(1);
  expect(isPageKey('PageUp')).toBe(-1);
  expect(isPageKey('ArrowDown')).toBe(0);
  expect(isPageKey('Enter')).toBe(0);
});

test('wheelDeltaPixels normalizes pixel, line, and page modes', () => {
  expect(wheelDeltaPixels({ deltaY: 25, deltaMode: 0 })).toBe(25);
  expect(wheelDeltaPixels({ deltaY: 2, deltaMode: 1 })).toBe(2 * WHEEL_ROW_PIXELS);
  expect(wheelDeltaPixels({ deltaY: 1, deltaMode: 2 })).toBe(7 * WHEEL_ROW_PIXELS);
});

test('canWheelWindow reports whether the virtual window can move further in deltaY direction', () => {
  const list = newList({ document: lines(12), typed: 'm', order: 'document', usage: undefined, now: NOW });
  expect(canWheelWindow(list, 0)).toBe(false);
  expect(canWheelWindow(list, -40)).toBe(false);
  expect(canWheelWindow(list, 40)).toBe(true);

  const mid = scroll(list, 2);
  expect(canWheelWindow(mid, -40)).toBe(true);
  expect(canWheelWindow(mid, 40)).toBe(true);

  const end = scroll(list, 100);
  expect(canWheelWindow(end, -40)).toBe(true);
  expect(canWheelWindow(end, 40)).toBe(false);

  const short = newList({ document: lines(5), typed: 'm', order: 'document', usage: undefined, now: NOW });
  expect(canWheelWindow(short, 40)).toBe(false);
  expect(canWheelWindow(short, -40)).toBe(false);
});

test('stepWheelAccumulator accumulates sub-row deltas and resets leftover distance on direction reversal', () => {
  const first = stepWheelAccumulator(0, 25);
  expect(first).toEqual({ pending: 25, rows: 0 });
  const second = stepWheelAccumulator(first.pending, 20);
  expect(second).toEqual({ pending: 5, rows: 1 });
  // Reversing direction discards leftover +25 instead of cancelling part of the upward scroll.
  const reversed = stepWheelAccumulator(25, -40);
  expect(reversed).toEqual({ pending: 0, rows: -1 });
  // Zero delta leaves accumulator untouched.
  expect(stepWheelAccumulator(15, 0)).toEqual({ pending: 15, rows: 0 });
});
