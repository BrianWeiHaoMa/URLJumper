// Single-owner prompt transition state for TextView (G7, G18, G19, G32, L2; In use, "Jump" & "Edit the text"):
// at most one prompt owns the bordered callout slot above the editor+gutter, Escape, focus, and footer at any
// moment, while an interrupted MergeOffer (with its snapshot and partial choices) or Import question stays
// suspended underneath until resumed, cancelled, or replaced.
import { mergeConflicts, type MergePart, type MergeSide } from '../document/merge';
import type { Draft } from '../draft';
import type { StorageFailure } from '../error-messages';
import type { Edit } from './draft-keeping';

export type UnkeptExitReason = { kind: 'not-kept'; failure: StorageFailure } | { kind: 'superseded' };
export interface ImportedText {
  text: string;
  fileName: string;
  time: number;
}

export type PendingSwitch = { proceed: () => void; decline?: () => void };
export type PendingUnkeptExit = { reason: UnkeptExitReason; proceed: () => void; decline?: () => void };

export interface MergePrompt {
  kind: 'merge';
  parts: MergePart[];
  stored: string;
  choices: readonly (MergeSide | undefined)[];
  missingShown: boolean;
}

export interface TransferConflictPrompt {
  kind: 'transfer-conflict';
  draft: Draft;
  replacing: boolean;
  failure: StorageFailure | null;
}

export type TextPrompt =
  | MergePrompt
  | { kind: 'draft-offer'; draft: Draft }
  | { kind: 'import-kept'; draft: Draft; fileName: string }
  | { kind: 'import-own'; file: ImportedText; edit: Edit }
  | { kind: 'switch'; pending: PendingSwitch }
  | { kind: 'unkept-exit'; pending: PendingUnkeptExit }
  | TransferConflictPrompt;

export type TextPromptKind = TextPrompt['kind'];
export type TextPromptStack = readonly TextPrompt[];

export const EMPTY_PROMPTS: TextPromptStack = [];

/** Creates a fresh MergeOffer prompt with every conflict choice unset. */
export function createMergePrompt(parts: MergePart[], stored: string): MergePrompt {
  return {
    kind: 'merge',
    parts,
    stored,
    choices: mergeConflicts(parts).map(() => undefined),
    missingShown: false,
  };
}

/** The single prompt currently owning the callout slot, Escape, focus, and footer; null when none is open. */
export function activePrompt(stack: TextPromptStack): TextPrompt | null {
  return stack.length === 0 ? null : stack[stack.length - 1]!;
}

/** Finds a prompt of `kind` anywhere in `stack` (active or suspended underneath an interrupting prompt). */
export function findPrompt<K extends TextPromptKind>(
  stack: TextPromptStack,
  kind: K,
): Extract<TextPrompt, { kind: K }> | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const prompt = stack[i]!;
    if (prompt.kind === kind) return prompt as Extract<TextPrompt, { kind: K }>;
  }
  return null;
}

export function hasPrompt(stack: TextPromptStack, kind: TextPromptKind): boolean {
  return findPrompt(stack, kind) !== null;
}

/** Opens `next` as the single active prompt, deduplicating any prior entry of the same kind. */
export function openPrompt(stack: TextPromptStack, next: TextPrompt): TextPromptStack {
  const rest = stack.filter((prompt) => prompt.kind !== next.kind);
  return [...rest, next];
}

/** Closes `kind` from `stack`, revealing any suspended prompt underneath it. */
export function closePrompt(stack: TextPromptStack, kind: TextPromptKind): TextPromptStack {
  if (!hasPrompt(stack, kind)) return stack;
  return stack.filter((prompt) => prompt.kind !== kind);
}

/**
 * Updates a foreign-draft offer (`draft-offer` or `import-kept`) in place when one is already present
 * (preserving any interrupting prompt above it), or opens it at the top when absent.
 */
export function upsertDraftOffer(
  stack: TextPromptStack,
  next: Extract<TextPrompt, { kind: 'draft-offer' | 'import-kept' }>,
): TextPromptStack {
  const index = stack.findIndex((prompt) => prompt.kind === 'draft-offer' || prompt.kind === 'import-kept');
  if (index === -1) return [...stack, next];
  return stack.map((prompt, at) => (at === index ? next : prompt));
}

/** Removes any foreign-draft offer (`draft-offer` or `import-kept`) from `stack`. */
export function closeDraftOffer(stack: TextPromptStack): TextPromptStack {
  if (!stack.some((prompt) => prompt.kind === 'draft-offer' || prompt.kind === 'import-kept')) return stack;
  return stack.filter((prompt) => prompt.kind !== 'draft-offer' && prompt.kind !== 'import-kept');
}

/** Records a conflict choice on the retained `merge` prompt without losing other choices. */
export function updateMergeChoice(stack: TextPromptStack, conflict: number, side: MergeSide): TextPromptStack {
  return stack.map((prompt) =>
    prompt.kind === 'merge'
      ? { ...prompt, choices: prompt.choices.map((choice, at) => (at === conflict ? side : choice)) }
      : prompt,
  );
}

/** Updates `missingShown` on the retained `merge` prompt. */
export function updateMergeMissing(stack: TextPromptStack, missingShown: boolean): TextPromptStack {
  return stack.map((prompt) => (prompt.kind === 'merge' ? { ...prompt, missingShown } : prompt));
}

/** Updates `replacing` / `failure` on the active `transfer-conflict` prompt. */
export function updateTransferConflict(
  stack: TextPromptStack,
  patch: Partial<Pick<TransferConflictPrompt, 'replacing' | 'failure'>>,
): TextPromptStack {
  return stack.map((prompt) => (prompt.kind === 'transfer-conflict' ? { ...prompt, ...patch } : prompt));
}

/**
 * Which cancellable prompt Escape cancels for `active`, or null when Escape should not cancel a prompt
 * (`draft-offer` requires Resume or Discard, and no prompt lets Escape close the popup).
 */
export function escapeActionFor(
  active: TextPrompt | null,
): Exclude<TextPromptKind, 'draft-offer'> | null {
  if (active === null || active.kind === 'draft-offer') return null;
  return active.kind;
}

/**
 * What blocks Save right now (excluding `switch`, so `SwitchQuestion` can report why *Save and switch* waits
 * when `MergeOffer` or `Import` is suspended beneath it).
 */
export function underlyingSaveBlocker(stack: TextPromptStack): {
  hasMerge: boolean;
  waiting: 'offer' | 'question' | null;
} {
  const hasMerge = hasPrompt(stack, 'merge');
  const waiting =
    hasPrompt(stack, 'import-own') || hasPrompt(stack, 'import-kept') || hasPrompt(stack, 'transfer-conflict')
      ? 'question'
      : hasPrompt(stack, 'draft-offer')
        ? 'offer'
        : null;
  return { hasMerge, waiting };
}
