// The List view (In use, "Edit the list"; F14, G12 to G16, G21, G31, G32, L2, T1; Composition, "Settings
// views"): the stored document line by line, in document order with its own line numbers: each mapping with
// its name, URL, and note, each heading (F14) as one section heading, and each line the extension cannot read
// as an unreadable row with its raw text, why, and *Fix in text*, which shows the host's Text view on that line
// (G16); blank lines are not listed. A mapping row's pencil opens the row editor in the row's place, one at a
// time, with the line as this view's read holds it, offering *Move up* and *Move down*, and in the popup *Copy
// tab URL* above its fields; no storage change moves or closes an open editor. A change it stores is confirmed
// in the list beside its line, with Undo, itself undoable (G15); after a move, and its Undo, the editor stays
// open on the moved line. *Add mapping*, a plus in the host's header, opens the Name form with no page (G11) at
// the top of the view, one form or editor open at a time, its insert confirmed as an edit is. The document is
// read as the view opens and after every change to it (State), and every line is rendered (T1). The view writes
// only through the editor's, the form's, and Undo's requests (R1), and nothing in it opens a URL (G4, R4). What
// differs by host comes in as `showTextView`, how the Text view is shown, `headerControls`, the header's place
// for *Add mapping*, and `openerTab`, which the form's and the editor's *Copy tab URL* copy in the popup alone.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type RefObject } from 'react';
import type { Anchor } from '../document/anchor';
import { useConfirmationLifetime, useUndo } from '../line-changes/Confirmation';
import type { NameFormDraft } from '../line-changes/NameForm';
import { lineMoved, offersUndo, type Confirmed, type Outcome } from '../line-changes/outcomes';
import { chromeMessage } from '../requests';
import { readMappings } from '../stored-document';
import { AddMapping } from './AddMapping';
import { ListLines, type FocusedRow, type ListActions, type OpenEditor } from './list-rows';
import { confirmationPlace, editorPlace, listEntries, listItems, numberColumnDigits, whatEnterDoes, type ListEntry, type ListItem, type Place, type RowControl } from './list-view';
import type { SettingsViewProps } from './settings-view';
import './settings.css';
import './list-view.css';

/** Where a confirmation stands before there has been one. */
const TOP: Place = { kind: 'before', line: 1 };

/**
 * Where the focus goes once the next change is drawn: the confirmation's Undo, or the control of a line's row;
 * `meanwhile`, the control it went to while that row was not yet drawn, as a line a change added before the
 * read that lists it.
 */
interface FocusRequest {
  to: 'undo' | { line: number };
  meanwhile?: Element;
}

