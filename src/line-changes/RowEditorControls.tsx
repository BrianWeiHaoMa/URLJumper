// Subcomponents of `RowEditor.tsx`: status/stale/taken messages, primary and secondary action buttons,
// and the List-view section-move picker reusing `SectionChoice` (G12, G13, G15, G32, P2).
import { Fragment } from 'react';
import type { Anchor } from '../document/anchor';
import { mappingOfLine } from '../document/grammar';
import type { MoveDirection, MoveOffer } from '../document/moving';
import { editInsteadText, takenNameText } from './field-problems';
import type { FieldName, Said } from './MappingField';
import { whyImmovable, type Became, type Pending, type SaveCheck } from './row-editor';
import { SectionChoice, type SectionOption } from './SectionChoice';

/** The changes the editor sends. */
export type Change = 'save' | 'delete' | 'move';

/** What a change the worker found stale met: what became of the line, by the reply's stored document. */
export interface Stale {
  by: Change;
  became: Became;
}

/** What the editor's controls do, each waiting while a change awaits its reply. */
export interface EditorActions {
  save(): void;
  delete(): void;
  move(direction: MoveDirection): void;
  moveToSection(): void;
  copyLink(): void;
  copyField(field: FieldName): void;
  openText(): void;
  cancel(): void;
  editAgain(): void;
  editInstead(): void;
}

interface EditorMessagesProps {
  check: SaveCheck;
  takenId: string;
  stale: Stale | null;
  preStaleNotice: string | null;
  said: Said | null;
  loaded: Anchor;
  busy: boolean;
  actions: EditorActions;
}

/** The taken name with its offer to edit that line instead (G8), what became of a stale line with *Edit again* (G13), pre-attempt stale notice, and what the last action came to. */
export function EditorMessages({ check, takenId, stale, preStaleNotice, said, loaded, busy, actions }: EditorMessagesProps) {
  return (
    <>
      {check.takenBy !== null && (
        <div className="row-editor-taken">
          <p id={takenId} className="row-editor-taken-text" aria-live="polite">
            {takenNameText(check.takenBy)}
          </p>
          <button type="button" className="form-button edit-instead" data-control="edit-instead" aria-disabled={busy} onClick={actions.editInstead}>
            {editInsteadText(check.takenBy)}
          </button>
        </div>
      )}
      {stale === null && preStaleNotice !== null && (
        <p className="row-editor-stale-notice" role="status">
          {preStaleNotice}
        </p>
      )}
      {stale !== null && (
        <div className="row-editor-stale">
          <p className="row-editor-stale-text" role="alert">
            {staleText(stale, loaded)}
          </p>
          {stale.became.kind === 'changed' && <pre className="row-editor-line">{stale.became.now.text}</pre>}
          <button type="button" className="form-button" data-control="edit-again" onClick={actions.editAgain}>
            Edit again
          </button>
        </div>
      )}
      {said !== null && (
        <p className={said.alert ? 'form-said row-editor-said refused' : 'form-said row-editor-said'} role={said.alert ? 'alert' : 'status'}>
          {said.text}
        </p>
      )}
    </>
  );
}

interface EditorButtonsProps {
  /** None for a line gone, saved as a new line, which offers nothing to delete, copy, move, or open. */
  anchor: Anchor | null;
  /** Label for the destination copy button ("Copy link" or "Copy filled link"), or null when not offered. */
  copyLinkLabel: string | null;
  /** Whether the destination copy button currently shows inline "Copied". */
  copyLinkCopied: boolean;
  offersOpen: boolean;
  openOff: boolean;
  /** What each move would come to, where the host offers moves; null where it does not. */
  moves: Record<MoveDirection, MoveOffer> | null;
  /** The line number the editor currently stands at, for disabled-move descriptions. */
  line: number;
  baseId: string;
  saveOff: boolean;
  busy: Pending | null;
  stale: boolean;
  actions: EditorActions;
}

/**
 * Save, Cancel, optional Move up and Move down, Delete (separated and styled destructive), and
 * optional Copy link / Copy filled link and Open in text on a secondary row; none of them a key (P1).
 */
