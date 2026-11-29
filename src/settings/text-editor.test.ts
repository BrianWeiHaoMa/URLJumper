import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Request } from '../requests';
import { dirtyLabel, formatGutterText, isSaveShortcut, outcomeText, resolveEditorTargetLine, resolveErrorJump, whatEnterDoes } from './text-editor';

function chromeAnsweringOnRequest() {
  const sent: { request: Request; answer(reply: unknown): void }[] = [];
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: (request: Request) => new Promise((answer) => sent.push({ request, answer })),
    },
  });
  return sent;
}

const keeping = () => import('./draft-keeping');
const STORED = 'a  https://a/\n';

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: 1_700_000_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('discardOwnDraft discards every held { view, number } name sequentially and clears unsaved state', async () => {
  const sent = chromeAnsweringOnRequest();
  const { keepDraft } = await keeping();
  const keeper = keepDraft(() => {}, () => {});

  // First draft-set succeeds (#1), second fails (#2), leaving both names held.
  keeper.edited('first', STORED, STORED);
  await vi.advanceTimersByTimeAsync(300);
  sent[0]!.answer({ kind: 'done' });
  await vi.advanceTimersByTimeAsync(0);

  keeper.edited('second', STORED, STORED);
  await vi.advanceTimersByTimeAsync(300);
  sent[1]!.answer({ kind: 'storage-failed', message: 'Quota exceeded' });
  await vi.advanceTimersByTimeAsync(0);

  const { view } = sent[0]!.request as { view: string };
  const resultPromise = keeper.discardOwnDraft();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent[2]!.request).toEqual({ kind: 'draft-discard', view, number: 1 });
  sent[2]!.answer({ kind: 'done' });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent[3]!.request).toEqual({ kind: 'draft-discard', view, number: 2 });
  sent[3]!.answer({ kind: 'done' });

  expect(await resultPromise).toEqual({ kind: 'discarded' });
  expect(keeper.unsaved(STORED)).toBe(false);
});

test('discardOwnDraft cancels a pending coalesced edit without sending draft-set', async () => {
  const sent = chromeAnsweringOnRequest();
  const { keepDraft } = await keeping();
  const keeper = keepDraft(() => {}, () => {});

  keeper.edited('unsent', STORED, STORED);
  const result = await keeper.discardOwnDraft();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(result).toEqual({ kind: 'discarded' });
  expect(sent).toEqual([]);
  expect(keeper.unsaved(STORED)).toBe(false);
});

test('discardOwnDraft returns stale and preserves edits typed while discard is in flight', async () => {
  const sent = chromeAnsweringOnRequest();
  const { keepDraft } = await keeping();
  const keeper = keepDraft(() => {}, () => {});

  keeper.edited('first', STORED, STORED);
  await vi.advanceTimersByTimeAsync(300);
  sent[0]!.answer({ kind: 'done' });
  await vi.advanceTimersByTimeAsync(0);

  const discarding = keeper.discardOwnDraft();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent[1]!.request).toMatchObject({ kind: 'draft-discard', number: 1 });

  keeper.edited('typed-during-discard', STORED, STORED);
  sent[1]!.answer({ kind: 'done' });
  expect(await discarding).toEqual({ kind: 'stale' });
  expect(keeper.unsaved(STORED)).toBe(true);
  expect(keeper.unsavedEdit(STORED)?.text).toBe('typed-during-discard');
});

test('discardOwnDraft surfaces storage-failed and keeps unsaved state intact on refusal', async () => {
  const sent = chromeAnsweringOnRequest();
  const { keepDraft } = await keeping();
  const keeper = keepDraft(() => {}, () => {});

  keeper.edited('first', STORED, STORED);
  await vi.advanceTimersByTimeAsync(300);
  sent[0]!.answer({ kind: 'done' });
  await vi.advanceTimersByTimeAsync(0);

  const discarding = keeper.discardOwnDraft();
  await vi.advanceTimersByTimeAsync(0);
  sent[1]!.answer({ kind: 'storage-failed', message: 'Disk full' });
  expect(await discarding).toEqual({ kind: 'storage-failed', message: 'Disk full' });
  expect(keeper.unsaved(STORED)).toBe(true);
});

test('discardOwnDraft clears any resend queued by draftRemoved while discard was in flight', async () => {
  const sent = chromeAnsweringOnRequest();
  const { keepDraft } = await keeping();
  const keeper = keepDraft(() => {}, () => {});

  keeper.edited('draft  https://draft/', STORED, STORED);
  await vi.advanceTimersByTimeAsync(300);
  sent[0]!.answer({ kind: 'done' });
  await vi.advanceTimersByTimeAsync(0);

  const discarding = keeper.discardOwnDraft();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent[1]!.request).toMatchObject({ kind: 'draft-discard', number: 1 });

  // Another tab saves its newer draft while A's discard is in flight: draftRemoved tries to re-queue A's text.
  keeper.draftRemoved({ text: 'new  https://new/', base: STORED, time: 1_700_000_001_000, view: 'other', number: 1 }, 'new  https://new/');
  sent[1]!.answer({ kind: 'done' });
  expect(await discarding).toEqual({ kind: 'discarded' });

  // Advancing past the coalescing window must NOT resurrect the discarded draft.
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent).toHaveLength(2);
  expect(keeper.unsaved('new  https://new/')).toBe(false);
});

