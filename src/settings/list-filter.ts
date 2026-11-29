// Pure filtering and section-index helpers for the List view (F14, G12, G16, L2, L6, P2, T1):
// filters rendered ListItems by case-insensitive substring over name, URL, note, raw unreadable text, or 1-based
// line number without ever renumbering lines; preserves headings whose text matches or whose section contains a
// kept row; keeps an open RowEditor's line visible across filter edits; and indexes sections with duplicate-name
// disambiguation for section jumps.
import type { ListItem } from './list-view';

export interface ListFilterState {
  query: string;
  unreadableOnly: boolean;
}

export interface ListSection {
  /** Stable per-heading key matching `HeadingRow`'s `data-section-key` (`HeadingIdentity` + occurrence order). */
  key: string;
  /** 1-based line number of the heading's first comment line. */
  line: number;
  /** Display name per P2 (`headingName`). */
  name: string;
  /** True when another heading in the document shares `name`. */
  duplicateName: boolean;
}

export function isFiltering(filter: ListFilterState): boolean {
  return filter.unreadableOnly || filter.query.trim() !== '';
}

export function countUnreadable(items: readonly ListItem[]): number {
  let count = 0;
  for (const item of items) {
    if (item.kind === 'unreadable') count += 1;
  }
  return count;
}

export function listSections(items: readonly ListItem[]): ListSection[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.kind === 'heading') counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  }
  const disambiguated = new Set<string>();
  for (const item of items) {
    if (item.kind === 'heading' && (counts.get(item.name) ?? 0) > 1) {
      disambiguated.add(`${item.name} (line ${item.line})`);
    }
  }
  const sections: ListSection[] = [];
  for (const item of items) {
    if (item.kind === 'heading') {
      sections.push({
        key: item.key,
        line: item.line,
        name: item.name,
        duplicateName: (counts.get(item.name) ?? 0) > 1 || disambiguated.has(item.name),
      });
    }
  }
  return sections;
}

export function sectionLabel(section: ListSection): string {
  return section.duplicateName ? `${section.name} (line ${section.line})` : section.name;
}

function matchesQuery(item: ListItem, q: string): boolean {
  if (q === '') return true;
  if (String(item.line).includes(q)) return true;
  switch (item.kind) {
    case 'heading':
      return item.name.toLowerCase().includes(q);
    case 'mapping':
      return (
        item.mapping.name.toLowerCase().includes(q) ||
        item.mapping.url.toLowerCase().includes(q) ||
        (item.mapping.note !== null && item.mapping.note.toLowerCase().includes(q))
      );
    case 'unreadable':
      return item.text.toLowerCase().includes(q);
  }
}

/**
 * Filters `items` while preserving true 1-based line numbers and document order.
 * - When `unreadableOnly` is true, only unreadable rows matching `query` (plus any open editor at `keepEditorLine`)
 *   are kept, along with headings whose section holds at least one kept row.
 * - When `unreadableOnly` is false and `query` is non-empty, mapping and unreadable rows matching `query` (plus
 *   any open editor at `keepEditorLine`) are kept, along with headings whose text/line matches `query` or whose
 *   section holds at least one kept row.
 */
export function filterListItems(items: readonly ListItem[], filter: ListFilterState, keepEditorLine: number | null): ListItem[] {
  const q = filter.query.trim().toLowerCase();
  if (q === '' && !filter.unreadableOnly) return [...items];

  const result: ListItem[] = [];
  let pendingHeading: Extract<ListItem, { kind: 'heading' }> | null = null;
  let headingMatchesDirectly = false;
  let headingEmitted = false;

  const flushHeading = () => {
    if (pendingHeading !== null && !headingEmitted) {
      result.push(pendingHeading);
      headingEmitted = true;
    }
  };

  for (const item of items) {
    if (item.kind === 'heading') {
      if (pendingHeading !== null && headingMatchesDirectly && !headingEmitted) {
        result.push(pendingHeading);
      }
      pendingHeading = item;
      headingMatchesDirectly = !filter.unreadableOnly && matchesQuery(item, q);
      headingEmitted = false;
      continue;
    }

    const isOpenEditor = keepEditorLine !== null && item.kind === 'mapping' && item.line === keepEditorLine;
    const keepRow = isOpenEditor || (filter.unreadableOnly ? item.kind === 'unreadable' && matchesQuery(item, q) : matchesQuery(item, q));
    if (keepRow) {
      flushHeading();
      result.push(item);
    }
  }

  if (pendingHeading !== null && headingMatchesDirectly && !headingEmitted) {
    result.push(pendingHeading);
  }

  return result;
}
