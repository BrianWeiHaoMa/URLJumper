// In-memory session draft ownership and transient *Open in tab* transfer fragment helpers (G18, G19;
// Foundations: chrome.storage.local only, never sessionStorage/localStorage).
// Each host page (`popup.html`, `options.html`) has its own JS realm lifetime: closing the popup or reloading
// or opening a second options tab starts fresh with no owned draft, so foreign or other-session drafts still
// show `DraftOffer`.
import { documentHolds, isNamed, type Draft, type DraftName } from '../draft';

/** Host-requested draft transfer arriving from a popup *Open in tab* handoff; each accepted handoff carries a fresh `id`. */
export interface DraftTransferRequest {
  draft: DraftName;
  id: number;
}

let ownedDraft: DraftName | null = null;

/** Records `name` as the draft created, resumed, or adopted in this host page session. */
export function ownSessionDraft(name: DraftName): void {
  ownedDraft = { view: name.view, number: name.number };
}

/** Clears this host session's owned draft identity (e.g. after Save, Discard, or settling to stored text). */
export function clearSessionDraft(): void {
  ownedDraft = null;
}

/** Returns this host session's currently owned draft identity, or null if none. */
export function sessionOwnedDraft(): DraftName | null {
  return ownedDraft === null ? null : { ...ownedDraft };
}

/** Whether `draft` is the exact `{ view, number }` owned by this host page session. */
export function isSessionOwnedDraft(draft: Draft | undefined): boolean {
  return draft !== undefined && ownedDraft !== null && isNamed(draft, ownedDraft);
}

/**
 * Whether a freshly opened TextView should auto-resume `draft` directly without blocking behind `DraftOffer`:
 * true only when `draft` is unsaved against `storedText`, no Import file is pending, and `draft` matches
 * either an explicit *Open in tab* transfer identity or this host session's owned draft identity.
 */
export function shouldAutoResumeDraft(
  draft: Draft | undefined,
  storedText: string,
  importing: boolean,
  transfer?: DraftName,
): boolean {
  if (importing || draft === undefined || documentHolds(storedText, draft.text)) return false;
  if (transfer !== undefined && isNamed(draft, transfer)) return true;
  return isSessionOwnedDraft(draft);
}

/**
 * Parses a transient `{ view, number }` draft transfer identity from `hash` (`draftView` + positive integer
 * `draftNumber`). Never carries draft text or base in the URL.
 */
export function draftInFragment(hash: string): DraftName | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const view = params.get('draftView');
  const rawNumber = params.get('draftNumber');
  if (view === null || view === '' || rawNumber === null || !/^[1-9][0-9]*$/.test(rawNumber)) return undefined;
  const number = Number(rawNumber);
  return Number.isSafeInteger(number) ? { view, number } : undefined;
}

/** Whether `hash` contains transient handoff parameters (`draftView`, `draftNumber`, or `jump`) that `OptionsPage` must strip. */
export function hasTransientFragmentParams(hash: string): boolean {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return params.has('draftView') || params.has('draftNumber') || params.has('jump');
}
