import { describe, expect, test } from 'vitest';
import { EXAMPLE_DOCUMENT } from '../document/example';
import type { UndoReply, UndoRequest } from '../requests';
import { confirmationText, insertedOutcome, lineMoved, loadedExampleOutcome, movedOutcome, offersUndo, outcomeOfUndo, removedOutcome, rewrittenOutcome, undoFooter, undoLabel, type Outcome } from './outcomes';

const LINE = 'stocks               https://s.example/   \\ daily';
const FORMER = 'stock  https://s.example/';

/** `outcome`'s Undo, failing for an outcome that offers none. */
function undoOf(outcome: Outcome): UndoRequest {
  if (!('undo' in outcome)) throw new Error(`no undo for ${outcome.kind}`);
  return outcome.undo;
}

describe('each stored change offers the inverse request as its Undo, built from the reply alone (G15)', () => {
  test("an insert's Undo removes its line, handing back the ending it gave the line before (G12)", () => {
    const endingGiven = { text: 'last  l:1\r', ending: '\r\n' } as const;
    const saved = insertedOutcome({ kind: 'applied', line: 4, text: LINE, headingMissing: false, endingGiven });
    expect(saved).toEqual({ kind: 'saved', name: 'stocks', line: 4, headingMissing: false, undo: { kind: 'undo', act: 'remove', line: 4, text: LINE, endingGiven } });
    expect(undoOf(insertedOutcome({ kind: 'applied', line: 2, text: LINE, headingMissing: true }))).toEqual({ kind: 'undo', act: 'remove', line: 2, text: LINE });
  });

  test("a rewrite's Undo restores the line's former exact text, never values formatted again, and carries retiredUsage when present", () => {
    expect(rewrittenOutcome({ kind: 'applied', line: 7, text: LINE }, FORMER)).toEqual({
      kind: 'rewritten',
      name: 'stocks',
      line: 7,
      undo: { kind: 'undo', act: 'restore', line: 7, text: LINE, former: FORMER },
    });
    expect(rewrittenOutcome({ kind: 'applied', line: 7, text: LINE, retiredUsage: [10, 20] }, FORMER)).toEqual({
      kind: 'rewritten',
      name: 'stocks',
      line: 7,
      undo: { kind: 'undo', act: 'restore', line: 7, text: LINE, former: FORMER, retiredUsage: [10, 20] },
    });
  });

  test("a Delete's Undo puts the line back as the line number it had, carrying retiredUsage (including empty for unused)", () => {
    expect(removedOutcome({ kind: 'applied', line: 3, text: LINE })).toEqual({ kind: 'removed', name: 'stocks', line: 3, undo: { kind: 'undo', act: 'reinsert', line: 3, text: LINE } });
    expect(removedOutcome({ kind: 'applied', line: 3, text: LINE, retiredUsage: [] })).toEqual({
      kind: 'removed',
      name: 'stocks',
      line: 3,
      undo: { kind: 'undo', act: 'reinsert', line: 3, text: LINE, retiredUsage: [] },
    });
  });

  test("a move's Undo moves the line, as the move left it, back to the number it had where the move found it, not by the opposite move", () => {
    const moved = movedOutcome({ kind: 'applied', line: 2, text: LINE, from: 5 });
    expect(moved).toEqual({ kind: 'moved', name: 'stocks', line: 2, undo: { kind: 'undo', act: 'move-back', line: 2, text: LINE, to: 5 } });
    if (moved.kind === 'moved') expect(lineMoved(moved)).toEqual({ line: 2, text: LINE });
    // The text as it now reads, which a lone CR joined to an ending it gained leaves one CR shorter, is what the Undo names.
    expect(undoOf(movedOutcome({ kind: 'applied', line: 1, text: 'b u:2', from: 2 }))).toEqual({ kind: 'undo', act: 'move-back', line: 1, text: 'b u:2', to: 2 });
  });

  test('loading example mappings confirms the 7 loaded mappings and offers unload-example Undo without a recursive Undo after it', () => {
    const loaded = loadedExampleOutcome({ kind: 'applied', text: EXAMPLE_DOCUMENT, first: 1, last: 12, former: ' \n\t' });
    expect(loaded).toEqual({ kind: 'loaded-example', count: 7, undo: { kind: 'undo', act: 'unload-example', former: ' \n\t' } });
    expect(confirmationText(loaded)).toBe('Loaded 7 example mappings');
    if ('undo' in loaded) expect(undoLabel(loaded)).toBe('Undo loading example mappings');
    expect(undoFooter(loaded, false)).toBe('Enter removes the example mappings');
    expect(undoFooter(loaded, true)).toBe('Undoing · Enter does nothing until it is stored');
    expect(offersUndo({ id: 1, outcome: loaded })).toBe(true);

    const unloaded = outcomeOfUndo(undoOf(loaded), { kind: 'unloaded-example' });
    expect(unloaded).toEqual({ kind: 'unloaded-example', former: ' \n\t' });
    expect(confirmationText(unloaded)).toBe('Removed example mappings');
    expect(offersUndo({ id: 2, outcome: unloaded })).toBe(false);

    expect(confirmationText(outcomeOfUndo(undoOf(loaded), { kind: 'stale', document: 'x  https://x.example/\n' }))).toBe(
      'Not undone: the document was changed since. Nothing was stored.',
    );
    expect(confirmationText(outcomeOfUndo(undoOf(loaded), { kind: 'storage-failed', message: 'quota' }))).toBe(
      'Not undone: nothing was stored. Chrome said: quota',
    );
  });
});

