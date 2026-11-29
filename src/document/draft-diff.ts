// Pure line-diff summary and bounded preview for an unsaved Text view draft against its base (G19, L2, R2).
import { lineChanges } from './line-diff';
import { splitLines } from './lines';

/** Maximum changed lines included in a draft preview before truncating with a count. */
export const DEFAULT_DRAFT_PREVIEW_LIMIT = 40;

export interface DraftDiffLine {
  kind: 'added' | 'removed';
  /** 1-based line number in `base` (for `removed`) or `draft` (for `added`). */
  line: number;
  text: string;
}

export interface DraftDiff {
  added: number;
  removed: number;
  /** True when `base` and `draft` differ only in line endings (such as CRLF to LF) or a trailing line break. */
  lineEndingsOnly: boolean;
  /** True when `base` contains CRLF and `draft` does not. */
  crlfToLf: boolean;
  preview: DraftDiffLine[];
  /** Number of changed lines omitted from `preview` due to `maxPreviewLines`. */
  omitted: number;
}

/** Splits `text` into EOL-free lines, treating a final line break as terminating the last line. */
function diffLines(text: string): string[] {
  if (text === '') return [];
  const raw = splitLines(text);
  const last = raw[raw.length - 1];
  if (last !== undefined && last.text === '' && last.ending === '') {
    return raw.slice(0, -1).map((line) => line.text);
  }
  return raw.map((line) => line.text);
}

/**
 * Summarizes how `draft` differs from its `base` (never against a newer stored document) with a bounded
 * list of changed lines for preview.
 */
export function draftDiff(base: string, draft: string, maxPreviewLines = DEFAULT_DRAFT_PREVIEW_LIMIT): DraftDiff {
  const baseLines = diffLines(base);
  const draftLines = diffLines(draft);
  const changes = lineChanges(baseLines, draftLines);
  let added = 0;
  let removed = 0;
  const preview: DraftDiffLine[] = [];
  let omitted = 0;
  let delta = 0;
  const limit = Math.max(0, maxPreviewLines);

  for (const change of changes) {
    const removedCount = change.end - change.start;
    removed += removedCount;
    for (let k = 0; k < removedCount; k++) {
      if (preview.length < limit) {
        preview.push({ kind: 'removed', line: change.start + 1 + k, text: baseLines[change.start + k]! });
      } else {
        omitted++;
      }
    }
    const draftStart = change.start + delta;
    added += change.lines.length;
    for (let k = 0; k < change.lines.length; k++) {
      if (preview.length < limit) {
        preview.push({ kind: 'added', line: draftStart + 1 + k, text: change.lines[k]! });
      } else {
        omitted++;
      }
    }
    delta += change.lines.length - removedCount;
  }

  const lineEndingsOnly = added === 0 && removed === 0 && base !== draft;
  const crlfToLf = lineEndingsOnly && base.includes('\r\n') && !draft.includes('\r\n');
  return { added, removed, lineEndingsOnly, crlfToLf, preview, omitted };
}

/** Human-readable one-line summary of a `DraftDiff` (`+X lines, −Y lines`, or line-ending-only note). */
export function formatDraftDiffSummary(diff: Pick<DraftDiff, 'added' | 'removed' | 'lineEndingsOnly' | 'crlfToLf'>): string {
  if (diff.lineEndingsOnly) {
    return diff.crlfToLf ? 'Line endings only (CRLF to LF)' : 'Line endings only';
  }
  const addedWord = diff.added === 1 ? 'line' : 'lines';
  const removedWord = diff.removed === 1 ? 'line' : 'lines';
  return `+${diff.added} ${addedWord}, \u2212${diff.removed} ${removedWord}`;
}
