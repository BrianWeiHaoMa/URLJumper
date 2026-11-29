// Isolated F4 mapping-name collision handling in three-way merge (G18, G17, F4, R2): same-gap and
// cross-gap pure insertions sharing an F4 name form one logical conflict per colliding pair, keeping the
// chosen line at its side's own position while settling all unrelated additions and comments on both sides.
import { describe, expect, test } from 'vitest';
import { documentErrors } from './grammar';
import { mergeConflicts, mergedText, mergeTexts, type MergeSide } from './merge';

describe('same-gap collision isolation (G18, F4)', () => {
  test('interleaved unrelated mappings and comments settle while only the colliding pair conflicts', () => {
    const base = 'a  https://a/\nz  https://z/\n';
    const stored = ['a  https://a/', '\\ stored section', 's1  https://s1/', 'Docs  https://stored-docs/', 's2  https://s2/', 'z  https://z/', ''].join('\n');
    const submitted = ['a  https://a/', '\\ draft section', 'd1  https://d1/', 'docs  https://draft-docs/', 'd2  https://d2/', 'z  https://z/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      stored: { lines: ['Docs  https://stored-docs/'], line: 4 },
      submitted: { lines: ['docs  https://draft-docs/'], line: 4 },
    });

    const keepStored = mergedText(parts, ['stored']);
    expect(keepStored).toBe(
      ['a  https://a/', '\\ stored section', 's1  https://s1/', 'Docs  https://stored-docs/', 's2  https://s2/', '\\ draft section', 'd1  https://d1/', 'd2  https://d2/', 'z  https://z/', ''].join('\n'),
    );
    expect(documentErrors(keepStored)).toEqual([]);

    const keepSubmitted = mergedText(parts, ['submitted']);
    expect(keepSubmitted).toBe(
      ['a  https://a/', '\\ stored section', 's1  https://s1/', 's2  https://s2/', '\\ draft section', 'd1  https://d1/', 'docs  https://draft-docs/', 'd2  https://d2/', 'z  https://z/', ''].join('\n'),
    );
    expect(documentErrors(keepSubmitted)).toEqual([]);
  });

  test('multiple colliding pairs in one gap each get an independent choice while unrelated lines settle', () => {
    const base = 'a  https://a/\n';
    const stored = ['a  https://a/', 's0  https://s0/', 'x  https://sx/', 's1  https://s1/', 'y  https://sy/', ''].join('\n');
    const submitted = ['a  https://a/', 'd0  https://d0/', 'X  https://dx/', 'd1  https://d1/', 'Y  https://dy/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(2);
    expect(conflicts[0]).toMatchObject({ stored: { lines: ['x  https://sx/'], line: 3 }, submitted: { lines: ['X  https://dx/'], line: 3 } });
    expect(conflicts[1]).toMatchObject({ stored: { lines: ['y  https://sy/'], line: 5 }, submitted: { lines: ['Y  https://dy/'], line: 5 } });

    const mixed = mergedText(parts, ['stored', 'submitted']);
    expect(mixed).toBe(['a  https://a/', 's0  https://s0/', 'x  https://sx/', 's1  https://s1/', 'd0  https://d0/', 'd1  https://d1/', 'Y  https://dy/', ''].join('\n'));
    expect(documentErrors(mixed)).toEqual([]);

    const flipped = mergedText(parts, ['submitted', 'stored']);
    expect(flipped).toBe(['a  https://a/', 's0  https://s0/', 's1  https://s1/', 'y  https://sy/', 'd0  https://d0/', 'X  https://dx/', 'd1  https://d1/', ''].join('\n'));
    expect(documentErrors(flipped)).toEqual([]);
  });

  test('shared lines at the gap settle once beside an isolated colliding pair', () => {
    const base = 'a  https://a/\n';
    const stored = ['a  https://a/', '\\ shared', 'same  https://same/', 'dup  https://s/', 'sOnly  https://so/', ''].join('\n');
    const submitted = ['a  https://a/', '\\ shared', 'same  https://same/', 'DUP  https://d/', 'dOnly  https://do/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    expect(mergeConflicts(parts)).toHaveLength(1);
    expect(mergedText(parts, ['stored'])).toBe(['a  https://a/', '\\ shared', 'same  https://same/', 'dup  https://s/', 'sOnly  https://so/', 'dOnly  https://do/', ''].join('\n'));
    expect(mergedText(parts, ['submitted'])).toBe(['a  https://a/', '\\ shared', 'same  https://same/', 'sOnly  https://so/', 'DUP  https://d/', 'dOnly  https://do/', ''].join('\n'));
  });
});

describe('cross-gap collision isolation and placement (G18, F4)', () => {
  test('same F4 name inserted at different gaps forms one conflict placing the chosen line at its own gap', () => {
    const base = ['\\ Work', 'a  https://a/', '', '\\ Home', 'b  https://b/', ''].join('\r\n');
    const stored = ['\\ Work', 'a  https://a/', 'docs  https://work-docs/', '', '\\ Home', 'b  https://b/', ''].join('\r\n');
    const submitted = ['\\ Work', 'a  https://a/', '', '\\ Home', 'b  https://b/', 'Docs  https://home-docs/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      stored: { lines: ['docs  https://work-docs/'], line: 3 },
      submitted: { lines: ['Docs  https://home-docs/'], line: 6 },
    });

    const keepStored = mergedText(parts, ['stored']);
    expect(keepStored).toBe(['\\ Work', 'a  https://a/', 'docs  https://work-docs/', '', '\\ Home', 'b  https://b/', ''].join('\n'));
    expect(documentErrors(keepStored)).toEqual([]);

    const keepSubmitted = mergedText(parts, ['submitted']);
    expect(keepSubmitted).toBe(['\\ Work', 'a  https://a/', '', '\\ Home', 'b  https://b/', 'Docs  https://home-docs/', ''].join('\n'));
    expect(documentErrors(keepSubmitted)).toEqual([]);
  });

  test('symmetric direction: submitted inserts earlier than stored, and surrounding additions at both gaps survive', () => {
    const base = 'a  https://a/\nb  https://b/\n';
    const stored = ['a  https://a/', 'b  https://b/', '\\ stored note', 'x  https://sx/', 's-keep  https://sk/', ''].join('\n');
    const submitted = ['\\ draft note', 'x  https://dx/', 'd-keep  https://dk/', 'a  https://a/', 'b  https://b/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      stored: { lines: ['x  https://sx/'], line: 4 },
      submitted: { lines: ['x  https://dx/'], line: 2 },
    });

    expect(mergedText(parts, ['stored'])).toBe(['\\ draft note', 'd-keep  https://dk/', 'a  https://a/', 'b  https://b/', '\\ stored note', 'x  https://sx/', 's-keep  https://sk/', ''].join('\n'));
    expect(mergedText(parts, ['submitted'])).toBe(['\\ draft note', 'x  https://dx/', 'd-keep  https://dk/', 'a  https://a/', 'b  https://b/', '\\ stored note', 's-keep  https://sk/', ''].join('\n'));
  });

  test('identical mapping lines inserted at different gaps form one conflict and never leave a duplicate', () => {
    const base = 'a  https://a/\nb  https://b/\n';
    const stored = 'same  https://same/\na  https://a/\nb  https://b/\n';
    const submitted = 'a  https://a/\nb  https://b/\nsame  https://same/\n';

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      stored: { lines: ['same  https://same/'], line: 1 },
      submitted: { lines: ['same  https://same/'], line: 3 },
    });

    const keepStored = mergedText(parts, ['stored']);
    expect(keepStored).toBe(stored);
    expect(documentErrors(keepStored)).toEqual([]);

    const keepSubmitted = mergedText(parts, ['submitted']);
    expect(keepSubmitted).toBe(submitted);
    expect(documentErrors(keepSubmitted)).toEqual([]);
  });

  test('multiple cross-gap and same-gap collisions plus a base-line conflict order by first appearance and allow independent choices', () => {
    const base = 'a  https://a/\nb  https://b/\nc  https://c/\nd  https://d/\n';
    const stored = ['p  https://sp/', 'a  https://a/', 'b  https://sb/', 'c  https://c/', 'q  https://sq/', 'd  https://d/', ''].join('\n');
    const submitted = ['a  https://a/', 'b  https://db/', 'c  https://c/', 'q  https://dq/', 'd  https://d/', 'p  https://dp/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(3);
    // Conflict 0: p (cross-gap, first appears at top), Conflict 1: b (base replacement), Conflict 2: q (same gap between c and d).
    expect(conflicts[0]).toMatchObject({ stored: { lines: ['p  https://sp/'], line: 1 }, submitted: { lines: ['p  https://dp/'], line: 6 } });
    expect(conflicts[1]).toMatchObject({ stored: { lines: ['b  https://sb/'], line: 3 }, submitted: { lines: ['b  https://db/'], line: 2 } });
    expect(conflicts[2]).toMatchObject({ stored: { lines: ['q  https://sq/'], line: 5 }, submitted: { lines: ['q  https://dq/'], line: 4 } });

    const allSides: MergeSide[] = ['stored', 'submitted'];
    for (const c0 of allSides) {
      for (const c1 of allSides) {
        for (const c2 of allSides) {
          const out = mergedText(parts, [c0, c1, c2]);
          expect(documentErrors(out)).toEqual([]);
        }
      }
    }
    expect(mergedText(parts, ['submitted', 'stored', 'submitted'])).toBe(['a  https://a/', 'b  https://sb/', 'c  https://c/', 'q  https://dq/', 'd  https://d/', 'p  https://dp/', ''].join('\n'));
  });
});

