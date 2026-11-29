// The three-way line merge of a Text view Save refused because the stored document changed (G18; How
// G17/G18/G20/G21): of the base the view loaded, the text it submitted, and the stored text. Lines are compared
// by content without their endings, so a CRLF base and stored text meet the LF text a text area gives (S14),
// and each side is paired with the base by the exact line diff (`line-diff.ts`), which gives that side's
// changes: runs of base lines, possibly none, replaced by the side's lines.
//
// Two changes, one from each side, meet when they share a base line, when one inserts at a gap strictly inside
// the other's run, or when both insert at the same gap. Changes that only touch do not: an insertion where the
// other side's run starts goes before it, one where it ends goes after it, and changes to neighbouring lines are
// both kept. Changes that meet in a chain form one region, and each side's version of it is that side's whole
// text for the region's base lines, the lines it left alone included, so choosing a version drops nothing of
// that side. A region whose two versions hold the same lines is a change both sides made alike, brought in
// once. Two insertions at one gap are brought in together: the stored side's lines, then those of the submitted
// text the line diff of the two leaves unpaired, so the lines it pairs, which both inserted, are there once (a
// Save that landed without its reply comes back once however much was typed after it) and every other line of
// both is kept, the stored side's first.
//
// Among those unpaired same-gap additions and the lines one side inserted, replacing no base line, in a region
// the other left alone, a mapping line from one side that shares a name (F4) with a mapping line from the other
// forms one conflict of those two lines alone: the chosen line stays where its side put it (the first position
// carries the conflict with `at` set to its side, and the second carries a `placement` referencing that conflict)
// and the lines around both are kept as before, also where both sides removed a base mapping with that name, in
// place of each line's conflict with no line.
//
// A move is a removal and an insertion, so a mapping line one view moved or re-added and the other deleted would
// come back as a lone insertion, and a deletion saved in one view would be undone silently by the other (G18).
// So the names, as F4 compares them, of the mapping lines both sides removed (base lines a change of each side
// replaces, as the line diff pairs lines by content, whatever the region comes to) are gathered first, since the
// re-add can come before the removal; then each unpaired line one side alone inserted that carries such a name
// is offered as a conflict of its own between that line and no line, the lines around it settled as before.
import { comparableLineName, comparableName, readDocument, type ReadLine } from './grammar';
import { lineChanges, type LineChange } from './line-diff';
import { splitLines } from './lines';

export type MergeSide = 'stored' | 'submitted';

/** One side's version of a conflict: its lines, and where they are in that side's own text. */
export interface MergeVersion {
  lines: string[];
  /** The number, from 1, of the version's first line in its side's text; with no lines, of the line that follows where they were. */
  line: number;
}

/**
 * One logical conflict offered for a single choice between the stored document and the draft. When `at` is set,
 * this part sits at that side's insertion slot and emits its lines only when `at` is chosen; the other side's
 * lines sit at a matching `placement` part referencing this conflict's index.
 */
export interface MergeConflict {
  kind: 'conflict';
  stored: MergeVersion;
  submitted: MergeVersion;
  at?: MergeSide;
}

/** A part of the merge, in document order: settled lines, a logical conflict, or a paired side's placement slot. */
export type MergePart =
  | { kind: 'settled'; lines: string[] }
  | MergeConflict
  | { kind: 'placement'; conflict: number; side: MergeSide; lines: string[] };

type SideChange = LineChange & { side: MergeSide };

/** Changes that meet, over base lines `start` to `end`; `at`, where the region begins in each side's text, from 1. */
interface Region {
  start: number;
  end: number;
  changes: SideChange[];
  at: Record<MergeSide, number>;
  /** Each side's version, when both sides changed the region. */
  versions?: Record<MergeSide, MergeVersion>;
}

/** A colliding pair of pure-insertion mapping lines sharing an F4 name, resolved by one logical conflict choice. */
interface CollisionPair {
  stored: MergeVersion;
  submitted: MergeVersion;
  /** Index among logical `MergeConflict` parts, assigned on first appearance in document order; -1 until emitted. */
  conflict: number;
}

/** An insertion line eligible for F4 name-collision pairing across or within gaps. */
interface Candidate {
  text: string;
  side: MergeSide;
  line: number;
  otherLine: number;
  pair?: CollisionPair;
}

type GapEntry = { kind: 'shared'; text: string } | { kind: 'only'; candidate: Candidate };

/** The logical conflicts of `parts`, in document order, matching the indices expected by `mergedText`. */
export function mergeConflicts(parts: readonly MergePart[]): MergeConflict[] {
  return parts.filter((part): part is MergeConflict => part.kind === 'conflict');
}

