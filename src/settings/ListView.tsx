// The List view (In use, "Edit the list"; F14, G12 to G16, G21, G31, G32, L2, T1; Composition, "Settings
// views"): the stored document line by line, in document order with its own line numbers: each mapping with
// its name, URL, and note, each heading (F14) as one section heading, and each line the extension cannot read
// as an unreadable row with its raw text, why, and *Fix in text*, which shows the host's Text view on that line
// (G16); blank lines are not listed. A sticky filter bar filters by name, URL, note, raw unreadable text, or
// line number without renumbering lines, offers an "N unreadable" filter pill when unreadable lines exist, and
// jumps to any section heading. A mapping row's pencil opens the row editor in the row's place, one at a time;
// no storage change moves or closes an open editor. A change it stores is confirmed beside its line, with Undo
// (G15). *Add mapping*, a plus in the host's header, opens the Name form with no page (G11) at the top of the
// view, restoring scroll on Cancel. The view writes only through the editor's, the form's, and Undo's requests
// (R1), and nothing in it opens a URL (G4, R4).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Anchor } from '../document/anchor';
import { useConfirmationLifetime, useUndo } from '../line-changes/Confirmation';
import type { NameFormDraft } from '../line-changes/NameForm';
import { lineMoved, type Confirmed, type Outcome } from '../line-changes/outcomes';
import { chromeMessage } from '../requests';
import { readMappings } from '../stored-document';
import { AddMapping } from './AddMapping';
import { countUnreadable, filterListItems, isFiltering, listSections, type ListSection } from './list-filter';
import { ListFilterBar, type ListFilterFocus } from './ListFilterBar';
import { ListLines, type FocusedRow, type ListActions, type OpenEditor } from './list-rows';
import {
  readScrollOffset,
  resolveReturnLine,
  rowControl,
  scrollElementBelowSticky,
  useInitialPopupFocus,
  useListFocusKeeping,
  useMoveRevealing,
  writeScrollOffset,
} from './list-scroll';
import { confirmationPlace, editorPlace, listEntries, listItems, numberColumnDigits, whatEnterDoes, type ListItem, type Place, type RowControl } from './list-view';
import type { SettingsViewProps } from './settings-view';
import './settings.css';
import './list-view.css';

/** Where a confirmation stands before there has been one. */
const TOP: Place = { kind: 'before', line: 1 };

