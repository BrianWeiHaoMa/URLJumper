// Mapping-keyed popup option IDs (G3, G32): changing the top match changes the option ID, every row in a
// list gets a distinct DOM-safe ID, and very long URLs stay bounded.
import { expect, test } from 'vitest';
import { searchList } from '../document/search';
import { rowId } from './row-id';

const DOM_SAFE = /^[a-z][a-z0-9-]+$/;

test('narrowing mailbox to mail gives the new top row a different ID', () => {
  const document = 'mailbox  https://mailbox.example.com/\nmail  https://mail.example.com/\n';
  const before = searchList({ document, typed: 'm', order: 'document', usage: undefined, now: 0 });
  const after = searchList({ document, typed: 'mail', order: 'document', usage: undefined, now: 0 });
  expect(before[0]!.group).toBe('prefix');
  expect(after[0]!.group).toBe('exact');
  expect(rowId(before[0]!)).not.toBe(rowId(after[0]!));
  expect(rowId(before[1]!)).toBe(rowId(after[0]!));
});

test('distinct mappings with punctuation, case, Unicode, and long URLs get distinct bounded DOM-safe IDs', () => {
  const longUrl = `https://example.com/${'a'.repeat(50_000)}`;
  const document = [
    'foo bar  https://a.example/',
    'foo-bar  https://b.example/',
    'foo_bar  https://c.example/',
    '日本語   https://d.example/',
    `long     ${longUrl}`,
  ].join('\n');
  const rows = searchList({ document, typed: '', order: 'document', usage: undefined, now: 0 });
  const ids = rows.map(rowId);
  expect(new Set(ids).size).toBe(rows.length);
  for (const id of ids) {
    expect(id).toMatch(DOM_SAFE);
    expect(id.length).toBeLessThan(64);
  }
});

test('argument rows and Name rows get distinct IDs when their text changes', () => {
  const document = 'g  https://search.example/?q=%s\n';
  const argA = searchList({ document, typed: 'g cats', order: 'document', usage: undefined, now: 0 })[0]!;
  const argB = searchList({ document, typed: 'g dogs', order: 'document', usage: undefined, now: 0 })[0]!;
  expect(rowId(argA)).not.toBe(rowId(argB));

  const nameA = searchList({ document, typed: 'zzz', order: 'document', usage: undefined, now: 0 })[0]!;
  const nameB = searchList({ document, typed: 'zzz2', order: 'document', usage: undefined, now: 0 })[0]!;
  expect(rowId(nameA)).not.toBe(rowId(nameB));
  expect(rowId(nameA)).toMatch(DOM_SAFE);
});
