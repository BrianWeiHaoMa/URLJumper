// Single non-stacking callout slot above TextView's editor+gutter (G7, G18, G19, G32, L2): renders whichever
// prompt currently owns the top of `text-prompts.ts`'s stack.
import type { MergeSide } from '../document/merge';
import type { StorageFailure } from '../error-messages';
import { DraftOffer } from './DraftOffer';
import { TransferConflictQuestion, UnkeptExitQuestion } from './ExitQuestion';
import { MergeOffer } from './MergeOffer';
import { SwitchQuestion } from './SwitchQuestion';
import type { TextPrompt } from './text-prompts';

interface TextCalloutProps {
  active: TextPrompt | null;
  saveWaits: string | null;
  storedText: string;
  discardFailure: StorageFailure | null;
  onSaveAndSwitch(): void;
  onKeepAndSwitch(): void;
  onStay(): void;
  onStayFromUnkeptExit(): void;
  onLeaveUnkeptExit(): void;
  onKeepTabText(): void;
  onReplaceWithTransfer(): void;
  onResume(): void;
  onDiscardKept(): void;
  onReplaceOwnWithImport(): void;
  onKeepOwnInsteadOfImport(): void;
  onReplaceWithImport(): void;
  onKeepInsteadOfImport(): void;
  onChooseMerge(conflict: number, side: MergeSide): void;
  onMergeMissing(): void;
  onBringIn(merged: string): void;
  onCancelMerge(): void;
  onSayEnter(text: string | null): void;
}

export function TextCallout({
  active,
  saveWaits,
  storedText,
  discardFailure,
  onSaveAndSwitch,
  onKeepAndSwitch,
  onStay,
  onStayFromUnkeptExit,
  onLeaveUnkeptExit,
  onKeepTabText,
  onReplaceWithTransfer,
  onResume,
  onDiscardKept,
  onReplaceOwnWithImport,
  onKeepOwnInsteadOfImport,
  onReplaceWithImport,
  onKeepInsteadOfImport,
  onChooseMerge,
  onMergeMissing,
  onBringIn,
  onCancelMerge,
  onSayEnter,
}: TextCalloutProps) {
  if (active === null) return null;
  switch (active.kind) {
    case 'switch':
      return (
        <SwitchQuestion
          saveWaits={saveWaits}
          onSave={onSaveAndSwitch}
          onKeep={onKeepAndSwitch}
          onStay={onStay}
          onSayEnter={onSayEnter}
        />
      );
    case 'unkept-exit':
      return (
        <UnkeptExitQuestion
          reason={active.pending.reason}
          onStay={onStayFromUnkeptExit}
          onLeave={onLeaveUnkeptExit}
          onSayEnter={onSayEnter}
        />
      );
    case 'transfer-conflict':
      return (
        <TransferConflictQuestion
          replacing={active.replacing}
          failure={active.failure}
          onKeepTab={onKeepTabText}
          onReplace={onReplaceWithTransfer}
          onSayEnter={onSayEnter}
        />
      );
    case 'import-own':
      return (
        <DraftOffer
          key="own"
          draft={active.edit}
          importing={active.file.fileName}
          changedSince={active.edit.base !== storedText}
          failure={discardFailure}
          onResume={onResume}
          onDiscard={onDiscardKept}
          onReplace={onReplaceOwnWithImport}
          onKeep={onKeepOwnInsteadOfImport}
          onSayEnter={onSayEnter}
        />
      );
    case 'import-kept':
    case 'draft-offer':
      return (
        <DraftOffer
          key={active.kind === 'import-kept' ? 'import' : 'offer'}
          draft={active.draft}
          importing={active.kind === 'import-kept' ? active.fileName : null}
          changedSince={active.draft.base !== storedText}
          failure={discardFailure}
          onResume={onResume}
          onDiscard={onDiscardKept}
          onReplace={onReplaceWithImport}
          onKeep={onKeepInsteadOfImport}
          onSayEnter={onSayEnter}
        />
      );
    case 'merge':
      return (
        <MergeOffer
          parts={active.parts}
          choices={active.choices}
          missingShown={active.missingShown}
          onChoose={onChooseMerge}
          onMissingShown={onMergeMissing}
          onBringIn={onBringIn}
          onCancel={onCancelMerge}
          onSayEnter={onSayEnter}
        />
      );
  }
}
