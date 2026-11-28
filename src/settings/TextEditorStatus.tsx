// The Text view's action bar, live caret readout, unsaved/imported indicator with conditional Discard changes,
// status line, and failure alerts (G17, G19, G20, G21, G32, L2).
import type { RefObject } from 'react';
import { CopyTabUrl } from './CopyTabUrl';
import { dirtyLabel, outcomeText, saveShortcutTitle, type CaretPosition, type Focused, type Outcome } from './text-editor';

interface TextEditorStatusProps {
  saveButton: RefObject<HTMLButtonElement | null>;
  saveDisabled: boolean;
  onSave(): void;
  openerTab?: { url?: string };
  caret: CaretPosition;
  showDirty: boolean;
  restoredDraft: boolean;
  importedFileName: string | null;
  discarding: boolean;
  onDiscard(): void;
  discardFailure: string | null;
  saving: boolean;
  outcome: Outcome | null;
  notKept: string | null;
  onFocus(control: Focused): void;
}

export function TextEditorStatus({
  saveButton,
  saveDisabled,
  onSave,
  openerTab,
  caret,
  showDirty,
  restoredDraft,
  importedFileName,
  discarding,
  onDiscard,
  discardFailure,
  saving,
  outcome,
  notKept,
  onFocus,
}: TextEditorStatusProps) {
  return (
    <>
      <div className="settings-action">
        <button
          ref={saveButton}
          type="button"
          className="settings-button settings-button-primary"
          title={saveShortcutTitle()}
          aria-disabled={saveDisabled}
          onClick={onSave}
          onFocus={() => onFocus('save')}
          onBlur={() => onFocus(null)}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        {openerTab && <CopyTabUrl url={openerTab.url} onFocusChange={(on) => onFocus(on ? 'copy' : null)} />}
        <span className="text-view-caret">
          Line {caret.line}, Col {caret.column}
        </span>
      </div>
      {showDirty && (
        <div className="text-view-dirty">
          <span className="text-view-dirty-label">{dirtyLabel(importedFileName, restoredDraft)}</span>
          <button
            type="button"
            className="settings-button settings-button-destructive text-view-discard"
            aria-disabled={discarding}
            onClick={onDiscard}
            onFocus={() => onFocus('discard')}
            onBlur={() => onFocus(null)}
          >
            {restoredDraft ? 'Discard' : 'Discard changes'}
          </button>
        </div>
      )}
      {discardFailure !== null && (
        <p className="settings-alert" role="alert">
          Could not discard unsaved changes. Chrome said: {discardFailure}
        </p>
      )}
      <p className="text-view-status" role="status">
        {saving ? 'Saving…' : outcome === null ? '' : outcomeText(outcome)}
      </p>
      {notKept !== null && (
        <p className="settings-alert" role="alert">
          Your unsaved text is not kept for later, so it is lost if this view closes; it is still here to save. Chrome said: {notKept}
        </p>
      )}
    </>
  );
}
