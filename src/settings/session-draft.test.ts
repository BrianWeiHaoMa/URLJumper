import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Draft, DraftName } from '../draft';
import type { StorageFailure } from '../error-messages';
import type { Request } from '../requests';
import { keepDraft } from './draft-keeping';
import {
  clearSessionDraft,
  draftInFragment,
  hasTransientFragmentParams,
  isSessionOwnedDraft,
  ownSessionDraft,
  sessionOwnedDraft,
  shouldAutoResumeDraft,
} from './session-draft';
import { settingsDestination, settingsFragment } from './settings-view';
import { SETTINGS_VIEWS } from './views';

const sampleDraft = (overrides: Partial<Draft> = {}): Draft => ({
  text: 'mail  https://mail.example/\nextra  https://extra.example/\n',
  base: 'mail  https://mail.example/\n',
  time: 1_700_000_000_000,
  view: 'view-a',
  number: 2,
  ...overrides,
});

afterEach(() => {
  clearSessionDraft();
});

describe('session-draft ownership and auto-resume rules', () => {
  test('auto-resumes only when stored draft matches this host session or an explicit transfer identity', () => {
    const stored = 'mail  https://mail.example/\n';
    const draft = sampleDraft();

    expect(shouldAutoResumeDraft(draft, stored, false)).toBe(false);
    expect(shouldAutoResumeDraft(draft, stored, false, { view: 'other', number: 1 })).toBe(false);
    expect(shouldAutoResumeDraft(draft, stored, false, { view: 'view-a', number: 1 })).toBe(false);
    expect(shouldAutoResumeDraft(draft, stored, false, { view: 'view-a', number: 2 })).toBe(true);

    ownSessionDraft({ view: 'view-a', number: 2 });
    expect(sessionOwnedDraft()).toEqual({ view: 'view-a', number: 2 });
    expect(isSessionOwnedDraft(draft)).toBe(true);
    expect(shouldAutoResumeDraft(draft, stored, false)).toBe(true);

    // Superseded draft in storage falls back to DraftOffer.
    expect(shouldAutoResumeDraft(sampleDraft({ view: 'view-b', number: 1 }), stored, false)).toBe(false);
    expect(shouldAutoResumeDraft(sampleDraft({ number: 3 }), stored, false)).toBe(false);

    // Pending Import or already-saved document never auto-resumes.
    expect(shouldAutoResumeDraft(draft, stored, true)).toBe(false);
    expect(shouldAutoResumeDraft(draft, draft.text, false)).toBe(false);

    clearSessionDraft();
    expect(sessionOwnedDraft()).toBeNull();
    expect(shouldAutoResumeDraft(draft, stored, false)).toBe(false);
  });

  test('encodes and parses transient draft transfer params without carrying draft text or base', () => {
    const fragment = settingsFragment('text', 4, { view: 'popup-view-1', number: 3 });
    expect(fragment).toBe('#view=text&line=4&draftView=popup-view-1&draftNumber=3');
    expect(hasTransientFragmentParams(fragment)).toBe(true);
    expect(draftInFragment(fragment)).toEqual({ view: 'popup-view-1', number: 3 });
    expect(settingsDestination(fragment, SETTINGS_VIEWS)).toEqual({
      view: SETTINGS_VIEWS.find((v) => v.id === 'text'),
      line: 4,
      draft: { view: 'popup-view-1', number: 3 },
    });

    // Non-text views ignore draft transfer params; invalid numbers are rejected.
    expect(settingsDestination('#view=preferences&draftView=v&draftNumber=1', SETTINGS_VIEWS).draft).toBeUndefined();
    expect(draftInFragment('#view=text&draftView=v&draftNumber=0')).toBeUndefined();
    expect(draftInFragment('#view=text&draftView=v&draftNumber=-1')).toBeUndefined();
    expect(draftInFragment('#view=text&draftView=&draftNumber=1')).toBeUndefined();
    expect(draftInFragment('#view=text&draftView=v&draftNumber=1.5')).toBeUndefined();
    expect(hasTransientFragmentParams('#view=text&line=4')).toBe(false);
    expect(hasTransientFragmentParams('#view=text&line=4&jump=1')).toBe(true);
  });

  test('keepDraft holds() clears prior refusal and updates keptName and onKept', async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    const sent: { request: Request; answer(reply: unknown): void }[] = [];
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: (request: Request) => new Promise((answer) => sent.push({ request, answer })) },
    });
    try {
      const notKeptMessages: (StorageFailure | null)[] = [];
      const keptNames: (DraftName | null)[] = [];
      const keeper = keepDraft(
        (message) => notKeptMessages.push(message),
        () => {},
        (name) => keptNames.push(name),
      );
      keeper.edited('a  https://a/\nbad\n', 'a  https://a/\n', 'a  https://a/\n');
      await vi.advanceTimersByTimeAsync(300);
      sent[0]!.answer({ kind: 'storage-failed', message: 'Quota exceeded' });
      await vi.advanceTimersByTimeAsync(0);
      expect(notKeptMessages.at(-1)).toEqual({ message: 'Quota exceeded' });

      const adopted = sampleDraft({ view: 'popup-view', number: 4 });
      keeper.holds(adopted);
      expect(notKeptMessages.at(-1)).toBeNull();
      expect(keeper.keptName()).toEqual({ view: 'popup-view', number: 4 });
      expect(keptNames.at(-1)).toEqual({ view: 'popup-view', number: 4 });
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