export function ListView({
  sayWhatEnterDoes,
  showTextView,
  listReturn,
  onListReturnConsumed,
  headerControls,
  headerLabels,
  focusFirstOnReady,
  openerTab,
}: SettingsViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const inlineAddButton = useRef<HTMLButtonElement>(null);
  const addOrigin = useRef<'header' | 'inline'>('header');
  const returnToInline = useRef(false);
  const savedAddScroll = useRef<number | null>(null);
  const restoreAddScroll = useRef<number | null>(null);
  const pendingJump = useRef<ListSection | null>(null);
  const [jumpTick, setJumpTick] = useState(0);
  const consumedReturnId = useRef<number | null>(null);

  const { stored, unread } = useStoredDocument();
  const [query, setQuery] = useState('');
  const [unreadableOnly, setUnreadableOnly] = useState(false);
  const [editor, setEditor] = useState<OpenEditor | null>(null);
  // Whether *Add mapping*'s Name form is open; an editor and the form are never open together.
  const [adding, setAdding] = useState(false);
  const [addDraft, setAddDraft] = useState<NameFormDraft | undefined>(undefined);
  // While the editor's or the form's change awaits its reply, every other edit waits, so the reply lands on what sent it (G21).
  const [waiting, setWaiting] = useState(false);
  const [editorSays, setEditorSays] = useState('Enter does nothing');
  const [focused, setFocused] = useState<FocusedRow | 'undo' | 'add' | 'copy' | ListFilterFocus | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [confirmedAt, setConfirmedAt] = useState<Place>(TOP);
  const count = useRef(0);
  const own = useRef<HTMLDivElement>(null);

  const items = useMemo(() => (stored === undefined ? [] : listItems(stored)), [stored]);
  const numberDigits = useMemo(() => numberColumnDigits(items), [items]);
  const unreadableCount = useMemo(() => countUnreadable(items), [items]);
  const sections = useMemo(() => listSections(items), [items]);
  const filter = useMemo(() => ({ query, unreadableOnly }), [query, unreadableOnly]);
  const filtering = isFiltering(filter);
  const place = useMemo(() => (editor === null || stored === undefined ? null : editorPlace(stored, editor.anchor)), [editor, stored]);
  const keepEditorLine = editor !== null && place?.kind === 'on' ? place.line : null;
  const visibleItems = useMemo(() => filterListItems(items, filter, keepEditorLine), [items, filter, keepEditorLine]);
  const totalRows = useMemo(() => items.filter((item) => item.kind !== 'heading').length, [items]);
  const matchedRows = useMemo(() => visibleItems.filter((item) => item.kind !== 'heading').length, [visibleItems]);
  const entries = useMemo(
    () => listEntries(visibleItems, editor === null || place === null ? null : { key: `editor ${editor.opened}`, place }, confirmed === null ? null : confirmedAt),
    [visibleItems, editor, place, confirmed === null, confirmedAt],
  );
  const focus = useListFocusKeeping(root, own, entries, confirmed, () => setFocused(null));
  const revealMove = useMoveRevealing(own, place);
  useInitialPopupFocus(root, focusFirstOnReady === true && listReturn === undefined, stored !== undefined);

  // Auto-release "N unreadable" mode when the last unreadable line is fixed (G16); passive so live confirmations stay.
  useEffect(() => {
    if (unreadableOnly && unreadableCount === 0) setUnreadableOnly(false);
  }, [unreadableOnly, unreadableCount]);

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
      if (!waiting) {
        savedAddScroll.current = null;
        openEditor({ line: item.line, text: item.text });
      }
    },
    fix: (line, text) => {
      if (!waiting) {
        showTextView?.(line, text, { line, beforeDocument: stored ?? '', scrollOffset: readScrollOffset(root.current) });
      }
    },
    focusRow: (control) => {
      if (control !== null) focus.line.current = control.line;
      setFocused(control);
    },
    // A change the editor or the form stored shows its confirmation and closes them; the focus goes to the
    // changed row's pencil, or, for a removed line, to Undo, never to nothing (G32). A move keeps the editor open
    // on its line, the focus on the control that moved it, so the next move needs no reopening.
    stored: (outcome) => {
      savedAddScroll.current = null;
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
        savedAddScroll.current = readScrollOffset(root.current);
        openForm();
      }
    },
    // Cancel: the form gives the focus back to whichever *Add mapping* control opened it, and restores scroll for header opens.
    closeForm: () => {
      if (addOrigin.current === 'inline') returnToInline.current = true;
      else if (savedAddScroll.current !== null) {
        restoreAddScroll.current = savedAddScroll.current;
        savedAddScroll.current = null;
      }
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

  // Explicit user filter/clear/pill/section actions end any live Confirmation (G15).
  const handleQueryChange = (next: string) => {
    setConfirmed(null);
    setQuery(next);
  };
  const handleClearFilter = () => {
    setConfirmed(null);
    setQuery('');
    setUnreadableOnly(false);
  };
  const handleToggleUnreadable = () => {
    setConfirmed(null);
    setUnreadableOnly((on) => !on);
  };
  const handleJumpToSection = (section: ListSection) => {
    setConfirmed(null);
    if (!visibleItems.some((item) => item.kind === 'heading' && item.key === section.key)) {
      setQuery('');
      setUnreadableOnly(false);
    }
    pendingJump.current = section;
    setJumpTick((n) => n + 1);
  };

  // Scroll to and focus the chosen section heading cleanly below sticky headers (G4, G32, R4).
  useLayoutEffect(() => {
    const target = pendingJump.current;
    const view = root.current;
    if (target === null || view === null) return;
    const headingLi = view.querySelector<HTMLElement>(`li.list-heading[data-section-key="${CSS.escape(target.key)}"]`);
    if (headingLi === null) return;
    pendingJump.current = null;
    scrollElementBelowSticky(view, headingLi);
    headingLi.querySelector<HTMLElement>('.list-heading-text')?.focus({ preventScroll: true });
    focus.line.current = target.line;
  }, [jumpTick, visibleItems]);

  // Restore scroll offset when header *Add mapping* is cancelled.
  useLayoutEffect(() => {
    if (adding || restoreAddScroll.current === null) return;
    const offset = restoreAddScroll.current;
    restoreAddScroll.current = null;
    writeScrollOffset(root.current, offset);
  }, [adding]);

  // One-shot return from *Fix line N in text*: locate the repaired line in the updated document, reveal if filtered, scroll and focus.
  useLayoutEffect(() => {
    if (listReturn === undefined || stored === undefined || consumedReturnId.current === listReturn.id) return;
    const view = root.current;
    if (view === null) return;
    const targetLine = resolveReturnLine(listReturn, stored);
    const inFullItems = items.some((item) => item.kind !== 'heading' && item.line === targetLine);
    const inVisible = visibleItems.some((item) => item.kind !== 'heading' && item.line === targetLine);
    if (inFullItems && !inVisible && filtering) {
      setQuery('');
      setUnreadableOnly(false);
      return;
    }
    consumedReturnId.current = listReturn.id;
    onListReturnConsumed?.(listReturn.id);
    const row = view.querySelector<HTMLElement>(`li[data-line="${targetLine}"]`);
    if (row !== null) {
      scrollElementBelowSticky(view, row);
      rowControl(view, targetLine)?.focus({ preventScroll: true });
      focus.line.current = targetLine;
      // In the popup, useFitToViewport clamps root height on ResizeObserver after initial render, which can push
      // rows near the bottom of a long list below the viewport; re-align once on the next frame.
      requestAnimationFrame(() => {
        if (root.current !== null && row.isConnected) scrollElementBelowSticky(root.current, row);
      });
    } else {
      writeScrollOffset(view, listReturn.scrollOffset);
    }
  }, [listReturn, stored, items, visibleItems, filtering, onListReturnConsumed]);

  // The footer names the focused row's line as now read (L2).
  const focusedNow = focused === null || typeof focused === 'string' ? focused : lineNow(items, focused);
  const enter = whatEnterDoes(focusedNow, {
    confirmed,
    undoing,
    waiting,
    adding,
    editorSays: editor === null && !adding ? null : editorSays,
    unreadableOnly,
  });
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
    <div className="list-view" ref={root} data-editing={editor !== null || undefined} {...focus.watch}>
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
      {items.length > 0 && !adding && (
        <ListFilterBar
          query={query}
          unreadableOnly={unreadableOnly}
          unreadableCount={unreadableCount}
          sections={sections}
          matchedRows={matchedRows}
          totalRows={totalRows}
          filtering={filtering}
          editing={editor !== null}
          onQueryChange={handleQueryChange}
          onClear={handleClearFilter}
          onToggleUnreadable={handleToggleUnreadable}
          onJumpToSection={handleJumpToSection}
          onFocusControl={setFocused}
        />
      )}
      {entries.length > 0 ? (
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
      ) : (
        filtering &&
        items.length > 0 && (
          <div className="list-filter-empty">
            <p className="settings-text">No matching lines.</p>
            <button
              type="button"
              className="settings-button"
              onClick={handleClearFilter}
              onFocus={() => setFocused('filter-clear')}
              onBlur={() => setFocused(null)}
            >
              Clear filter
            </button>
          </div>
        )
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
