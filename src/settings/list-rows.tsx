// The List view's rendered rows (In use, "Edit the list"; G4, G7, G16, G21, G32, R4, T1):
// extracted from `ListView.tsx` so each module stays readable and memoized rows redraw only when their data changes.
import { memo, useId, useRef, type MouseEvent, type RefObject } from 'react';
import type { Anchor } from '../document/anchor';
import { Confirmation } from '../line-changes/Confirmation';
import { useCopyFeedback } from '../line-changes/copy-feedback';
import type { NameFormDraft } from '../line-changes/NameForm';
import type { Confirmed, Outcome } from '../line-changes/outcomes';
import { Pencil } from '../line-changes/Pencil';
import { RowEditor } from '../line-changes/RowEditor';
import { CopyTabUrl } from './CopyTabUrl';
import { shouldOpenRowOnClick, type ListEntry, type ListItem, type MappingItem, type RowControl } from './list-view';
import { errorText } from './TextErrors';

/** The open editor: which opening it is, so each opening is a fresh editor, the line as this view's read held it, and optional *Add mapping* return state. */
export interface OpenEditor {
  opened: number;
  anchor: Anchor;
  returnTo?: NameFormDraft;
}

/** A row's control with the focus, by the row's key, its line as it was then: lines above it may come and go since. */
export type FocusedRow = RowControl & { key: string };

/** What the list's rows, editor, confirmation, and *Add mapping* call. */
export interface ListActions {
  edit(item: MappingItem): void;
  fix(line: number, text: string): void;
  focusRow(control: FocusedRow | null): void;
  stored(outcome: Outcome): void;
  editInstead(anchor: Anchor): void;
  editFromAdd(anchor: Anchor, draft: NameFormDraft): void;
  closeEditor(): void;
  finishEditor(): void;
  add(): void;
  closeForm(): void;
  addFocus(on: 'add' | 'copy' | null): void;
  /** Called with true as the editor's *Copy tab URL* gains the focus and with false as it loses it. */
  copyFocus(on: boolean): void;
  editorSays(text: string): void;
  busy(busy: boolean): void;
  typed(): void;
  undo(): void;
  undoFocus(on: boolean): void;
}

export interface ListLinesProps {
  entries: readonly ListEntry[];
  /** Minimum character width for `.list-number`, scaled to the document's largest line number. */
  numberDigits: number;
  stored: string;
  editor: OpenEditor | null;
  /** Whether the editor offers *Copy tab URL*, in the popup alone, and the opener tab's address it copies, undefined when Chrome granted none: apart, so the list is not drawn again for a new `openerTab` object. */
  offersTabUrl: boolean;
  tabUrl: string | undefined;
  confirmed: Confirmed | null;
  own: RefObject<HTMLDivElement | null>;
  undoing: boolean;
  waiting: boolean;
  actions: ListActions;
}

/**
 * The list: every entry an item of one `ul`, never a listbox (G32). Drawn again only when what it shows changes,
 * not as the focus moves or the footer changes, which at ten thousand rows would take a quarter of a second each (T1).
 */
export const ListLines = memo(function ListLines({
  entries,
  numberDigits,
  stored,
  editor,
  offersTabUrl,
  tabUrl,
  confirmed,
  own,
  undoing,
  waiting,
  actions,
}: ListLinesProps) {
  const nameField = useRef<HTMLInputElement>(null);
  return (
    <ul className="list-lines" aria-label="Document lines" data-digits={numberDigits}>
      {entries.map((entry) => {
        switch (entry.kind) {
          case 'editor':
            return (
              <ListRowEditor
                key={entry.key}
                line={entry.line}
                stored={stored}
                editor={editor!}
                offersTabUrl={offersTabUrl}
                tabUrl={tabUrl}
                nameField={nameField}
                actions={actions}
              />
            );
          case 'confirmation':
            return (
              <li key={entry.key} className="list-confirmation">
                {/* A character typed on Undo has nowhere to go in this view. */}
                <Confirmation confirmed={confirmed!} own={own} undoing={undoing} onUndo={actions.undo} onUndoFocus={actions.undoFocus} onTyping={() => {}} />
              </li>
            );
          case 'heading':
            return <HeadingRow key={entry.key} item={entry} />;
          case 'mapping':
            return <MappingRow key={entry.key} item={entry} waiting={waiting} onEdit={actions.edit} onFocus={actions.focusRow} />;
          case 'unreadable':
            return <UnreadableRow key={entry.key} item={entry} waiting={waiting} onFix={actions.fix} onFocus={actions.focusRow} />;
        }
      })}
    </ul>
  );
});