export function ListView({ sayWhatEnterDoes, showTextView, headerControls, headerLabels, focusFirstOnReady, openerTab }: SettingsViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const inlineAddButton = useRef<HTMLButtonElement>(null);
  const addOrigin = useRef<'header' | 'inline'>('header');
  const returnToInline = useRef(false);
  const { stored, unread } = useStoredDocument();
  const [editor, setEditor] = useState<OpenEditor | null>(null);
  // Whether *Add mapping*'s Name form is open; an editor and the form are never open together.
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState<NameFormDraft | undefined>(undefined);
  // While the editor's or the form's change awaits its reply, every other edit waits, so the reply lands on what sent it (G21).
  const [waiting, setWaiting] = useState(false);
  const [editorSays, setEditorSays] = useState('Enter does nothing');
  const [focused, setFocused] = useState<FocusedRow | 'undo' | 'add' | 'copy' | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [confirmedAt, setConfirmedAt] = useState<Place>(TOP);
  const count = useRef(0);
  const own = useRef<HTMLDivElement>(null);

  const items = useMemo(() => (stored === undefined ? [] : listItems(stored)), [stored]);
  const numberDigits = useMemo(() => numberColumnDigits(items), [items]);
  const place = useMemo(() => (editor === null || stored === undefined ? null : editorPlace(stored, editor.anchor)), [editor, stored]);
  const entries = useMemo(
    () => listEntries(items, editor === null || place === null ? null : { key: `editor ${editor.opened}`, place }, confirmed === null ? null : confirmedAt),
    [items, editor, place, confirmed === null, confirmedAt],
  );
  const focus = useFocusKeeping(root, own, entries, confirmed, () => setFocused(null));
  const revealMove = useMoveRevealing(own, place);
  useInitialPopupFocus(root, focusFirstOnReady === true, stored !== undefined);

  const endConfirmation = useCallback((id: number) => setConfirmed((shown) => (shown?.id === id ? null : shown)), []);
  useConfirmationLifetime(confirmed, endConfirmation, own);
  // `sentFrom`: the opening of the editor open as the change was sent. A move, or its Undo, keeps that editor
  // open on the line it left, and never moves an editor opened since onto that line (G13).
  const confirm = (outcome: Outcome, sentFrom: number | undefined) => {
    count.current += 1;
    setConfirmed({ id: count.current, outcome });
    setConfirmedAt((shown) => confirmationPlace(outcome, shown));
    if ('line' in outcome) focus.line.current = outcome.line;
    if (outcome.kind === 'moved' || outcome.kind === 'moved-back') setEditor((open) => (open !== null && open.opened === sentFrom ? { ...open, anchor: lineMoved(outcome) } : open));
  };
  // Undo's outcome lands after its request, through the callback of the render whose Undo sent it: `editor` is the one open then.
  const { undo, undoing } = useUndo(confirmed, (outcome) => confirm(outcome, editor?.opened));

  // Opening an editor or the Name form is the user's next action: the confirmation and its Undo end (G15), and
  // either closes the other, storing nothing. An editor's line is the row's, number and exact text, from the
  // read this view rendered, which no later read moves (G13).
  const openEditor = (anchor: Anchor, returnTo?: NameFormDraft) => {
    count.current += 1;
    focus.line.current = anchor.line;
    setConfirmed(null);
    // The editor says what Enter does in it; the pencil that opened it goes without a blur.
    setFocused(null);
    setAdding(false);
    setAddDraft(undefined);
    setEditor({ opened: count.current, anchor, returnTo });
  };
  const openForm = () => {
    setConfirmed(null);
    setFocused(null);
    setEditor(null);
    setAddDraft(undefined);
    setAdding(true);
  };
  const actions = useLatest({
    edit: (item) => {
      if (!waiting) openEditor({ line: item.line, text: item.text });
    },
    fix: (line, text) => {
      if (!waiting) showTextView?.(line, text);
    },
    focusRow: (control) => {
      if (control !== null) focus.line.current = control.line;
      setFocused(control);
    },
    // A change the editor or the form stored shows its confirmation and closes them; the focus goes to the
    // changed row's pencil, or, for a removed line, to Undo, never to nothing (G32). A move keeps the editor open
    // on its line, the focus on the control that moved it, so the next move needs no reopening.
    stored: (outcome) => {
      // Every other edit waits while the editor's change awaits its reply: the editor open now sent it.
      confirm(outcome, editor?.opened);
      if (outcome.kind === 'moved') return revealMove(outcome.line);
      setEditor(null);
      setAdding(false);
      setAddDraft(undefined);
      focus.ask(outcome.kind === 'removed' ? 'undo' : { line: focus.line.current });
    },
    editInstead: (anchor) => openEditor(anchor, editor?.returnTo),
    editFromAdd: (anchor, draft) => openEditor(anchor, draft),
    closeEditor: () => {
      setFocused(null);
      if (editor?.returnTo !== undefined) {
        setAddDraft(editor.returnTo);
        setEditor(null);
        setAdding(true);
        return;
      }
      focus.ask({ line: place?.line ?? focus.line.current });
      setEditor(null);
    },
    finishEditor: () => {
      setFocused(null);
      focus.ask({ line: place?.line ?? focus.line.current });
      setEditor(null);
    },
    add: () => {
      if (!waiting) {
        addOrigin.current = 'header';
        openForm();
      }
    },
    // Cancel: the form gives the focus back to whichever *Add mapping* control opened it.
    closeForm: () => {
      if (addOrigin.current === 'inline') returnToInline.current = true;
      setAddDraft(undefined);
      setAdding(false);
    },
    addFocus: setFocused,
    copyFocus: (on) => setFocused(on ? 'copy' : null),
    editorSays: setEditorSays,
    busy: setWaiting,
    // Typing into the editor or the form is the user's next action: a confirmation shown with it ends (G15).
    typed: () => {
      if (confirmed !== null) setConfirmed(null);
    },
    undo: () => void undo(),
    undoFocus: (on) => setFocused(on ? 'undo' : null),
  });

  // The footer names the focused row's line as now read (L2).
  const focusedNow = focused === null || typeof focused === 'string' ? focused : lineNow(items, focused);
  const enter = whatEnterDoes(focusedNow, { confirmed, undoing, waiting, adding, editorSays: editor === null && !adding ? null : editorSays });
  useEffect(() => sayWhatEnterDoes?.(enter), [enter, sayWhatEnterDoes]);

  // When Add mapping opened from the empty-state inline button is cancelled, restore focus after the button remounts.
  useLayoutEffect(() => {
    if (adding || !returnToInline.current) return;
    returnToInline.current = false;
    (inlineAddButton.current ?? headerControls?.querySelector<HTMLElement>('.list-add'))?.focus();
  }, [adding, headerControls]);

  const addMapping = stored !== undefined && (
    <AddMapping
      document={stored}
      open={adding}
      initialDraft={addDraft}
      header={headerControls}
      showLabel={headerLabels}
      restoreFocusOnCancel={addOrigin.current !== 'inline'}
      openerTab={openerTab}
      waiting={waiting}
      onOpen={actions.add}
      onSaved={actions.stored}
      onEditInstead={actions.editFromAdd}
      onCancel={actions.closeForm}
      onBusy={actions.busy}
      onTyped={actions.typed}
      sayWhatEnterDoes={actions.editorSays}
      onFocusChange={actions.addFocus}
    />
  );

  const noMappings = stored !== undefined && !items.some((item) => item.kind === 'mapping');

  return (
    <div className="list-view" ref={root} {...focus.watch}>
      {unread !== null && (
        <p className="settings-alert" role="alert">
          The document could not be read. Chrome said: {unread}
        </p>
      )}
      {/* At the top, below the header whose plus opens it. */}
      {addMapping}
      {noMappings && (
        <div className="list-empty">
          <p className="settings-text">The document has no mappings.</p>
          {!adding && (
            <button
              ref={inlineAddButton}
              type="button"
              className="settings-button settings-button-primary list-empty-add"
              aria-disabled={waiting}
              onClick={() => {
                if (waiting) return;
                addOrigin.current = 'inline';
                openForm();
              }}
              onFocus={() => actions.addFocus('add')}
              onBlur={() => actions.addFocus(null)}
            >
              Add mapping
            </button>
          )}
        </div>
      )}
      {entries.length > 0 && (
        <ListLines
          entries={entries}
          numberDigits={numberDigits}
          stored={stored ?? ''}
          editor={editor}
          offersTabUrl={openerTab !== undefined}
          tabUrl={openerTab?.url}
          confirmed={confirmed}
          own={own}
          undoing={undoing}
          waiting={waiting}
          actions={actions}
        />
      )}
    </div>
  );
}

