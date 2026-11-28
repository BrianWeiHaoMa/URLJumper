// The popup's list (G3, F13): the rows of the search list, the window of seven of them on screen, and the
// selected row, which is always inside the window.
import { searchList, type SearchInput, type SearchRow } from '../document/search';

/** How many rows the popup shows at a time (F13). */
export const WINDOW_ROWS = 7;

export interface ListState {
  /** The search list's rows as it returns them, the Name row included. */
  rows: readonly SearchRow[];
  /** Whether the typed text was blank, so the rows are every mapping and nothing is selected until Down. */
  blank: boolean;
  /** The selected row's index in `rows`, or null when nothing is selected. */
  selected: number | null;
  /** The index in `rows` of the window's first row. */
  top: number;
}

/** A new list for `input`: for typed text its first row is selected, for blank text nothing is (G3). */
export function newList(input: SearchInput): ListState {
  const found = searchList(input);
  // The search list holds `all` rows exactly when the text is blank, and for other text at least the Name row.
  const blank = found.length === 0 || found[0]!.group === 'all';
  return { rows: found, blank, selected: !blank && found.length > 0 ? 0 : null, top: 0 };
}

/**
 * The list for `input` after a storage change (G3): identical rows keep their selection and window; a pure
 * reorder of the same listed rows follows the selected row by key and keeps it in the window; any change to
 * which rows are listed starts a new list.
 */
export function relist(list: ListState, input: SearchInput): ListState {
  const next = newList(input);
  if (sameList(list, next)) return { ...list, rows: next.rows };
  if (!sameMembership(list, next)) return next;
  if (list.selected === null) return { ...list, rows: next.rows };
  const selectedKey = rowKey(list.rows[list.selected]!);
  const index = next.rows.findIndex((row) => rowKey(row) === selectedKey);
  return index === -1 ? next : select({ ...list, rows: next.rows }, index);
}

/** Whether `next` holds the rows `list` holds, for blank text or typed alike: the list a storage change keeps. */
export function sameList(list: ListState, next: ListState): boolean {
  return next.blank === list.blank && sameRows(next.rows, list.rows);
}

/**
 * The list with the selection moved one row down or up, wrapping at the ends, and the window following it.
 * With nothing selected, Down selects the window's first row and Up does nothing (G3).
 */
export function move(list: ListState, step: 1 | -1): ListState {
  const count = list.rows.length;
  if (count === 0) return list;
  if (list.selected === null) return step === 1 ? select(list, list.top) : list;
  return select(list, (list.selected + step + count) % count);
}

/**
 * The list paged down or up by one seven-row window without wrapping (F13, G3). With nothing selected on a
 * blank box, only the window moves so Enter still opens nothing until Down is pressed.
 */
export function page(list: ListState, direction: 1 | -1): ListState {
  const count = list.rows.length;
  if (count === 0) return list;
  if (list.selected === null) return scroll(list, direction * WINDOW_ROWS);
  const maxTop = Math.max(0, count - WINDOW_ROWS);
  const selected = clamp(list.selected + direction * WINDOW_ROWS, 0, count - 1);
  const top = clamp(list.top + direction * WINDOW_ROWS, 0, maxTop);
  return { ...list, selected, top };
}

/** The list with its window moved by `rows` (negative for up), kept inside the list, and the selection kept inside the window. */
export function scroll(list: ListState, rows: number): ListState {
  const top = clamp(list.top + rows, 0, Math.max(0, list.rows.length - WINDOW_ROWS));
  const selected = list.selected === null ? null : clamp(list.selected, top, top + WINDOW_ROWS - 1);
  return { ...list, top, selected };
}

/** How many rows lie above and below the window. */
export function outsideWindow(list: ListState): { above: number; below: number } {
  return { above: list.top, below: Math.max(0, list.rows.length - list.top - WINDOW_ROWS) };
}

function select(list: ListState, selected: number): ListState {
  let top = list.top;
  if (selected < top) top = selected;
  else if (selected >= top + WINDOW_ROWS) top = selected - WINDOW_ROWS + 1;
  return { ...list, selected, top };
}

function sameRows(a: readonly SearchRow[], b: readonly SearchRow[]): boolean {
  return a.length === b.length && a.every((row, i) => rowIdentity(row) === rowIdentity(b[i]!));
}

function sameMembership(a: ListState, b: ListState): boolean {
  if (a.blank !== b.blank || a.rows.length !== b.rows.length) return false;
  const counts = new Map<string, number>();
  for (const row of a.rows) {
    const key = rowKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const row of b.rows) {
    const key = rowKey(row);
    const remaining = counts.get(key);
    if (remaining === undefined || remaining === 0) return false;
    counts.set(key, remaining - 1);
  }
  return true;
}

function rowKey(row: SearchRow): string {
  if (row.group === 'name') return `name\n${row.name}`;
  const argument = row.group === 'argument' ? row.argument : '';
  const note = row.group === 'note' ? (row.mapping.note ?? '') : '';
  return `${row.group}\n${row.mapping.key}\n${argument}\n${note}`;
}

function rowIdentity(row: SearchRow): string {
  return `${row.group === 'name' ? '' : row.mapping.line}\n${rowKey(row)}`;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