const HeadingRow = memo(function HeadingRow({ item }: { item: Extract<ListItem, { kind: 'heading' }> }) {
  return (
    <li className="list-heading" data-heading-line={item.line} data-section-key={item.key}>
      <h2 className="list-heading-text" tabIndex={-1}>
        {item.name}
      </h2>
    </li>
  );
});

interface ListRowEditorProps {
  line: number;
  stored: string;
  editor: OpenEditor;
  offersTabUrl: boolean;
  tabUrl: string | undefined;
  nameField: RefObject<HTMLInputElement | null>;
  actions: ListActions;
}

function ListRowEditor({ line, stored, editor, offersTabUrl, tabUrl, nameField, actions }: ListRowEditorProps) {
  const copyFeedback = useCopyFeedback();
  return (
    <li className="list-editor" onInput={actions.typed}>
      <h2 className="list-editor-heading">Editing line {line}</h2>
      {/* Above the fields, as in the Add mapping form, for a URL to paste over the line's own. */}
      {offersTabUrl && (
        <div className="settings-action list-editor-copy">
          <CopyTabUrl url={tabUrl} feedback={copyFeedback} onFocusChange={actions.copyFocus} />
        </div>
      )}
      <RowEditor
        document={stored}
        anchor={editor.anchor}
        start={nameField}
        offersMoves
        onStored={actions.stored}
        onEditInstead={actions.editInstead}
        onBack={actions.closeEditor}
        onUnchanged={actions.finishEditor}
        cancelSays={editor.returnTo !== undefined ? 'Enter returns to Add mapping, storing nothing' : undefined}
        copyFeedback={copyFeedback}
        sayWhatEnterDoes={actions.editorSays}
        onBusy={actions.busy}
      />
    </li>
  );
}

interface MappingRowProps {
  item: MappingItem;
  waiting: boolean;
  onEdit(item: MappingItem): void;
  onFocus(control: FocusedRow | null): void;
}

/**
 * A mapping's row: its line number, name, URL, and note, each cut with an ellipsis from its start when longer
 * than the row (G7), and its pencil. Clicking the row opens its inline editor (never a URL, G4/R4), ignoring
 * text-selection drags, clicks on inner controls, and clicks while a write is in flight (G21).
 */
const MappingRow = memo(function MappingRow({ item, waiting, onEdit, onFocus }: MappingRowProps) {
  const { name, url, note } = item.mapping;
  const handleRowClick = (event: MouseEvent<HTMLLIElement>) => {
    const interactiveTarget = event.target instanceof Element && event.target.closest('button, a, input, select, textarea') !== null;
    const selection = window.getSelection();
    const selectionCollapsed = selection === null || selection.isCollapsed;
    if (shouldOpenRowOnClick({ waiting, defaultPrevented: event.defaultPrevented, interactiveTarget, selectionCollapsed })) {
      onEdit(item);
    }
  };
  return (
    <li className="list-row list-row-mapping" data-line={item.line} data-waiting={waiting || undefined} onClick={handleRowClick}>
      <span className="list-number">{item.line}</span>
      <span className="list-text">
        {/* Its own direction, from its first letter, so a right-to-left name is cut at its end, not its start. */}
        <span className="list-name" dir="auto">
          {name}
        </span>
        <span className="list-url">{url}</span>
        {note !== null && note !== '' && (
          <span className="list-note" dir="auto">
            {note}
          </span>
        )}
      </span>
      <Pencil name={name} waiting={waiting} onEdit={() => onEdit(item)} onFocusChange={(on) => onFocus(on ? { control: 'pencil', line: item.line, key: item.key } : null)} />
    </li>
  );
});

interface UnreadableRowProps {
  item: Extract<ListItem, { kind: 'unreadable' }>;
  waiting: boolean;
  onFix(line: number, text: string): void;
  onFocus(control: FocusedRow | null): void;
}

/** A line the extension cannot read (G16): its raw text whole, its spaces and tabs as written, why, and *Fix line N in text* alone. */
const UnreadableRow = memo(function UnreadableRow({ item, waiting, onFix, onFocus }: UnreadableRowProps) {
  const problemId = useId();
  return (
    <li className="list-row unreadable" data-line={item.line}>
      <span className="list-number">{item.line}</span>
      <span className="list-text">
        <span className="list-raw">{item.text}</span>
        <span id={problemId} className="list-problem">
          {errorText(item.error)}
        </span>
      </span>
      <button
        type="button"
        className="settings-button list-fix"
        aria-describedby={problemId}
        aria-disabled={waiting}
        onClick={() => onFix(item.line, item.text)}
        onFocus={() => onFocus({ control: 'fix', line: item.line, key: item.key })}
        onBlur={() => onFocus(null)}
      >
        Fix line {item.line} in text
      </button>
    </li>
  );
});