describe('both sides removed a base mapping and both re-inserted its name (G18, F4)', () => {
  test('both moved and rewrote the same base mapping to different gaps: one conflict instead of two against no line', () => {
    const base = ['\\ First', 'old  https://old/', 'a  https://a/', '\\ Second', 'b  https://b/', ''].join('\n');
    const stored = ['\\ First', 'a  https://a/', 'old  https://stored-moved/', '\\ Second', 'b  https://b/', ''].join('\n');
    const submitted = ['\\ First', 'a  https://a/', '\\ Second', 'b  https://b/', 'Old  https://draft-moved/', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      stored: { lines: ['old  https://stored-moved/'], line: 3 },
      submitted: { lines: ['Old  https://draft-moved/'], line: 5 },
    });

    expect(mergedText(parts, ['stored'])).toBe(stored);
    expect(mergedText(parts, ['submitted'])).toBe(submitted);
    expect(documentErrors(mergedText(parts, ['stored']))).toEqual([]);
    expect(documentErrors(mergedText(parts, ['submitted']))).toEqual([]);
  });

  test('both moved and rewrote the same base mapping to the same gap: one conflict between the two lines', () => {
    const base = 'old  https://old/\na  https://a/\n';
    const stored = 'a  https://a/\nold  https://stored-new/\n';
    const submitted = 'a  https://a/\nOLD  https://draft-new/\n';

    const parts = mergeTexts(base, submitted, stored);
    const conflicts = mergeConflicts(parts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      stored: { lines: ['old  https://stored-new/'], line: 2 },
      submitted: { lines: ['OLD  https://draft-new/'], line: 2 },
    });
    expect(mergedText(parts, ['stored'])).toBe(stored);
    expect(mergedText(parts, ['submitted'])).toBe(submitted);
  });
});