export function EditorButtons({ anchor, copyLinkLabel, copyLinkCopied, offersOpen, openOff, moves, line, baseId, saveOff, busy, stale, actions }: EditorButtonsProps) {
  const waiting = busy !== null;
  const moving = anchor !== null && moves !== null;
  const secondary = anchor !== null && (copyLinkLabel !== null || offersOpen);
  return (
    <div className="form-actions row-editor-actions">
      <div className="row-editor-main-actions">
        <button type="submit" className="form-button save" data-control="save" aria-disabled={saveOff}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="form-button" data-control="cancel" aria-disabled={waiting} onClick={actions.cancel}>
          Cancel
        </button>
        {moving &&
          (['up', 'down'] as const).map((direction) => {
            const movingThis = busy === `move-${direction}`;
            const offer = moves[direction];
            const reason = waiting ? null : stale ? 'Edit again first' : offer.kind === 'immovable' ? whyImmovable(direction, offer, line) : null;
            const whyId = reason === null ? undefined : `${baseId}-move-${direction}-why`;
            return (
              <Fragment key={direction}>
                {/* Still reached by Tab where the document does not admit it, its title, description, and click status saying why (G32, L2). */}
                <button
                  type="button"
                  className="form-button row-editor-move"
                  data-control={`move-${direction}`}
                  aria-label={movingThis ? undefined : MOVE_LABEL[direction]}
                  title={movingThis ? 'Moving…' : reason === null ? MOVE_LABEL[direction] : `${MOVE_LABEL[direction]}: ${reason}`}
                  aria-describedby={whyId}
                  aria-disabled={waiting || stale || offer.kind === 'immovable'}
                  onClick={() => actions.move(direction)}
                >
                  {movingThis ? (
                    'Moving…'
                  ) : (
                    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                      <path d={MOVE_ARROW[direction]} fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
                {whyId !== undefined && (
                  <span id={whyId} hidden>
                    {reason}
                  </span>
                )}
              </Fragment>
            );
          })}
        {anchor !== null && (
          <button type="button" className="form-button destructive row-editor-delete" data-control="delete" aria-disabled={waiting || stale} onClick={actions.delete}>
            {busy === 'delete' ? 'Deleting…' : 'Delete'}
          </button>
        )}
      </div>
      {secondary && (
        <div className="row-editor-secondary-actions">
          {copyLinkLabel !== null && (
            <button type="button" className="form-button" data-control="copy" aria-disabled={waiting} onClick={actions.copyLink}>
              {copyLinkLabel}
            </button>
          )}
          {offersOpen && (
            <button type="button" className="form-button" data-control="open" aria-disabled={openOff} onClick={actions.openText}>
              Open in text
            </button>
          )}
          {copyLinkCopied && (
            <span className="copy-status" role="status" data-copied="copy-link">
              Copied
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface SectionMoveProps {
  options: readonly SectionOption[];
  chosen: number | null;
  moveOff: boolean;
  busy: boolean;
  moving: boolean;
  onChoose(index: number): void;
  onMove(): void;
}

/** Section-move picker in List view's row editor (G12, P2): browsing never moves; Enter or *Move to section* confirms. */
export function SectionMove({ options, chosen, moveOff, busy, moving, onChoose, onMove }: SectionMoveProps) {
  return (
    <div className="row-editor-section">
      <SectionChoice
        options={options}
        chosen={chosen}
        waiting={busy}
        fallbackIndex={null}
        control="section-choice"
        onChoose={onChoose}
        onConfirm={onMove}
      />
      <button type="button" className="form-button row-editor-section-action" data-control="move-section" aria-disabled={moveOff} onClick={onMove}>
        {moving ? 'Moving…' : 'Move to section'}
      </button>
    </div>
  );
}

const MOVE_LABEL: Record<MoveDirection, string> = { up: 'Move up', down: 'Move down' };
const MOVE_ARROW: Record<MoveDirection, string> = { up: 'M8 13.5v-11M3.5 7 8 2.5 12.5 7', down: 'M8 2.5v11M3.5 9 8 13.5 12.5 9' };
const NOT_DONE = { save: 'Not saved', delete: 'Not deleted', move: 'Not moved' } as const;

/** What became of the line, said where the change was refused (G13): nothing was stored. */
function staleText({ by, became }: Stale, loaded: Anchor): string {
  const refused = NOT_DONE[by];
  const name = mappingOfLine(loaded.text)?.name ?? '';
  if (became.kind === 'changed') return `${refused}: line ${loaded.line}, "${name}", was changed since this editor opened, and nothing was stored. It is now line ${became.now.line}:`;
  return `${refused}: line ${loaded.line}, "${name}", has gone from the document since this editor opened, and nothing was stored.`;
}
