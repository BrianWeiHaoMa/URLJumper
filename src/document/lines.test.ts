import { expect, test } from 'vitest';
import {
  lineTextAt,
  resolveTargetLine,
  splitLines,
  storedLineAtTextAreaOffset,
  textAreaCaretPosition,
  textAreaGutterLabels,
  textAreaLineRange,
  textAreaLineStart,
} from './lines';

const rejoin = (document: string) => splitLines(document).map(({ text, ending }) => text + ending).join('');

test('LF and CRLF end lines, numbered from 1, and the text after the last break is a line', () => {
  const document = 'a https://a\r\nb https://b\nc https://c';
  expect(splitLines(document)).toEqual([
    { number: 1, text: 'a https://a', ending: '\r\n' },
    { number: 2, text: 'b https://b', ending: '\n' },
    { number: 3, text: 'c https://c', ending: '' },
  ]);
  expect(rejoin(document)).toBe(document);
});

test('a lone CR separates nothing', () => {
  expect(splitLines('a https://a\rb https://b')).toEqual([{ number: 1, text: 'a https://a\rb https://b', ending: '' }]);
});

test('a document ending with a break ends with an empty line', () => {
  expect(splitLines('a https://a\n')).toEqual([
    { number: 1, text: 'a https://a', ending: '\n' },
    { number: 2, text: '', ending: '' },
  ]);
  expect(splitLines('')).toEqual([{ number: 1, text: '', ending: '' }]);
});

test('a CR before CRLF stays in the line, and consecutive breaks make empty lines', () => {
  expect(splitLines('a\r\r\n\n\r\n')).toEqual([
    { number: 1, text: 'a\r', ending: '\r\n' },
    { number: 2, text: '', ending: '\n' },
    { number: 3, text: '', ending: '\r\n' },
    { number: 4, text: '', ending: '' },
  ]);
});

test('joining the lines gives back the document exactly', () => {
  for (const document of ['', '\n', '\r\n', '\r', 'x\r', '\\ h\r\nx https://x \\ n\n\n\t\r\ny https://y\r\n', 'a\n\r\nb\r\r\nc']) {
    expect(rejoin(document)).toBe(document);
  }
});

test("a line's start in a text area: each line before it counts its text and one character, whatever its ending", () => {
  const document = 'a  https://a/\r\nbb  https://b/\r\ncc  https://c/\r\n';
  const shown = document.replace(/\r\n?/g, '\n');
  for (const line of [1, 2, 3, 4]) {
    const start = textAreaLineStart(document, line);
    expect(start).toBe(shown.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0));
  }
  expect(textAreaLineStart(document, 3)).toBe(shown.indexOf('cc'));
});

test('a lone CR, which a text area shows as a break, keeps the line it is in: line 2 starts after it', () => {
  const document = 'x  https://x/\ry  https://y/\nlast  https://l/';
  expect(textAreaLineStart(document, 2)).toBe('x  https://x/\ny  https://y/\n'.length);
  // A CR before a CRLF is content too, and shown as a break of its own.
  expect(textAreaLineStart('a\r\r\nb', 2)).toBe('a\n\n'.length);
});

test('before the first line is the start; past the last line is the last line\'s start', () => {
  expect(textAreaLineStart('a\nb\nc', 0)).toBe(0);
  expect(textAreaLineStart('a\nb\nc', 1)).toBe(0);
  expect(textAreaLineStart('a\nb\nc', 999)).toBe(4);
  expect(textAreaLineStart('a\nb\n', 999)).toBe(4);
  expect(textAreaLineStart('', 5)).toBe(0);
});

test('textAreaLineRange selects exact [start, end] without the trailing line break', () => {
  expect(textAreaLineRange('a  https://a/\r\nbb  https://b/\r\ncc', 1)).toEqual({ start: 0, end: 13 });
  expect(textAreaLineRange('a  https://a/\r\nbb  https://b/\r\ncc', 2)).toEqual({ start: 14, end: 28 });
  expect(textAreaLineRange('a  https://a/\r\nbb  https://b/\r\ncc', 3)).toEqual({ start: 29, end: 31 });
  expect(textAreaLineRange('a\nb\n', 3)).toEqual({ start: 4, end: 4 });
  expect(textAreaLineRange('a\nb\nc', 0)).toEqual({ start: 0, end: 1 });
  expect(textAreaLineRange('a\nb\nc', 999)).toEqual({ start: 4, end: 5 });
});

test('textAreaCaretPosition gives 1-based line and column clamped to the text', () => {
  expect(textAreaCaretPosition('', 0)).toEqual({ line: 1, column: 1 });
  expect(textAreaCaretPosition('abc\ndef', 0)).toEqual({ line: 1, column: 1 });
  expect(textAreaCaretPosition('abc\ndef', 3)).toEqual({ line: 1, column: 4 });
  expect(textAreaCaretPosition('abc\ndef', 4)).toEqual({ line: 2, column: 1 });
  expect(textAreaCaretPosition('abc\ndef', 6)).toEqual({ line: 2, column: 3 });
  expect(textAreaCaretPosition('abc\ndef', -5)).toEqual({ line: 1, column: 1 });
  expect(textAreaCaretPosition('abc\ndef', 999)).toEqual({ line: 2, column: 4 });
});

