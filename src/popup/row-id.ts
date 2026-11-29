// DOM-safe, identity-keyed option IDs for the popup's search listbox (G3, G32): keyed to the row's mapping
// identity (line + key, plus argument text for an argument row) or Name row text rather than its list index,
// so `aria-activedescendant` changes whenever the top match changes (e.g. `mailbox` -> `mail`), never collides
// across rows in a list, and stays bounded in length even for E3-sized URLs or typed text.
import type { SearchRow } from '../document/search';

/** Two independent 32-bit FNV-1a hashes of `text`, formatted as 16 lowercase hex characters. */
function hashPair(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((code << 7) | (code >>> 9)), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * The DOM `id` of `row` in the popup's search listbox. Every mapping appears at most once in a search list
 * (G1), so its 1-based line number guarantees uniqueness within the list, while the hash of its key (and
 * argument, or Name row text) ensures the ID changes when the underlying mapping or text changes.
 */
export function rowId(row: SearchRow): string {
  if (row.group === 'name') return `row-n-${hashPair(row.name)}`;
  const keyHash = hashPair(row.mapping.key);
  if (row.group === 'argument') return `row-m-${row.mapping.line}-${keyHash}-a-${hashPair(row.argument)}`;
  return `row-m-${row.mapping.line}-${keyHash}`;
}