/** The stored document as last read, read as the view opens and after every change to it (State); undefined until the first read lands. */
function useStoredDocument() {
  const [stored, setStored] = useState<string>();
  // What Chrome said when the last read failed, until one succeeds; the rows of the last read stay.
  const [unread, setUnread] = useState<string | null>(null);
  useEffect(() => {
    let open = true;
    // Every read asks again, and Chrome answers reads in the order they were made, so the last shows the latest.
    const read = () =>
      chrome.storage.local.get('mappings').then(
        ({ mappings }) => {
          if (!open) return;
          setStored(readMappings(mappings));
          setUnread(null);
        },
        (error: unknown) => {
          if (open) setUnread(chromeMessage(error));
        },
      );
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'mappings' in changes) void read();
    };
    chrome.storage.onChanged.addListener(changed);
    void read();
    return () => {
      open = false;
      chrome.storage.onChanged.removeListener(changed);
    };
  }, []);
  return { stored, unread };
}

/**
 * Where the focus goes as the list is drawn (G32): where a change asked (`ask`), once it is drawn; else, when the
 * control that had it went (a pencil with its row, *Fix in text*, Undo with its confirmation or for a refusal,
 * the editor), the view's control nearest `line`, the line it was last at; else the control that kept it stays
 * in view. Keyed to what can go, not run on every render: the accessibility pass blurs each control on purpose.
 * `onMoved` is called as it moves the focus, since a control that went took no blur with it.
 */
function useFocusKeeping(root: RefObject<HTMLElement | null>, own: RefObject<HTMLElement | null>, entries: readonly ListEntry[], confirmed: Confirmed | null, onMoved: () => void) {
  const request = useRef<FocusRequest | null>(null);
  const line = useRef(1);
  // Whether the focus was last inside the view, so a control of the view that goes gives it back there.
  const held = useRef(false);
  useLayoutEffect(() => {
    const view = root.current;
    const asked = request.current;
    request.current = null;
    if (view === null) return;
    const active = document.activeElement;
    // A row control that keeps the focus has the line it is now drawn at.
    const row = active?.closest<HTMLElement>('li[data-line]');
    if (row !== null && row !== undefined && view.contains(row)) line.current = Number(row.dataset.line);
    const lost = held.current && active === document.body;
    // A request still waiting for its row is due while the focus stays where it went meanwhile.
    const due = asked !== null && (asked.meanwhile === undefined || active === asked.meanwhile || active === document.body);
    if (!due && !lost) {
      // The control that keeps the focus stays in view as lines around it come and go (G32).
      if (active instanceof HTMLElement && view.contains(active)) active.scrollIntoView({ block: 'nearest' });
      return;
    }
    const to = due ? asked.to : { line: line.current };
    let target = to === 'undo' && offersUndo(confirmed) ? (own.current?.querySelector<HTMLElement>('button') ?? undefined) : undefined;
    if (target === undefined) {
      const at = to === 'undo' ? line.current : to.line;
      target = rowControl(view, at) ?? undefined;
      if (target === undefined) {
        target = nearestControl(view, at, own.current);
        // Once: the read that lists a line the change added is the next one.
        if (due && asked.meanwhile === undefined && target !== undefined) request.current = { to, meanwhile: target };
      }
    }
    if (target !== undefined && target !== active) {
      onMoved();
      target.focus();
    }
    // Its Undo in view after the change, beside the row that has the focus (G15).
    if (due) own.current?.scrollIntoView({ block: 'nearest' });
  }, [entries, confirmed]);
  return {
    line,
    ask: (to: FocusRequest['to']) => (request.current = { to }),
    watch: {
      onFocus: () => (held.current = true),
      onBlur: (event: FocusEvent) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) held.current = false;
      },
    },
  };
}

