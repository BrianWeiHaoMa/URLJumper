import { expect, test } from 'vitest';
import type { SearchInput } from '../document/search';
import { move, newList, outsideWindow, page, relist, sameList, scroll, type ListState } from './list-state';

const NOW = Date.UTC(2026, 9, 18, 12);

// Mappings named m1 … m<count>, one per line.
const lines = (count: number) => Array.from({ length: count }, (_, i) => `m${i + 1}  https://e.example/${i + 1}`);

const input = (document: readonly string[], typed: string, extra: Partial<SearchInput> = {}): SearchInput => ({
  document: document.join('\n'),
  typed,
  order: 'document',
  usage: undefined,
  now: NOW,
  ...extra,
});

const names = (list: ListState) => list.rows.map((row) => (row.group === 'name' ? `Name "${row.name}"` : row.mapping.name));
const repeat = (list: ListState, step: 1 | -1, times: number) => Array.from({ length: times }).reduce<ListState>((l) => move(l, step), list);

test('a blank box lists every mapping with nothing selected; Down selects the first row, Up does nothing', () => {
  const list = newList(input(lines(20), '  '));
  expect(list.rows).toHaveLength(20);
  expect([list.blank, list.selected, list.top]).toEqual([true, null, 0]);
  expect(move(list, -1).selected).toBeNull();
  expect(move(list, 1).selected).toBe(0);
});

test('typed text selects the first row of each new list', () => {
  const list = newList(input(['st  x:1', 'stocks  x:2', 'start  x:3'], 's'));
  expect([list.blank, list.selected]).toEqual([false, 0]);
  const moved = repeat(list, 1, 2);
  expect(moved.selected).toBe(2);
  expect(newList(input(['st  x:1', 'stocks  x:2', 'start  x:3'], 'st')).selected).toBe(0);
});

test('text matching no name lists the Name row, selected when it is the only row and last after address matches', () => {
  const list = newList(input(lines(3), ' nothing  '));
  expect([names(list), list.blank, list.selected]).toEqual([['Name "nothing"'], false, 0]);
  expect(move(list, 1)).toEqual(list);
  const addressed = newList(input(lines(3), 'e.example/2'));
  expect([names(addressed), addressed.selected]).toEqual([['m2', 'Name "e.example/2"'], 0]);
  expect(move(addressed, 1).selected).toBe(1);
  expect(outsideWindow(addressed)).toEqual({ above: 0, below: 0 });
  // Text that starts a name lists no Name row.
  expect(names(newList(input(lines(3), 'm2')))).toEqual(['m2']);
});

test('a storage change that leaves the Name row as it was keeps the selection on it', () => {
  const list = move(newList(input(lines(3), 'e.example/2')), 1);
  expect(relist(list, input([...lines(3), '\\ a comment'], 'e.example/2')).selected).toBe(1);
  // The document gains a mapping with the name: a new list, its first row selected.
  const named = relist(list, input([...lines(3), 'e.example/2  x:1'], 'e.example/2'));
  expect([names(named), named.selected]).toEqual([['e.example/2', 'm2'], 0]);
});

test('Up on the first row selects the last and moves the window to the end; Down on the last returns to the top', () => {
  const list = newList(input(lines(20), 'm'));
  const last = move(list, -1);
  expect([last.selected, last.top]).toEqual([19, 13]);
  expect(outsideWindow(last)).toEqual({ above: 13, below: 0 });
  const first = move(last, 1);
  expect([first.selected, first.top]).toEqual([0, 0]);
  expect(outsideWindow(first)).toEqual({ above: 0, below: 13 });
});

test('the window follows the selection one row at a time', () => {
  const list = newList(input(lines(20), 'm'));
  expect([repeat(list, 1, 6).top, repeat(list, 1, 7).top, repeat(list, 1, 8).top]).toEqual([0, 1, 2]);
  const back = repeat(repeat(list, 1, 8), -1, 7);
  expect([back.selected, back.top]).toEqual([1, 1]);
});

test('scrolling moves the window inside the list and carries the selection along inside it', () => {
  const list = newList(input(lines(20), 'm'));
  const scrolled = scroll(list, 3);
  expect([scrolled.top, scrolled.selected]).toEqual([3, 3]);
  const end = scroll(list, 100);
  expect([end.top, end.selected]).toEqual([13, 13]);
  expect(scroll(end, -100).top).toBe(0);
  expect(scroll(end, -100).selected).toBe(6);
  const blank = scroll(newList(input(lines(20), '')), 5);
  expect([blank.top, blank.selected]).toEqual([5, null]);
  expect(move(blank, 1).selected).toBe(5);
  expect(scroll(newList(input(lines(5), '')), 3).top).toBe(0);
});

test('with every row in the window nothing lies outside it', () => {
  expect(outsideWindow(newList(input(lines(7), '')))).toEqual({ above: 0, below: 0 });
  expect(outsideWindow(newList(input(lines(20), '')))).toEqual({ above: 0, below: 13 });
});

