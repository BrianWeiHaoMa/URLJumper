// Pure List view scroll-return and viewport-visibility checks (G15, G16, G32).
import { describe, expect, test } from 'vitest';
import { isRectInViewport, pickVisibleControlIndex, resolveReturnLine, stickyScrollDelta } from './list-scroll';

describe('resolveReturnLine', () => {
  const doc = ['a https://a/', 'broken', 'c https://c/', 'd https://d/'].join('\n');

  test('returns the same line when repaired in place or when lines are appended below it', () => {
    const fixedInPlace = ['a https://a/', 'b https://b/', 'c https://c/', 'd https://d/'].join('\n');
    expect(resolveReturnLine({ line: 2, beforeDocument: doc }, fixedInPlace)).toBe(2);

    const fixedAndAppended = ['a https://a/', 'b https://b/', 'c https://c/', 'd https://d/', 'e https://e/'].join('\n');
    expect(resolveReturnLine({ line: 2, beforeDocument: doc }, fixedAndAppended)).toBe(2);
  });

  test('tracks the repaired line when lines are prepended above it, even if lines below are also deleted', () => {
    const prepended = ['p1 https://p1/', 'p2 https://p2/', 'a https://a/', 'b https://b/', 'c https://c/', 'd https://d/'].join('\n');
    expect(resolveReturnLine({ line: 2, beforeDocument: doc }, prepended)).toBe(4);

    // Prepend 2 above and delete 2 below (net document delta = 0, repaired line still moved to 4).
    const canceledDelta = ['p1 https://p1/', 'p2 https://p2/', 'a https://a/', 'b https://b/'].join('\n');
    expect(resolveReturnLine({ line: 2, beforeDocument: doc }, canceledDelta)).toBe(4);
  });

  test('tracks line 1 when lines are prepended above it and clamps when the document shrinks', () => {
    const line1Doc = ['broken', 'c https://c/', 'd https://d/'].join('\n');
    const prepended = ['p1 https://p1/', 'p2 https://p2/', 'fixed https://f/', 'c https://c/', 'd https://d/'].join('\n');
    expect(resolveReturnLine({ line: 1, beforeDocument: line1Doc }, prepended)).toBe(3);

    expect(resolveReturnLine({ line: 4, beforeDocument: doc }, 'only https://only/')).toBe(1);
    expect(resolveReturnLine({ line: 2, beforeDocument: doc }, '')).toBe(1);
  });
});

describe('viewport visibility and sticky scroll math', () => {
  const viewport = { top: 120, bottom: 520 };

  test('isRectInViewport distinguishes off-screen above/below from intersecting rows', () => {
    expect(isRectInViewport({ top: -5000, bottom: -4960, height: 40 }, viewport)).toBe(false);
    expect(isRectInViewport({ top: 80, bottom: 120, height: 40 }, viewport)).toBe(false);
    expect(isRectInViewport({ top: 520, bottom: 560, height: 40 }, viewport)).toBe(false);
    expect(isRectInViewport({ top: 100, bottom: 130, height: 30 }, viewport)).toBe(true);
    expect(isRectInViewport({ top: 200, bottom: 240, height: 40 }, viewport)).toBe(true);
    expect(isRectInViewport({ top: 200, bottom: 200, height: 0 }, viewport)).toBe(false);
  });

  test('pickVisibleControlIndex prefers the first fully visible control over a partially clipped one', () => {
    const rects = [
      { top: -200, bottom: -160, height: 40 },
      { top: 100, bottom: 135, height: 35 },
      { top: 140, bottom: 180, height: 40 },
      { top: 200, bottom: 240, height: 40 },
    ];
    expect(pickVisibleControlIndex(rects, viewport)).toBe(2);
    expect(pickVisibleControlIndex(rects.slice(0, 2), viewport)).toBe(1);
    expect(pickVisibleControlIndex(rects.slice(0, 1), viewport)).toBe(-1);
  });

  test('stickyScrollDelta places an element cleanly below sticky headers', () => {
    expect(stickyScrollDelta(450, 120, 8)).toBe(322);
    expect(stickyScrollDelta(80, 120, 8)).toBe(-48);
  });
});