describe('exclusions and guards (G17, G18, F4)', () => {
  test('a mapping inside a base-line replacement run is not paired into a cross-gap collision; G17 catches any repeat', () => {
    const base = 'a  https://a/\nb  https://b/\nc  https://c/\n';
    // Stored replaces `a` with `x`; draft inserts `x` at the end.
    const stored = 'x  https://stored-renamed/\nb  https://b/\nc  https://c/\n';
    const submitted = 'a  https://a/\nb  https://b/\nc  https://c/\nx  https://draft-added/\n';

    const parts = mergeTexts(base, submitted, stored);
    expect(mergeConflicts(parts)).toHaveLength(0);
    const out = mergedText(parts, []);
    expect(out).toBe('x  https://stored-renamed/\nb  https://b/\nc  https://c/\nx  https://draft-added/\n');
    expect(documentErrors(out)).toEqual([{ line: 4, problem: 'repeated-name', heldBy: 1 }]);
  });

  test('an unreadable legacy duplicate in stored is not a mapping line and is not paired as a collision', () => {
    const base = ['x  https://old/', 'p  https://p/', 'x  https://dup/', 'a  https://a/', 'b  https://b/', 'c  https://c/'].join('\n');
    const submitted = ['p  https://p/', 'a  https://a/', 'x  https://new/', 'b  https://b/', 'c  https://c/'].join('\n');
    const stored = ['x  https://old/', 'a  https://a/', 'b  https://b/', 'c  https://c/', 'p  https://p/', 'x  https://dup/'].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    // Line 6 of stored (`x  https://dup/`) is unreadable (repeated-name, held by line 1), so it must not pair with submitted's `x  https://new/`.
    for (const conflict of mergeConflicts(parts)) {
      expect(conflict.stored.lines).not.toEqual(['x  https://dup/']);
    }
  });

  test('non-mapping lines (comments, blank lines, unreadable lines) never trigger name-collision conflicts across gaps', () => {
    const base = 'a  https://a/\nb  https://b/\n';
    const stored = ['\\ note', 'badline', 'a  https://a/', 'b  https://b/', ''].join('\n');
    const submitted = ['a  https://a/', 'b  https://b/', '\\ note', 'badline', ''].join('\n');

    const parts = mergeTexts(base, submitted, stored);
    expect(mergeConflicts(parts)).toHaveLength(0);
  });

  test('mergedText throws if any colliding-pair conflict choice is missing', () => {
    const base = 'a  https://a/\nb  https://b/\n';
    const stored = 'x  https://sx/\na  https://a/\nb  https://b/\n';
    const submitted = 'a  https://a/\nb  https://b/\nx  https://dx/\n';

    const parts = mergeTexts(base, submitted, stored);
    expect(mergeConflicts(parts)).toHaveLength(1);
    expect(() => mergedText(parts, [])).toThrow();
  });
});
