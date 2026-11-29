import { describe, expect, test } from 'vitest';
import { DEFAULT_DRAFT_PREVIEW_LIMIT, draftDiff, formatDraftDiffSummary } from './draft-diff';

describe('draftDiff', () => {
  test('counts added and removed lines with accurate 1-based line numbers', () => {
    const base = 'a  https://a.example/\nb  https://b.example/\nc  https://c.example/\n';
    const draft = 'a  https://a.example/\nb2  https://b2.example/\nb3  https://b3.example/\nc  https://c.example/\n';
    const diff = draftDiff(base, draft);
    expect(diff.added).toBe(2);
    expect(diff.removed).toBe(1);
    expect(diff.lineEndingsOnly).toBe(false);
    expect(diff.omitted).toBe(0);
    expect(diff.preview).toEqual([
      { kind: 'removed', line: 2, text: 'b  https://b.example/' },
      { kind: 'added', line: 2, text: 'b2  https://b2.example/' },
      { kind: 'added', line: 3, text: 'b3  https://b3.example/' },
    ]);
    expect(formatDraftDiffSummary(diff)).toBe('+2 lines, \u22121 line');
  });

  test('handles empty base without reporting a phantom removed line', () => {
    const diff = draftDiff('', 'first  https://first.example/');
    expect(diff.added).toBe(1);
    expect(diff.removed).toBe(0);
    expect(diff.lineEndingsOnly).toBe(false);
    expect(formatDraftDiffSummary(diff)).toBe('+1 line, \u22120 lines');
    expect(diff.preview).toEqual([{ kind: 'added', line: 1, text: 'first  https://first.example/' }]);
  });

  test('identifies CRLF-to-LF-only differences explicitly instead of +0, -0', () => {
    const base = 'a  https://a.example/\r\nb  https://b.example/\r\n';
    const draft = 'a  https://a.example/\nb  https://b.example/\n';
    const diff = draftDiff(base, draft);
    expect(diff.added).toBe(0);
    expect(diff.removed).toBe(0);
    expect(diff.lineEndingsOnly).toBe(true);
    expect(diff.crlfToLf).toBe(true);
    expect(diff.preview).toEqual([]);
    expect(formatDraftDiffSummary(diff)).toBe('Line endings only (CRLF to LF)');
  });

  test('identifies trailing-newline-only differences as line endings only', () => {
    const diff = draftDiff('a  https://a.example/', 'a  https://a.example/\n');
    expect(diff.added).toBe(0);
    expect(diff.removed).toBe(0);
    expect(diff.lineEndingsOnly).toBe(true);
    expect(diff.crlfToLf).toBe(false);
    expect(formatDraftDiffSummary(diff)).toBe('Line endings only');
  });

  test('caps preview lines and reports omitted count on a large E3-sized diff', () => {
    const baseLines = Array.from({ length: 1000 }, (_, i) => `m${i}  https://e.example/${i}`);
    const draftLines = [...baseLines, ...Array.from({ length: 500 }, (_, i) => `n${i}  https://new.example/${i}`)];
    const diff = draftDiff(`${baseLines.join('\n')}\n`, `${draftLines.join('\n')}\n`);
    expect(diff.added).toBe(500);
    expect(diff.removed).toBe(0);
    expect(diff.preview).toHaveLength(DEFAULT_DRAFT_PREVIEW_LIMIT);
    expect(diff.omitted).toBe(500 - DEFAULT_DRAFT_PREVIEW_LIMIT);
    expect(diff.preview[0]).toEqual({ kind: 'added', line: 1001, text: 'n0  https://new.example/0' });
  });

  test('uses singular and plural nouns correctly', () => {
    expect(formatDraftDiffSummary({ added: 0, removed: 0, lineEndingsOnly: false, crlfToLf: false })).toBe('+0 lines, \u22120 lines');
    expect(formatDraftDiffSummary({ added: 1, removed: 1, lineEndingsOnly: false, crlfToLf: false })).toBe('+1 line, \u22121 line');
    expect(formatDraftDiffSummary({ added: 3, removed: 2, lineEndingsOnly: false, crlfToLf: false })).toBe('+3 lines, \u22122 lines');
  });
});