/**
 * The merge of `submitted`, a text written over `base`, with `stored`, the stored document now: settled lines,
 * logical conflicts, and placement slots in document order, consecutive settled lines in one part.
 */
export function mergeTexts(base: string, submitted: string, stored: string): MergePart[] {
  // An empty base splits as `['']`, so a side ending with a break matches that empty line as an insertion
  // while a side without a break replaces it; when both sides wrote non-empty text, strip each side's single
  // trailing line break against an empty base array so identical additions settle once and colliding names conflict.
  let baseLines = contents(base);
  let storedLines = contents(stored);
  let submittedLines = contents(submitted);
  let trailingBreak = false;
  if (base === '' && stored !== '' && submitted !== '') {
    const storedEndsBreak = storedLines.length > 1 && storedLines[storedLines.length - 1] === '';
    const submittedEndsBreak = submittedLines.length > 1 && submittedLines[submittedLines.length - 1] === '';
    baseLines = [];
    storedLines = storedEndsBreak ? storedLines.slice(0, -1) : storedLines;
    submittedLines = submittedEndsBreak ? submittedLines.slice(0, -1) : submittedLines;
    trailingBreak = (storedEndsBreak && submittedEndsBreak) || (submittedEndsBreak && submittedLines[submittedLines.length - 1] === '');
  }
  const regions = regionsOf(baseLines, storedLines, submittedLines);
  const removed = removedByBoth(base, regions);
  const { oneSidedInsertions, sharedGapEntries } = pairCollisions(regions, stored, submitted);

  // Pass 2: emit parts in document order.
  const parts: MergePart[] = [];
  let conflictCount = 0;
  const settle = (lines: readonly string[], from = 0, to = lines.length) => {
    if (from >= to) return;
    let last = parts[parts.length - 1];
    if (last?.kind !== 'settled') parts.push((last = { kind: 'settled', lines: [] }));
    for (let at = from; at < to; at++) last.lines.push(lines[at]!);
  };
  const emitPlacement = (pair: CollisionPair, side: MergeSide) => {
    if (pair.conflict === -1) {
      pair.conflict = conflictCount++;
      parts.push({ kind: 'conflict', stored: pair.stored, submitted: pair.submitted, at: side });
    } else {
      parts.push({ kind: 'placement', conflict: pair.conflict, side, lines: pair[side].lines });
    }
  };
  // A line `side` alone inserted, at `line` of its text: settled, unless it carries a name both sides removed;
  // then offered against no line, at `otherLine` of the other side's text.
  const insert = (text: string, side: MergeSide, line: number, otherLine: number) => {
    const name = removed.size === 0 ? null : comparableLineName(text);
    if (name === null || !removed.has(name)) return settle([text]);
    const inserted = { lines: [text], line };
    const none = { lines: [], line: otherLine };
    conflictCount++;
    parts.push(side === 'stored' ? { kind: 'conflict', stored: inserted, submitted: none } : { kind: 'conflict', stored: none, submitted: inserted });
  };
  const emitCandidate = (candidate: Candidate) => {
    if (candidate.pair !== undefined) emitPlacement(candidate.pair, candidate.side);
    else insert(candidate.text, candidate.side, candidate.line, candidate.otherLine);
  };

  let baseAt = 0;
  regions.forEach(({ start, end, changes, at, versions }, index) => {
    settle(baseLines, baseAt, start);
    baseAt = end;
    if (versions === undefined) {
      const pure = oneSidedInsertions.get(index);
      if (pure !== undefined) {
        pure.forEach(emitCandidate);
      } else {
        const { side, lines } = changes[0]!;
        lines.forEach((text, i) => insert(text, side, at[side] + i, at[other(side)]));
      }
    } else if (start === end) {
      for (const entry of sharedGapEntries.get(index)!) {
        if (entry.kind === 'shared') settle([entry.text]);
        else emitCandidate(entry.candidate);
      }
    } else if (sameLines(versions.stored.lines, versions.submitted.lines)) {
      settle(versions.stored.lines);
    } else {
      conflictCount++;
      parts.push({ kind: 'conflict', ...versions });
    }
  });
  settle(baseLines, baseAt);
  if (trailingBreak) settle(['']);
  return parts;
}

/**
 * Expands pure-insertion regions (one-sided `start === end` and shared-gap unpaired lines) and FIFO-pairs
 * mapping lines from opposite sides that share an F4 name, ignoring unreadable legacy duplicates.
 */