test('a storage change that leaves the rows as they were keeps the selection and window', () => {
  const list = scroll(move(newList(input(lines(20), '')), 1), 4);
  const again = relist(list, input([...lines(20), '\\ a comment'], ''));
  expect([again.selected, again.top]).toEqual([list.selected, list.top]);
  expect(sameList(list, again)).toBe(true);
});

test('a storage change that changes the rows starts a new list, as G3 starts one', () => {
  const typed = repeat(newList(input(lines(20), 'm')), 1, 9);
  const more = relist(typed, input(['m0  x:0', ...lines(20)], 'm'));
  expect([more.selected, more.top]).toEqual([0, 0]);
  expect(sameList(typed, more)).toBe(false);
  // A new list whose selection is again the first row at the top is still a new list.
  const first = newList(input(lines(20), 'm'));
  expect(sameList(first, relist(first, input(['m0  x:0', ...lines(20)], 'm')))).toBe(false);
});

test('a pure background reorder keeps the selected mapping by key and keeps it in the window (G3)', () => {
  // On a Down-selected blank box, a Smart-order reorder follows the selected mapping (m1) to its new index.
  const blank = move(newList(input(lines(20), '')), 1);
  expect([names(blank)[blank.selected!], blank.selected, blank.top]).toEqual(['m1', 0, 0]);
  const reorderedBlank = relist(blank, input(lines(20), '', { order: 'smart', usage: { ['m20\nhttps://e.example/20']: [NOW] } }));
  expect(names(reorderedBlank)[0]).toBe('m20');
  expect([names(reorderedBlank)[reorderedBlank.selected!], reorderedBlank.selected, reorderedBlank.top]).toEqual(['m1', 1, 0]);

  // On a blank box with nothing selected, a reorder leaves nothing selected.
  const unselected = scroll(newList(input(lines(20), '')), 4);
  const reorderedUnselected = relist(unselected, input(lines(20), '', { order: 'smart', usage: { ['m20\nhttps://e.example/20']: [NOW] } }));
  expect([reorderedUnselected.selected, reorderedUnselected.top]).toEqual([null, 4]);

  // At row 10 of a typed list, promoting m10 to the top keeps m10 selected and moves the window to include it.
  const atRow10 = repeat(newList(input(lines(20), 'm')), 1, 9);
  expect([names(atRow10)[atRow10.selected!], atRow10.selected, atRow10.top]).toEqual(['m10', 9, 3]);
  const promoted = relist(atRow10, input(lines(20), 'm', { order: 'smart', usage: { ['m10\nhttps://e.example/10']: [NOW] } }));
  expect([names(promoted)[promoted.selected!], promoted.selected, promoted.top]).toEqual(['m10', 0, 0]);

  // Promoting an unrelated row above m10 shifts m10 from index 9 to index 10 and keeps m10 selected and visible.
  const shifted = relist(atRow10, input(lines(20), 'm', { order: 'smart', usage: { ['m20\nhttps://e.example/20']: [NOW] } }));
  expect([names(shifted)[shifted.selected!], shifted.selected, shifted.top]).toEqual(['m10', 10, 4]);

  // Changing a note-matched row's visible note alters the listed row and starts a new list.
  const notes = move(newList(input(['alpha  x:1  \\ topic first', 'beta  x:2  \\ topic second'], 'topic')), 1);
  expect(names(notes)[notes.selected!]).toBe('beta');
  const noteChanged = relist(notes, input(['alpha  x:1  \\ topic rewritten', 'beta  x:2  \\ topic second'], 'topic'));
  expect([names(noteChanged)[noteChanged.selected!], noteChanged.selected]).toEqual(['alpha', 0]);
});

test('PageDown and PageUp step by seven without wrapping, and leave a blank box unselected (F13, G3)', () => {
  const list = newList(input(lines(20), 'm'));
  const p1 = page(list, 1);
  expect([p1.selected, p1.top]).toEqual([7, 7]);
  const p2 = page(p1, 1);
  expect([p2.selected, p2.top]).toEqual([14, 13]);
  const p3 = page(p2, 1);
  expect([p3.selected, p3.top]).toEqual([19, 13]);
  // Does not wrap at the end.
  expect(page(p3, 1)).toEqual(p3);

  const up1 = page(p3, -1);
  expect([up1.selected, up1.top]).toEqual([12, 6]);
  const up2 = page(up1, -1);
  expect([up2.selected, up2.top]).toEqual([5, 0]);
  const up3 = page(up2, -1);
  expect([up3.selected, up3.top]).toEqual([0, 0]);
  expect(page(up3, -1)).toEqual(up3);

  // On a blank box with nothing selected, PageDown and PageUp move only the window; Down selects the window's top row.
  const blank = newList(input(lines(20), ''));
  const pagedBlank = page(blank, 1);
  expect([pagedBlank.selected, pagedBlank.top]).toEqual([null, 7]);
  expect(move(pagedBlank, -1).selected).toBeNull();
  expect(move(pagedBlank, 1).selected).toBe(7);
  expect(page(pagedBlank, -1)).toEqual({ ...blank, selected: null, top: 0 });
});
