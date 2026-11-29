// Pure List view filtering and section-index checks (F14, G12, G16, L6, P2).
import { describe, expect, test } from 'vitest';
import { countUnreadable, filterListItems, isFiltering, listSections, sectionLabel } from './list-filter';
import { listItems, numberColumnDigits } from './list-view';

const DOC = [
  '\\ Daily',
  'mail  https://mail.google.com/  \\ inbox zero',
  'cal   https://calendar.example/  \\ schedule',
  '',
  '\\ Work',
  'broken-line-here',
  'docs  https://docs.example/ref  \\ api guide',
  '\\ Work',
  'ops   https://ops.internal/42',
  'another-bad-row',
].join('\n');

describe('filterListItems', () => {
  const items = listItems(DOC);

  test('returns all items unchanged with true 1-based line numbers when no filter is active', () => {
    const filtered = filterListItems(items, { query: '   ', unreadableOnly: false }, null);
    expect(filtered).toEqual(items);
    expect(isFiltering({ query: '   ', unreadableOnly: false })).toBe(false);
  });

  test('filters by name, URL, note, raw unreadable text, and 1-based line number while preserving true line numbers and matching headings', () => {
    // By name (case-insensitive)
    const byName = filterListItems(items, { query: 'MAIL', unreadableOnly: false }, null);
    expect(byName.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:1', 'mapping:2']);

    // By URL
    const byUrl = filterListItems(items, { query: 'ops.internal', unreadableOnly: false }, null);
    expect(byUrl.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:8', 'mapping:9']);

    // By note
    const byNote = filterListItems(items, { query: 'API GUIDE', unreadableOnly: false }, null);
    expect(byNote.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:5', 'mapping:7']);

    // By raw unreadable text
    const byRaw = filterListItems(items, { query: 'broken-line', unreadableOnly: false }, null);
    expect(byRaw.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:5', 'unreadable:6']);

    // By 1-based line number (never renumbered)
    const byLine = filterListItems(items, { query: '10', unreadableOnly: false }, null);
    expect(byLine.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:8', 'unreadable:10']);

    // By heading text (keeps heading even if no rows under it match)
    const byHeading = filterListItems(items, { query: 'Daily', unreadableOnly: false }, null);
    expect(byHeading.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:1']);
  });

  test('unreadableOnly filters strictly to unreadable rows and their headings, and composes with query', () => {
    expect(countUnreadable(items)).toBe(2);
    const onlyBad = filterListItems(items, { query: '', unreadableOnly: true }, null);
    expect(onlyBad.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:5', 'unreadable:6', 'heading:8', 'unreadable:10']);

    const badAndQuery = filterListItems(items, { query: 'another-bad', unreadableOnly: true }, null);
    expect(badAndQuery.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:8', 'unreadable:10']);
  });

  test('keeps an open RowEditor line and its heading visible even when filtered out by query or unreadableOnly', () => {
    const withQuery = filterListItems(items, { query: 'nonexistent-query', unreadableOnly: false }, 2);
    expect(withQuery.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:1', 'mapping:2']);

    const withUnreadable = filterListItems(items, { query: '', unreadableOnly: true }, 2);
    expect(withUnreadable.map((i) => `${i.kind}:${i.line}`)).toEqual(['heading:1', 'mapping:2', 'heading:5', 'unreadable:6', 'heading:8', 'unreadable:10']);
  });

  test('preserves true line numbers and --line-digits width on 200+ line documents', () => {
    const lines = Array.from({ length: 220 }, (_, i) => `m${i + 1} https://example.com/${i + 1}`);
    const bigItems = listItems(lines.join('\n'));
    const filtered = filterListItems(bigItems, { query: 'm219', unreadableOnly: false }, null);
    expect(filtered.map((i) => i.line)).toEqual([219]);
    expect(numberColumnDigits(bigItems)).toBe(3);
  });
});

describe('listSections', () => {
  test('indexes every heading with stable keys and disambiguates duplicate names by line number', () => {
    const sections = listSections(listItems(DOC));
    expect(sections).toHaveLength(3);
    expect(sections.map((s) => ({ line: s.line, label: sectionLabel(s), duplicateName: s.duplicateName }))).toEqual([
      { line: 1, label: 'Daily', duplicateName: false },
      { line: 5, label: 'Work (line 5)', duplicateName: true },
      { line: 8, label: 'Work (line 8)', duplicateName: true },
    ]);
    expect(new Set(sections.map((s) => s.key)).size).toBe(3);
  });

  test('avoids option-label collision when a literal heading matches a disambiguated duplicate label', () => {
    const colliding = ['\\ Shared', 'a https://a/', '\\ Shared', 'b https://b/', '\\ Shared (line 3)', 'c https://c/'].join('\n');
    const labels = listSections(listItems(colliding)).map(sectionLabel);
    expect(labels).toEqual(['Shared (line 1)', 'Shared (line 3)', 'Shared (line 3) (line 5)']);
    expect(new Set(labels).size).toBe(3);
  });
});