describe("each Undo is a change of its own, whose outcome offers that change's inverse (G12, G15)", () => {
  test("removing an inserted line: its Undo puts it back; that put-back's Undo removes it again with the ending the put-back gave", () => {
    const removed = outcomeOfUndo({ kind: 'undo', act: 'remove', line: 4, text: LINE }, { kind: 'applied', line: 4, text: LINE });
    expect(removed).toEqual({ kind: 'removed', name: 'stocks', line: 4, undo: { kind: 'undo', act: 'reinsert', line: 4, text: LINE } });
    const endingGiven = { text: 'last  l:1', ending: '\n' } as const;
    const putBack = outcomeOfUndo(undoOf(removed), { kind: 'applied', line: 4, text: LINE, endingGiven });
    expect(putBack).toEqual({ kind: 'put-back', name: 'stocks', line: 4, undo: { kind: 'undo', act: 'remove', line: 4, text: LINE, endingGiven } });
    expect(undoOf(outcomeOfUndo({ kind: 'undo', act: 'reinsert', line: 4, text: LINE }, { kind: 'applied', line: 2, text: LINE }))).toEqual({ kind: 'undo', act: 'remove', line: 2, text: LINE });
  });

  test("moving a moved line back: its Undo moves it back again, to the number the Undo found it at", () => {
    const moved = movedOutcome({ kind: 'applied', line: 2, text: LINE, from: 5 });
    const back = outcomeOfUndo(undoOf(moved), { kind: 'applied', line: 5, text: LINE, from: 2 });
    expect(back).toEqual({ kind: 'moved-back', name: 'stocks', line: 5, undo: { kind: 'undo', act: 'move-back', line: 5, text: LINE, to: 2 } });
    if (back.kind === 'moved-back') expect(lineMoved(back)).toEqual({ line: 5, text: LINE });
    // Found elsewhere than it was sent for, it goes back to where it was found, and its text is the reply's.
    const again = outcomeOfUndo(undoOf(back), { kind: 'applied', line: 3, text: 'stocks u:1', from: 6 });
    expect(again).toEqual({ kind: 'moved-back', name: 'stocks', line: 3, undo: { kind: 'undo', act: 'move-back', line: 3, text: 'stocks u:1', to: 6 } });
  });

  test("restoring a rewritten line: its Undo restores the rewritten text, and that one's the former again, preserving retiredUsage", () => {
    const rewritten = rewrittenOutcome({ kind: 'applied', line: 7, text: LINE, retiredUsage: [1, 2] }, FORMER);
    const restored = outcomeOfUndo(undoOf(rewritten), { kind: 'applied', line: 7, text: FORMER, retiredUsage: [3] });
    expect(restored).toEqual({ kind: 'restored', name: 'stock', line: 7, undo: { kind: 'undo', act: 'restore', line: 7, text: FORMER, former: LINE, retiredUsage: [3] } });
    const again = outcomeOfUndo(undoOf(restored), { kind: 'applied', line: 5, text: LINE, retiredUsage: [1, 2] });
    expect(again).toEqual({ kind: 'restored', name: 'stocks', line: 5, undo: { kind: 'undo', act: 'restore', line: 5, text: LINE, former: FORMER, retiredUsage: [1, 2] } });
  });

  test("removing an inserted line via Undo carries its retiredUsage into the recursive reinsert Undo", () => {
    const removed = outcomeOfUndo({ kind: 'undo', act: 'remove', line: 4, text: LINE }, { kind: 'applied', line: 4, text: LINE, retiredUsage: [55] });
    expect(removed).toEqual({ kind: 'removed', name: 'stocks', line: 4, undo: { kind: 'undo', act: 'reinsert', line: 4, text: LINE, retiredUsage: [55] } });
  });
});