function pairCollisions(
  regions: readonly Region[],
  stored: string,
  submitted: string,
): { oneSidedInsertions: Map<number, Candidate[]>; sharedGapEntries: Map<number, GapEntry[]> } {
  const sideTexts = { stored, submitted };
  const sideReads: Partial<Record<MergeSide, ReadLine[]>> = {};
  const mappingNameAt = (side: MergeSide, line: number): string | null => {
    const read = (sideReads[side] ??= readDocument(sideTexts[side]).lines)[line - 1];
    return read?.kind === 'mapping' ? comparableName(read.mapping.name) : null;
  };
  const candidatesByName: Record<MergeSide, Map<string, Candidate[]>> = { stored: new Map(), submitted: new Map() };
  const recordCandidate = (candidate: Candidate) => {
    const name = mappingNameAt(candidate.side, candidate.line);
    if (name === null) return;
    let list = candidatesByName[candidate.side].get(name);
    if (list === undefined) candidatesByName[candidate.side].set(name, (list = []));
    list.push(candidate);
  };

  const oneSidedInsertions = new Map<number, Candidate[]>();
  const sharedGapEntries = new Map<number, GapEntry[]>();
  regions.forEach(({ start, end, changes, at, versions }, index) => {
    if (versions === undefined) {
      if (start !== end) return;
      const { side, lines } = changes[0]!;
      const list: Candidate[] = lines.map((text, i) => ({ text, side, line: at[side] + i, otherLine: at[other(side)] }));
      list.forEach(recordCandidate);
      oneSidedInsertions.set(index, list);
    } else if (start === end) {
      const entries: GapEntry[] = bothInserted(versions.stored.lines, versions.submitted.lines).map(({ text, only }) => {
        if (only === undefined) return { kind: 'shared', text };
        const candidate: Candidate = { text, side: only.side, line: at[only.side] + only.at, otherLine: at[other(only.side)] + only.otherAt };
        recordCandidate(candidate);
        return { kind: 'only', candidate };
      });
      sharedGapEntries.set(index, entries);
    }
  });

  for (const [name, storedCandidates] of candidatesByName.stored) {
    const submittedCandidates = candidatesByName.submitted.get(name);
    if (submittedCandidates === undefined) continue;
    const count = Math.min(storedCandidates.length, submittedCandidates.length);
    for (let i = 0; i < count; i++) {
      const s = storedCandidates[i]!;
      const d = submittedCandidates[i]!;
      const pair: CollisionPair = {
        stored: { lines: [s.text], line: s.line },
        submitted: { lines: [d.text], line: d.line },
        conflict: -1,
      };
      s.pair = pair;
      d.pair = pair;
    }
  }
  return { oneSidedInsertions, sharedGapEntries };
}

/** Each side's changes against the base, joined into regions where they meet, in base order. */
function regionsOf(baseLines: readonly string[], storedLines: readonly string[], submittedLines: readonly string[]): Region[] {
  const changes = {
    stored: lineChanges(baseLines, storedLines).map((change) => ({ ...change, side: 'stored' as const })),
    submitted: lineChanges(baseLines, submittedLines).map((change) => ({ ...change, side: 'submitted' as const })),
  };
  const taken = { stored: 0, submitted: 0 };
  // The change next in base order: by its first base line, an insertion before a run that starts at its gap,
  // and of two insertions at one gap the stored side's first.
  const peek = (): SideChange | undefined => {
    const stored = changes.stored[taken.stored];
    const submitted = changes.submitted[taken.submitted];
    if (stored === undefined || submitted === undefined) return stored ?? submitted;
    if (stored.start !== submitted.start) return stored.start < submitted.start ? stored : submitted;
    return submitted.start === submitted.end && stored.start !== stored.end ? submitted : stored;
  };
  const regions: Region[] = [];
  // Each side's line count less the base's, over the changes already joined: where a base gap is in its text.
  const shift = { stored: 0, submitted: 0 };

  for (let first = peek(); first !== undefined; first = peek()) {
    taken[first.side]++;
    const region: SideChange[] = [first];
    const start = first.start;
    let end = first.end;
    for (let next = peek(); next !== undefined && joins(region, start, end, next); next = peek()) {
      taken[next.side]++;
      region.push(next);
      end = Math.max(end, next.end);
    }
    const at = { stored: start + shift.stored + 1, submitted: start + shift.submitted + 1 };
    const version = (side: MergeSide): MergeVersion => ({ lines: sideText(baseLines, region, side, start, end), line: at[side] });
    regions.push({ start, end, changes: region, at, versions: region.length === 1 ? undefined : { stored: version('stored'), submitted: version('submitted') } });
    for (const change of region) shift[change.side] += change.lines.length - (change.end - change.start);
  }
  return regions;
}

/**
 * The names, as F4 compares them, of the valid mapping lines both sides removed: the base lines that a change
 * of each side replaces, rewritten in place by one side or not. Unreadable base lines (such as a repeated-name
 * duplicate) are not mappings and never seed this set.
 */