test('storedLineAtTextAreaOffset maps clean textarea offsets back to stored-document lines, keeping lone CR in its line', () => {
  const crlf = 'a  https://a/\r\nbb  https://b/\r\ncc';
  expect(storedLineAtTextAreaOffset(crlf, -1)).toBe(1);
  expect(storedLineAtTextAreaOffset(crlf, 0)).toBe(1);
  expect(storedLineAtTextAreaOffset(crlf, 13)).toBe(1);
  expect(storedLineAtTextAreaOffset(crlf, 14)).toBe(2);
  expect(storedLineAtTextAreaOffset(crlf, 28)).toBe(2);
  expect(storedLineAtTextAreaOffset(crlf, 29)).toBe(3);
  expect(storedLineAtTextAreaOffset(crlf, 999)).toBe(3);

  const loneCr = 'x  https://x/\ry  https://y/\nlast  https://l/';
  // Both parts around the lone CR belong to stored line 1; line 2 starts after the LF.
  expect(storedLineAtTextAreaOffset(loneCr, 0)).toBe(1);
  expect(storedLineAtTextAreaOffset(loneCr, 'x  https://x/\n'.length)).toBe(1);
  expect(storedLineAtTextAreaOffset(loneCr, 'x  https://x/\ny  https://y/'.length)).toBe(1);
  expect(storedLineAtTextAreaOffset(loneCr, 'x  https://x/\ny  https://y/\n'.length)).toBe(2);
  expect(storedLineAtTextAreaOffset('a\r\r\nb', 'a\n\n'.length)).toBe(2);
  expect(storedLineAtTextAreaOffset('', 0)).toBe(1);
});

test('lineTextAt returns the exact line text without its ending, or undefined out of range', () => {
  const doc = 'a  https://a/\r\nb  https://b/ \\ note\rmore\nc  https://c/\n';
  expect(lineTextAt(doc, 0)).toBeUndefined();
  expect(lineTextAt(doc, 1)).toBe('a  https://a/');
  expect(lineTextAt(doc, 2)).toBe('b  https://b/ \\ note\rmore');
  expect(lineTextAt(doc, 3)).toBe('c  https://c/');
  expect(lineTextAt(doc, 4)).toBe('');
  expect(lineTextAt(doc, 5)).toBeUndefined();
});

test('resolveTargetLine locates shifted, repeated, lone-CR normalized, and edited fallback targets', () => {
  const draft = ['top1  https://t1/', 'top2  https://t2/', 'a  https://a/', 'b  https://b/', 'c  https://c/'].join('\n');
  // Shifted down by 2 lines.
  expect(resolveTargetLine(draft, 2, 'b  https://b/')).toBe(4);
  // Missing / edited target falls back to clamped line number.
  expect(resolveTargetLine(draft, 2, 'edited  https://b/')).toBe(2);
  expect(resolveTargetLine(draft, 99, 'edited  https://b/')).toBe(5);
  expect(resolveTargetLine(draft, 0, 'edited  https://b/')).toBe(1);
  // Without sourceText, uses clamped line directly.
  expect(resolveTargetLine(draft, 3)).toBe(3);

  // Repeated text picks the match nearest to the requested line, preferring earlier on tie.
  const repeated = ['dup', 'x', 'y', 'z', 'dup', 'w', 'dup'].join('\n');
  expect(resolveTargetLine(repeated, 4, 'dup')).toBe(5);
  expect(resolveTargetLine(repeated, 6, 'dup')).toBe(5); // tie: distance 1 to 5 and 7 -> earlier line 5
  expect(resolveTargetLine(repeated, 7, 'dup')).toBe(7);
  expect(resolveTargetLine(repeated, 2, 'dup')).toBe(1);

  // Lone-CR stored line normalized to LF rows in a textarea draft matches its first visual row.
  const normalizedDraft = ['prepended', 'a  https://a/ \\ note', 'continued', 'b  https://b/'].join('\n');
  expect(resolveTargetLine(normalizedDraft, 1, 'a  https://a/ \\ note\rcontinued')).toBe(2);
  // Against a stored document that still holds the lone CR, matches directly; with matchNormalized=false,
  // two separate LF lines (`broken\ncontinued`) are not mistaken for one lone-CR line (`broken\rcontinued`).
  const storedWithCr = 'prepended\na  https://a/ \\ note\rcontinued\nb  https://b/';
  expect(resolveTargetLine(storedWithCr, 1, 'a  https://a/ \\ note\rcontinued', false)).toBe(2);
  const storedDistinguish = 'top\nbroken\ncontinued\nx\ny\nz\nw\nbroken\rcontinued';
  expect(resolveTargetLine(storedDistinguish, 4, 'broken\rcontinued', false)).toBe(8);

  // Large lone-CR source against a large LF draft resolves linearly without quadratic blowup.
  const manyCr = `${'\r'.repeat(60_000)}broken`;
  const manyLf = `${'\n'.repeat(120_000)}broken`;
  const started = Date.now();
  expect(resolveTargetLine(manyLf, 1, manyCr)).toBe(60_001);
  expect(Date.now() - started).toBeLessThan(500);

  // Infinity clamps to the last line rather than line 1.
  expect(resolveTargetLine(draft, Infinity)).toBe(5);
});

test('textAreaGutterLabels leaves continuation rows blank for clean lone-CR lines and numbers edited lines directly', () => {
  const loneCrDoc = 'mail  https://mail.example/ \\ note\rcontinued\ncal  https://cal.example/\n';
  const normalized = loneCrDoc.replace(/\r\n?/g, '\n');
  expect(textAreaGutterLabels(normalized, loneCrDoc)).toEqual(['1', '', '2', '3']);
  // CR before CRLF and consecutive lone CRs each emit one blank continuation slot per lone CR.
  expect(textAreaGutterLabels('a\n\nb\n', 'a\r\r\nb\r\n')).toEqual(['1', '', '2', '3']);
  expect(textAreaGutterLabels('a\n\nb\n', 'a\r\rb\n')).toEqual(['1', '', '', '2']);
  // Once edited (no storedText passed), every textarea line is numbered 1..N.
  expect(textAreaGutterLabels(normalized)).toEqual(['1', '2', '3', '4']);
  expect(textAreaGutterLabels('')).toEqual(['1']);
});