describe('an Undo that stored nothing says why and offers nothing (G15, G21)', () => {
  const refused = (request: UndoRequest, reply: UndoReply) => confirmationText(outcomeOfUndo(request, reply));
  const stale: UndoReply = { kind: 'stale', document: '' };

  test('Chrome refused to store, vs worker reply lost', () => {
    const outcome = outcomeOfUndo({ kind: 'undo', act: 'remove', line: 4, text: LINE }, { kind: 'storage-failed', message: 'quota' });
    expect(outcome).toEqual({ kind: 'refused', message: 'Not undone: nothing was stored. Chrome said: quota' });
    expect(offersUndo({ id: 1, outcome })).toBe(false);
    const lost = outcomeOfUndo({ kind: 'undo', act: 'remove', line: 4, text: LINE }, { kind: 'storage-failed', message: "URLJumper's service worker did not reply.", noReply: true });
    expect(lost).toEqual({
      kind: 'refused',
      message: 'URLJumper did not get a reply, so it cannot tell whether the change was undone.',
    });
  });

  test('the line is not as the change left it', () => {
    expect(refused({ kind: 'undo', act: 'remove', line: 4, text: LINE }, stale)).toBe('Not undone: line 4, "stocks", was changed or removed since. Nothing was stored.');
    expect(refused({ kind: 'undo', act: 'restore', line: 7, text: LINE, former: FORMER }, stale)).toBe('Not undone: line 7, "stocks", was changed or removed since. Nothing was stored.');
    expect(refused({ kind: 'undo', act: 'reinsert', line: 3, text: LINE }, stale)).toBe('Not undone: "stocks" can no longer go back as line 3. Nothing was stored.');
    expect(refused({ kind: 'undo', act: 'move-back', line: 2, text: LINE, to: 5 }, stale)).toBe('Not undone: line 2, "stocks", was changed or removed since. Nothing was stored.');
  });

  test('another line has the name the Undo would write, the name named as it would be written', () => {
    expect(refused({ kind: 'undo', act: 'reinsert', line: 3, text: LINE }, { kind: 'name-taken', line: 9 })).toBe('Not undone: line 9 already has the name "stocks". Nothing was stored.');
    expect(refused({ kind: 'undo', act: 'restore', line: 7, text: LINE, former: FORMER }, { kind: 'name-taken', line: 2 })).toBe('Not undone: line 2 already has the name "stock". Nothing was stored.');
    // Going back would pass a line with its name.
    expect(refused({ kind: 'undo', act: 'move-back', line: 1, text: LINE, to: 3 }, { kind: 'name-taken', line: 2 })).toBe('Not undone: line 2 already has the name "stocks". Nothing was stored.');
  });
});

describe('the confirmation names the name and the line (L2), and its Undo says what it undoes', () => {
  const undo: UndoRequest = { kind: 'undo', act: 'remove', line: 1, text: LINE };
  const cases: [Outcome, string, string, string][] = [
    [{ kind: 'saved', name: 'a b', line: 3, undo, headingMissing: false }, 'Saved "a b" as line 3', 'Undo saving "a b"', 'Enter removes the saved line'],
    [{ kind: 'rewritten', name: 'a b', line: 3, undo }, 'Changed "a b" on line 3', 'Undo changing "a b"', 'Enter restores the line as it was'],
    [{ kind: 'restored', name: 'a b', line: 3, undo }, 'Changed "a b" back on line 3', 'Undo changing back "a b"', 'Enter reapplies your change to the line'],
    [{ kind: 'removed', name: 'a b', line: 3, undo }, 'Removed "a b" from line 3', 'Undo removing "a b"', 'Enter puts the removed line back'],
    [{ kind: 'put-back', name: 'a b', line: 3, undo }, 'Put "a b" back as line 3', 'Undo putting back "a b"', 'Enter removes the line again'],
    [{ kind: 'moved', name: 'a b', line: 3, undo }, 'Moved "a b" to line 3', 'Undo moving "a b"', 'Enter moves the line back'],
    [{ kind: 'moved-back', name: 'a b', line: 3, undo }, 'Moved "a b" back to line 3', 'Undo moving back "a b"', 'Enter moves the line again'],
  ];
  for (const [outcome, text, label, footer] of cases) {
    test(outcome.kind, () => {
      expect(confirmationText(outcome)).toBe(text);
      if ('undo' in outcome) expect(undoLabel(outcome)).toBe(label);
      expect(undoFooter(outcome, false)).toBe(footer);
      expect(undoFooter(outcome, true)).toBe('Undoing · Enter does nothing until it is stored');
      expect(offersUndo({ id: 1, outcome })).toBe(true);
    });
  }

  test('a save whose chosen heading was not found says it went to the end (G9)', () => {
    expect(confirmationText({ kind: 'saved', name: 'a', line: 9, undo, headingMissing: true })).toBe('Saved "a" as line 9, at the end of the document: the heading you chose was not found');
  });
});