function removedByBoth(base: string, regions: readonly Region[]): Set<string> {
  const removed = new Set<string>();
  let baseRead: ReadLine[] | undefined;
  for (const { start, end, changes, versions } of regions) {
    if (versions === undefined || start === end) continue;
    baseRead ??= readDocument(base).lines;
    // How many of the region's changes replace each of its base lines: a side's own changes never overlap.
    const replacing = new Int32Array(end - start);
    for (const change of changes) for (let at = change.start; at < change.end; at++) replacing[at - start]!++;
    for (let at = start; at < end; at++) {
      if (replacing[at - start] !== 2) continue;
      const line = baseRead[at];
      if (line?.kind === 'mapping') removed.add(comparableName(line.mapping.name));
    }
  }
  return removed;
}

function other(side: MergeSide): MergeSide {
  return side === 'stored' ? 'submitted' : 'stored';
}

/**
 * The merged text: the settled lines and, for each conflict in order, the version `choices` names, joined by
 * LF, as a text area holds them (S14). Every conflict needs its choice.
 */
export function mergedText(parts: readonly MergePart[], choices: readonly MergeSide[]): string {
  const lines: string[] = [];
  let conflict = 0;
  for (const part of parts) {
    if (part.kind === 'settled') {
      for (const line of part.lines) lines.push(line);
    } else if (part.kind === 'conflict') {
      const side = choices[conflict++];
      if (side === undefined) throw new Error(`no version chosen for conflict ${conflict}`);
      if (part.at === undefined || part.at === side) {
        for (const line of part[side].lines) lines.push(line);
      }
    } else {
      const side = choices[part.conflict];
      if (side === undefined) throw new Error(`no version chosen for conflict ${part.conflict + 1}`);
      if (side === part.side) {
        for (const line of part.lines) lines.push(line);
      }
    }
  }
  return lines.join('\n');
}

/** Each line's content, without its ending. */
function contents(text: string): string[] {
  return splitLines(text).map((line) => line.text);
}

/**
 * Whether `next`, the change next in base order, meets the region of changes merged so far, whose base lines run
 * from `start` to `end`. Every base line and every gap strictly inside such a run lies within one of the
 * region's changes, and a side's own changes never meet, so a change that meets the run meets one of the other
 * side's. A region without base lines is one insertion, which an insertion at its gap from the other side joins.
 */
function joins(region: readonly SideChange[], start: number, end: number, next: SideChange): boolean {
  if (start < end) return next.start < next.end ? next.start < end : start < next.start && next.start < end;
  const [only] = region;
  return region.length === 1 && only!.side !== next.side && next.start === start && next.end === start;
}

/**
 * A line of those both sides inserted at one gap, brought in together; `only` names the side that alone inserted
 * it, with its index in that side's insertion and, in the other side's, the index of the line that follows
 * where it would be.
 */
interface GapLine {
  text: string;
  only?: { side: MergeSide; at: number; otherAt: number };
}

/**
 * The lines the stored side and the submitted text inserted at one gap, brought in together: the stored side's,
 * then the submitted text's that the line diff of the two leaves unpaired, so the lines it pairs are there once
 * and the other lines of both are kept, the stored side's first, as *How* orders lines inserted at one gap
 * even where the submitted text put one of its own before a line both inserted.
 */
function bothInserted(stored: readonly string[], submitted: readonly string[]): GapLine[] {
  const changes = lineChanges(stored, submitted);
  const lines: GapLine[] = stored.map((text) => ({ text }));
  // The submitted insertion's line count less the stored one's, over the changes before: where a stored line is in it.
  let shift = 0;
  for (const change of changes) {
    const there = change.start + shift;
    for (let at = change.start; at < change.end; at++) lines[at] = { text: stored[at]!, only: { side: 'stored', at, otherAt: there } };
    change.lines.forEach((text, i) => lines.push({ text, only: { side: 'submitted', at: there + i, otherAt: stored.length } }));
    shift += change.lines.length - (change.end - change.start);
  }
  return lines;
}

/** `side`'s lines for base lines `start` to `end`: its changes in the region, and the base lines it left alone. */
function sideText(baseLines: readonly string[], region: readonly SideChange[], side: MergeSide, start: number, end: number): string[] {
  const lines: string[] = [];
  let at = start;
  for (const change of region) {
    if (change.side !== side) continue;
    for (; at < change.start; at++) lines.push(baseLines[at]!);
    for (const line of change.lines) lines.push(line);
    at = change.end;
  }
  for (; at < end; at++) lines.push(baseLines[at]!);
  return lines;
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, at) => line === b[at]);
}
