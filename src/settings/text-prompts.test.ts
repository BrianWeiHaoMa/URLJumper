import { describe, expect, test } from 'vitest';
import { mergeTexts } from '../document/merge';
import type { Draft } from '../draft';
import {
  activePrompt,
  closeDraftOffer,
  closePrompt,
  createMergePrompt,
  EMPTY_PROMPTS,
  escapeActionFor,
  findPrompt,
  hasPrompt,
  openPrompt,
  underlyingSaveBlocker,
  updateMergeChoice,
  updateMergeMissing,
  updateTransferConflict,
  upsertDraftOffer,
} from './text-prompts';

const SAMPLE_DRAFT: Draft = {
  text: 'a  https://a.example/\nb  https://b.example/\n',
  base: 'a  https://a.example/\n',
  time: 1000,
  view: 'v1',
  number: 1,
};

function twoConflictMerge() {
  const base = 'a  https://a/\nb  https://b/\nc  https://c/\nd  https://d/\n';
  const submitted = 'a  https://a/\nb  https://draft-b/\nc  https://c/\nd  https://draft-d/\n';
  const stored = 'a  https://a/\nb  https://stored-b/\nc  https://c/\nd  https://stored-d/\n';
  return createMergePrompt(mergeTexts(base, submitted, stored), stored);
}

describe('text-prompts', () => {
  test('renders at most one active prompt and preserves MergeOffer partial choices across interruptions', () => {
    let stack = openPrompt(EMPTY_PROMPTS, twoConflictMerge());
    expect(activePrompt(stack)?.kind).toBe('merge');
    stack = updateMergeChoice(stack, 0, 'stored');
    stack = updateMergeMissing(stack, true);

    // Interrupt with Import over own unsaved text.
    stack = openPrompt(stack, {
      kind: 'import-own',
      file: { fileName: 'other.txt', text: 'x  https://x/\n', time: 2000 },
      edit: { text: 'a', base: '', time: 1500 },
    });
    expect(activePrompt(stack)?.kind).toBe('import-own');
    expect(hasPrompt(stack, 'merge')).toBe(true);

    // Interrupt again with SwitchQuestion.
    stack = openPrompt(stack, { kind: 'switch', pending: { proceed: () => {} } });
    expect(activePrompt(stack)?.kind).toBe('switch');
    expect(underlyingSaveBlocker(stack)).toEqual({ hasMerge: true, waiting: 'question' });

    // Decline SwitchQuestion -> returns to import-own.
    stack = closePrompt(stack, 'switch');
    expect(activePrompt(stack)?.kind).toBe('import-own');

    // Decline Import -> returns to MergeOffer with partial choice and missingShown preserved.
    stack = closePrompt(stack, 'import-own');
    const resumed = activePrompt(stack);
    expect(resumed?.kind).toBe('merge');
    if (resumed?.kind === 'merge') {
      expect(resumed.choices).toEqual(['stored', undefined]);
      expect(resumed.missingShown).toBe(true);
    }
  });

  test('preserves MergeOffer choices across UnkeptExitQuestion and TransferConflictQuestion interruptions', () => {
    let stack = openPrompt(EMPTY_PROMPTS, twoConflictMerge());
    stack = updateMergeChoice(stack, 1, 'submitted');

    stack = openPrompt(stack, { kind: 'unkept-exit', pending: { reason: { kind: 'superseded' }, proceed: () => {} } });
    expect(activePrompt(stack)?.kind).toBe('unkept-exit');
    stack = closePrompt(stack, 'unkept-exit');
    expect(activePrompt(stack)?.kind).toBe('merge');

    stack = openPrompt(stack, { kind: 'transfer-conflict', draft: SAMPLE_DRAFT, replacing: false, failure: null });
    expect(activePrompt(stack)?.kind).toBe('transfer-conflict');
    expect(underlyingSaveBlocker(openPrompt(stack, { kind: 'switch', pending: { proceed: () => {} } }))).toEqual({
      hasMerge: true,
      waiting: 'question',
    });
    expect(
      underlyingSaveBlocker(
        openPrompt(openPrompt(EMPTY_PROMPTS, { kind: 'transfer-conflict', draft: SAMPLE_DRAFT, replacing: false, failure: null }), {
          kind: 'switch',
          pending: { proceed: () => {} },
        }),
      ),
    ).toEqual({ hasMerge: false, waiting: 'question' });
    stack = updateTransferConflict(stack, { replacing: true });
    expect(findPrompt(stack, 'transfer-conflict')?.replacing).toBe(true);
    stack = updateTransferConflict(stack, { replacing: false, failure: { message: 'Disk error' } });
    expect(findPrompt(stack, 'transfer-conflict')?.failure?.message).toBe('Disk error');

    stack = closePrompt(stack, 'transfer-conflict');
    const merge = activePrompt(stack);
    expect(merge?.kind).toBe('merge');
    if (merge?.kind === 'merge') {
      expect(merge.choices).toEqual([undefined, 'submitted']);
    }
  });

  test('Escape cancels MergeOffer, SwitchQuestion, UnkeptExitQuestion, TransferConflict, and Import questions, but not DraftOffer', () => {
    expect(escapeActionFor(null)).toBeNull();
    expect(escapeActionFor({ kind: 'draft-offer', draft: SAMPLE_DRAFT })).toBeNull();
    expect(escapeActionFor(twoConflictMerge())).toBe('merge');
    expect(escapeActionFor({ kind: 'switch', pending: { proceed: () => {} } })).toBe('switch');
    expect(escapeActionFor({ kind: 'unkept-exit', pending: { reason: { kind: 'superseded' }, proceed: () => {} } })).toBe('unkept-exit');
    expect(escapeActionFor({ kind: 'transfer-conflict', draft: SAMPLE_DRAFT, replacing: false, failure: null })).toBe('transfer-conflict');
    expect(escapeActionFor({ kind: 'import-kept', draft: SAMPLE_DRAFT, fileName: 'a.txt' })).toBe('import-kept');
    expect(
      escapeActionFor({
        kind: 'import-own',
        file: { fileName: 'a.txt', text: '', time: 1 },
        edit: { text: 'x', base: '', time: 1 },
      }),
    ).toBe('import-own');
  });

  test('upsertDraftOffer updates a foreign draft in place without displacing an interrupting prompt', () => {
    let stack = upsertDraftOffer(EMPTY_PROMPTS, { kind: 'draft-offer', draft: SAMPLE_DRAFT });
    stack = openPrompt(stack, { kind: 'switch', pending: { proceed: () => {} } });
    const newer: Draft = { ...SAMPLE_DRAFT, number: 2, text: 'updated\n' };
    stack = upsertDraftOffer(stack, { kind: 'draft-offer', draft: newer });
    expect(activePrompt(stack)?.kind).toBe('switch');
    expect(findPrompt(stack, 'draft-offer')?.draft.number).toBe(2);
    stack = closeDraftOffer(stack);
    expect(findPrompt(stack, 'draft-offer')).toBeNull();
    expect(activePrompt(stack)?.kind).toBe('switch');
  });
});