test('refused discardOwnDraft reschedules a pending coalesced edit', async () => {
  const sent = chromeAnsweringOnRequest();
  const { keepDraft } = await keeping();
  const keeper = keepDraft(() => {}, () => {});

  keeper.edited('prior  https://prior/', STORED, STORED);
  await vi.advanceTimersByTimeAsync(300);
  sent[0]!.answer({ kind: 'done' });
  await vi.advanceTimersByTimeAsync(0);

  // Newer edit is inside the 300ms coalescing window when Discard starts and Chrome refuses remove.
  keeper.edited('latest  https://latest/', STORED, STORED);
  const discarding = keeper.discardOwnDraft();
  await vi.advanceTimersByTimeAsync(0);
  sent[1]!.answer({ kind: 'storage-failed', message: 'Remove refused' });
  expect(await discarding).toEqual({ kind: 'storage-failed', message: 'Remove refused' });

  // The pending edit must be rescheduled and sent after the coalescing window.
  await vi.advanceTimersByTimeAsync(300);
  expect(sent[2]?.request).toMatchObject({ kind: 'draft-set', text: 'latest  https://latest/' });
});

test('isSaveShortcut matches only plain non-composing Ctrl/Meta+S', () => {
  const base = { key: 's', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false };
  expect(isSaveShortcut({ ...base, ctrlKey: true })).toBe(true);
  expect(isSaveShortcut({ ...base, metaKey: true, key: 'S' })).toBe(true);
  expect(isSaveShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
  expect(isSaveShortcut({ ...base, ctrlKey: true, altKey: true })).toBe(false);
  expect(isSaveShortcut({ ...base, ctrlKey: true, isComposing: true })).toBe(false);
  expect(isSaveShortcut({ ...base, ctrlKey: true, key: 'Process' })).toBe(false);
  expect(isSaveShortcut({ ...base, ctrlKey: true, key: 'a' })).toBe(false);
  expect(isSaveShortcut(base)).toBe(false);
});

test('outcomeText announces singular and plural error counts and dirtyLabel distinguishes imports', () => {
  expect(outcomeText({ kind: 'errors', errors: [{ line: 2, problem: 'needs-name-and-url' }] })).toBe('Not saved: 1 error');
  expect(
    outcomeText({
      kind: 'errors',
      errors: [
        { line: 2, problem: 'needs-name-and-url' },
        { line: 5, problem: 'no-scheme' },
      ],
    }),
  ).toBe('Not saved: 2 errors');
  expect(dirtyLabel(null)).toBe('Unsaved changes');
  expect(dirtyLabel('backup.txt')).toBe('Imported backup.txt — not saved');
  expect(outcomeText({ kind: 'failed', message: 'Quota exceeded' })).toBe('Not saved: your text is kept as you typed it. Chrome said: Quota exceeded');
  expect(outcomeText({ kind: 'failed', message: "URLJumper's service worker did not reply.", noReply: true })).toBe(
    'URLJumper did not get a reply, so your save may or may not have finished; your text is still here.',
  );
});

test('resolveErrorJump revalidates synchronously and maps to the updated line number', () => {
  // Original error was at line 2; user inserted a blank line at top so it is now line 3.
  const shifted = resolveErrorJump('\na  https://a/\nbroken\n', 0, 2);
  expect(shifted.targetLine).toBe(3);
  expect(shifted.errors).toEqual([{ line: 3, problem: 'needs-name-and-url' }]);

  // Fixing line 1 and adding an error on line 3 keeps line 2's stale button pointing at line 2.
  const keptLine = resolveErrorJump('a  https://a/\nsecond-error\nthird-error', 1, 2);
  expect(keptLine.targetLine).toBe(2);

  const fixed = resolveErrorJump('a  https://a/\n', 0, 2);
  expect(fixed.targetLine).toBeNull();
  expect(fixed.errors).toEqual([]);
});

test('whatEnterDoes reports discarding while Discard changes is in flight', () => {
  const state = { loaded: true, saving: false, discarding: true, offered: false, waiting: null, asking: false };
  expect(whatEnterDoes('discard', state)).toBe('Discarding · Enter does nothing until it finishes');
  expect(whatEnterDoes('save', state)).toBe('Discarding · Enter does nothing until it finishes');
  expect(whatEnterDoes('discard', { ...state, discarding: false })).toBe('Enter discards unsaved changes');
});

test('resolveEditorTargetLine keeps clean stored lines, text-matches modified drafts, and preserves direct transfer coordinates', () => {
  const stored = 'a  https://a/\nb  https://b/\nc  https://c/\n';
  const prependedDraft = 'top1  https://t1/\ntop2  https://t2/\na  https://a/\nb  https://b/\nc  https://c/\n';
  const cleanArea = { value: stored };
  const dirtyArea = { value: prependedDraft };

  // Clean editor with concurrent prepend and explicit source text locates shifted line in stored document.
  expect(resolveEditorTargetLine({ value: prependedDraft }, { line: 2, text: 'b  https://b/' }, prependedDraft, null, prependedDraft)).toEqual({
    line: 4,
    document: prependedDraft,
  });

  // Dirty draft with bare numeric stored target captures stored line 2 ('b  https://b/') and locates line 4 in draft.
  expect(resolveEditorTargetLine(dirtyArea, { line: 2 }, null, null, stored)).toEqual({
    line: 4,
    document: prependedDraft,
  });

  // Dirty transferred draft (`direct: true`) keeps line 2 directly in draft coordinates without re-resolving against storedText.
  expect(resolveEditorTargetLine(dirtyArea, { line: 2, direct: true }, null, null, stored)).toEqual({
    line: 2,
    document: prependedDraft,
  });

  // Clean editor with bare numeric target uses stored document directly.
  expect(resolveEditorTargetLine(cleanArea, { line: 2 }, stored, null, stored)).toEqual({
    line: 2,
    document: stored,
  });
});

test('formatGutterText preserves blank continuation rows as spaces so each row keeps its line height', () => {
  expect(formatGutterText(['1', '', '2', '3'])).toBe('1\n \n2\n3');
});