/**
 * Brings a move's confirmation into view below the editor once the read lists the moved line where the move
 * put it (`place`, the editor's), the focus staying, in view, on the control that moved it (G15, G32).
 */
function useMoveRevealing(own: RefObject<HTMLElement | null>, place: Place | null) {
  const due = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (due.current === null || place?.line !== due.current) return;
    due.current = null;
    own.current?.scrollIntoView({ block: 'nearest' });
    if (document.activeElement instanceof HTMLElement) document.activeElement.scrollIntoView({ block: 'nearest' });
  }, [own, place]);
  return (line: number) => {
    due.current = line;
  };
}

/**
 * One-shot popup focus handoff (G32): when the List view's initial async storage read resolves in the popup,
 * moves focus to its first interactive control only if focus is still on the active settings tab or document body,
 * never stealing focus the user already moved elsewhere or firing again on later redraws.
 */
function useInitialPopupFocus(root: RefObject<HTMLElement | null>, enabled: boolean, ready: boolean) {
  const done = useRef(false);
  useLayoutEffect(() => {
    if (!enabled || !ready || done.current) return;
    done.current = true;
    const view = root.current;
    if (view === null) return;
    const active = document.activeElement;
    if (active !== document.body && !active?.matches('.settings-nav [aria-current="page"]')) return;
    const controls = view.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]');
    const first = [...controls].find((control) => control.tabIndex >= 0 && !control.matches(':disabled'));
    first?.focus();
  }, [root, enabled, ready]);
}

/** `actions` as one object that is the same on every render and calls the latest of each, so the list is drawn again only when what it shows changes. */
function useLatest(actions: ListActions): ListActions {
  const latest = useRef(actions);
  latest.current = actions;
  return useMemo(
    () => ({
      edit: (item) => latest.current.edit(item),
      fix: (line, text) => latest.current.fix(line, text),
      focusRow: (control) => latest.current.focusRow(control),
      stored: (outcome) => latest.current.stored(outcome),
      editInstead: (anchor) => latest.current.editInstead(anchor),
      editFromAdd: (anchor, draft) => latest.current.editFromAdd(anchor, draft),
      closeEditor: () => latest.current.closeEditor(),
      finishEditor: () => latest.current.finishEditor(),
      add: () => latest.current.add(),
      closeForm: () => latest.current.closeForm(),
      addFocus: (on) => latest.current.addFocus(on),
      copyFocus: (on) => latest.current.copyFocus(on),
      editorSays: (text) => latest.current.editorSays(text),
      busy: (busy) => latest.current.busy(busy),
      typed: () => latest.current.typed(),
      undo: () => latest.current.undo(),
      undoFocus: (on) => latest.current.undoFocus(on),
    }),
    [],
  );
}

/** `focused` with its row's line as `items` now list it; null once no row has its key. */
function lineNow(items: readonly ListItem[], focused: FocusedRow): RowControl | null {
  const item = items.find((each) => each.key === focused.key);
  return item === undefined ? null : { control: focused.control, line: item.line };
}

/** The control of the row of `line` in `view`, a pencil or *Fix in text*; null while no row lists that line. */
function rowControl(view: HTMLElement, line: number): HTMLElement | null {
  return view.querySelector<HTMLElement>(`li[data-line="${line}"] button`);
}

/**
 * The row control nearest `line` in `view`, at it or above, else the first; with none, Undo while it is
 * offered, else the control just before the view, where Shift+Tab from it would go.
 */
function nearestControl(view: HTMLElement, line: number, confirmation: HTMLElement | null): HTMLElement | undefined {
  const rows = [...view.querySelectorAll<HTMLElement>('li[data-line]')];
  const row = rows.filter((each) => Number(each.dataset.line) <= line).at(-1) ?? rows[0];
  return row?.querySelector<HTMLElement>('button') ?? confirmation?.querySelector<HTMLElement>('button') ?? controlBefore(view);
}

function controlBefore(view: HTMLElement): HTMLElement | undefined {
  const controls = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')];
  return controls.filter((control) => control.tabIndex >= 0 && view.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING).at(-1);
}
