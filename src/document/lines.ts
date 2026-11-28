// The stored document as numbered lines. Lines end at LF or CRLF only (a lone CR is content), are
// numbered from 1, and the text after the last line break is a line, empty when the document ends with one.
// Every line keeps its exact text and its own ending, so joining them gives back the document byte for byte.

export type LineEnding = '\r\n' | '\n' | '';

export interface Line {
  number: number;
  /** The line's exact text: its content without its line ending. */
  text: string;
  ending: LineEnding;
}

export function splitLines(document: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (let breakAt = document.indexOf('\n'); breakAt !== -1; breakAt = document.indexOf('\n', start)) {
    const crlf = document[breakAt - 1] === '\r';
    lines.push({
      number: lines.length + 1,
      text: document.slice(start, crlf ? breakAt - 1 : breakAt),
      ending: crlf ? '\r\n' : '\n',
    });
    start = breakAt + 1;
  }
  lines.push({ number: lines.length + 1, text: document.slice(start), ending: '' });
  return lines;
}

/**
 * Where line `line` of `document` starts and ends in a text area that holds it, in UTF-16 code units, without
 * its line break: a text area turns CRLF and a lone CR into LF (S14), so each line before it takes its exact
 * text and one character. Before the first line, the first line; past the last, the last line.
 */
export function textAreaLineRange(document: string, line: number): { start: number; end: number } {
  const lines = splitLines(document);
  const index = Math.max(0, Math.min(line, lines.length) - 1);
  let start = 0;
  for (let i = 0; i < index; i++) start += lines[i]!.text.length + 1;
  return { start, end: start + lines[index]!.text.length };
}

/**
 * Where line `line` of `document` starts in a text area that holds it, in UTF-16 code units, as a caret is
 * placed: a text area turns CRLF and a lone CR into LF (S14), so each line before it takes its exact text
 * and one character. Before the first line, the first line's start; past the last, the last line's start.
 */
export function textAreaLineStart(document: string, line: number): number {
  return textAreaLineRange(document, line).start;
}

/**
 * The 1-based line and column of UTF-16 offset `offset` inside a text area's LF-normalized value.
 * Offsets before 0 clamp to line 1, col 1; offsets past the end clamp to the end of the text.
 */
export function textAreaCaretPosition(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lineStart = 0;
  for (let next = text.indexOf('\n'); next !== -1 && next < clamped; next = text.indexOf('\n', next + 1)) {
    line++;
    lineStart = next + 1;
  }
  return { line, column: clamped - lineStart + 1 };
}

/**
 * The 1-based line number in stored `document` (where lone CR stays line content, F4/S14) corresponding to
 * UTF-16 offset `offset` inside a clean text area holding `document`.
 */
export function storedLineAtTextAreaOffset(document: string, offset: number): number {
  const lines = splitLines(document);
  if (offset <= 0) return 1;
  let start = 0;
  for (const line of lines) {
    const end = start + line.text.length;
    if (offset <= end) return line.number;
    start = end + 1;
  }
  return lines[lines.length - 1]!.number;
}
