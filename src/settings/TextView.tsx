// The Text view (In use, "Edit the text", "The most common failure"; G16, G17, G18, G21, G31; Composition,
// "Settings views"): the whole stored document in a native text area with a short grammar hint, and Save.
// The view holds two texts: the draft, which is what the text area holds, and the base, the stored string
// exactly as read (CRLF endings and all, empty when absent), never taken from the text area, which turns CRLF
// into LF (S14). The base moves only when the view loads the stored document, after an applied Save, and when
// a change is brought in, so the worker's check that the stored document is still the base keeps a Save from
// overwriting a change the view did not take in (G18). Save validates the draft with the document module and
// stores it, through the worker's *replace*, exactly as the text area holds it, or stores nothing and lists
// every error by its line. Refused because the stored document changed, it offers to bring that change into
// the draft (`MergeOffer`), the text area read-only until it is brought in, since the merge is of the text
// submitted. In the popup it also offers *Copy tab URL*. In both hosts it puts *Import…* and *Export…* in the
// host's header, at its top right.
// The draft is kept by the worker as it is typed, with its base (G19; State `draft`; `draft-keeping.ts`), and
// goes once the stored document holds its text. As the view opens it offers a draft another view kept, to
// resume, text and base restored, or to discard (`DraftOffer`); one the stored document holds is dropped
// without asking. Import over the view's own unsaved text asks there, before anything is replaced, since a
// record another view's edit or Save has replaced since no longer holds that text; with nothing unsaved, Import
// shows the view afresh, and the file's text arrives as the draft against the base it loads, after asking
// whether to replace another view's kept draft with unsaved changes (G19, G20). A switch to the List view over
// unsaved changes asks first: save and switch, keep the draft and switch, or stay (`SwitchQuestion`; G19).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { documentErrors } from '../document/grammar';
import { mergeTexts, type MergePart } from '../document/merge';
import { documentHolds, isDraft, isNamed, nameOf, type Draft } from '../draft';
import { useEscape } from '../escape';
import { chromeMessage, send } from '../requests';
import { readMappings } from '../stored-document';
import { discardDraft, draftRequestsAnswered, keepDraft, type DraftKeeping, type Edit } from './draft-keeping';
import { DraftOffer } from './DraftOffer';
import { Export, EXPORT_FILE_NAME } from './Export';
import { Import, type ImportedText } from './Import';
import { MergeOffer } from './MergeOffer';
import type { SettingsView, SettingsViewProps } from './settings-view';
import { SwitchQuestion } from './SwitchQuestion';
import {
  isTextDirty,
  placeCaret,
  useTextEditorErgonomics,
  useTextViewHandoffs,
  whatEnterDoes,
  type Focused,
  type Outcome,
} from './text-editor';
import { TextEditorStatus } from './TextEditorStatus';
import { TextErrors } from './TextErrors';
import './settings.css';
import './text-view.css';

/** What Import's file meets in the view: nothing unsaved; unsaved text Chrome did not keep, with what Chrome said; or unsaved text the view asks about. */
type ImportMeets = { kind: 'nothing-unsaved' } | { kind: 'not-kept'; message: string } | { kind: 'asked' };

/**
 * The Text view as a host shows it: *Import…* and *Export…* in the host's header, and below, the text area with
 * Save, shown afresh for each Import over nothing unsaved with the file as its draft, which asks about another
 * view's kept draft as it opens (G19, G20). The host's caret line is for the view as it opens.
 */
export function TextView({ headerControls, sayWhatEnterDoes, caretLine, ...props }: SettingsViewProps) {
  const [imported, setImported] = useState<{ file: ImportedText; count: number }>();
  const [dirty, setDirty] = useState(false);
  const hasUnsaved = useRef((_storedText: string) => false);
  const appliedCaretId = useRef(0);
  // Set by the view as it opens. Import over unsaved text is refused when Chrome did not keep it, and else asked
  // about in the view that holds it, never taken by a view shown afresh (G19).
  const meetImport = useRef(async (_file: ImportedText): Promise<ImportMeets> => ({ kind: 'nothing-unsaved' }));
  // A file read once the view has gone goes nowhere: the user left the view they imported it into.
  const take = async (file: ImportedText): Promise<string | null> => {
    const meets = await meetImport.current(file);
    if (meets.kind === 'not-kept') return `Not imported: Chrome is not keeping your unsaved text, which ${file.fileName} would replace. Save it, then import again. Chrome said: ${meets.message}`;
    if (meets.kind === 'nothing-unsaved') {
      if (caretLine !== undefined) appliedCaretId.current = caretLine.id;
      setImported((last) => ({ file, count: (last?.count ?? 0) + 1 }));
    }
    return null;
  };
  const [focused, setFocused] = useState<'import' | 'export' | null>(null);
  const [editorSays, setEditorSays] = useState('Enter does nothing');
  const enter = focused === 'import' ? 'Enter chooses a file to import' : focused === 'export' ? `Enter downloads ${EXPORT_FILE_NAME}` : editorSays;
  useEffect(() => sayWhatEnterDoes?.(enter), [enter, sayWhatEnterDoes]);
  const focusChange = (control: 'import' | 'export') => (on: boolean) => setFocused(on ? control : null);
  return (
    <>
      <Import header={headerControls} onImport={take} onFocusChange={focusChange('import')} />
      <Export header={headerControls} hasUnsavedEdits={(text) => hasUnsaved.current(text)} dirty={dirty} onFocusChange={focusChange('export')} />
      <TextEditor
        key={imported?.count ?? 0}
        {...props}
        caretLine={caretLine}
        appliedCaretId={appliedCaretId}
        imported={imported?.file}
        meetImport={meetImport}
        hasUnsaved={hasUnsaved}
        onDirtyChange={setDirty}
        sayWhatEnterDoes={setEditorSays}
      />
    </>
  );
}

interface TextEditorProps extends SettingsViewProps {
  /**
   * After Import: the file, whose text the view takes as its draft, against the base it loads, as it first shows
   * the document, once it has asked over a kept draft with unsaved changes; nothing is stored until Save.
   */
  imported?: ImportedText;
  /** Last `caretLine.id` already applied or superseded by Import, shared across Import remounts. */
  appliedCaretId: RefObject<number>;
  /**
   * Set by the view as it opens: resolves, once its draft requests have their replies, with what Import's file
   * meets, the view asking first about unsaved text Chrome kept.
   */
  meetImport: RefObject<(file: ImportedText) => Promise<ImportMeets>>;
  /** Reports whether this editor holds unsaved changes against `storedText` (shared with Export). */
  hasUnsaved: RefObject<(storedText: string) => boolean>;
  onDirtyChange(dirty: boolean): void;
}

type PendingSwitch = { proceed: () => void; decline?: () => void };

function TextEditor({ sayWhatEnterDoes, caretLine, appliedCaretId, openerTab, imported, meetImport, hasUnsaved, onDirtyChange, guardSwitch, registerExitHooks }: TextEditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  // The stored document as the view last loaded it or saved it.
  const base = useRef('');
  // What the text area held after the last load or applied Save: while it still holds that, nothing is typed.
  // Null once a Save did not store: the text submitted is the user's, kept until a Save stores or the view
  // closes, so no read replaces it or the outcome said of it (G17).
  const loadedText = useRef<string | null>('');
  // Whether the text area has held the stored document, which it does from the first read on.
  const everLoaded = useRef(false);
  // The stored document as last read: the text holds no unsaved change while it is this (G19).
  const stored = useRef('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  // Resolves once no Save is in flight: Import's file waits for it, so the Save's reply never settles a text that replaced the one it stored.
  const saveEnded = useRef<Promise<void>>(Promise.resolve());
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [focused, setFocused] = useState<Focused>(null);
  // After a Save refused as `changed`, until the change is brought in: the merge of the text submitted with the
  // stored text the reply carried, which becomes the base when the merge is brought in (G18).
  const [offer, setOffer] = useState<{ parts: MergePart[]; stored: string } | null>(null);
  // What Enter does on the offer's control that has the focus.
  const [offerSays, setOfferSays] = useState<string | null>(null);
  // The draft another Text view kept, offered as this one opens and followed in storage until the user resumes
  // or discards it, or asked about when Import's file waits; the text area takes no typing meanwhile.
  const [kept, setKept] = useState<Draft | null>(null);
  const keptNow = useRef<Draft | null>(null);
  // Import's file, taken once, until its text is in the text area: the name it is asked about by.
  const importing = useRef(imported ?? null);
  const [importingName, setImportingName] = useState(imported?.fileName ?? null);
  // Import's file over the view's own unsaved text, asked about here until the user answers.
  const [ownAsked, setOwnAsked] = useState<{ file: ImportedText; edit: Edit } | null>(null);
  const ownAskedNow = useRef<{ file: ImportedText; edit: Edit } | null>(null);
  const mounted = useRef(false);
  const [discardFailure, setDiscardFailure] = useState<string | null>(null);
  // What Chrome said when the worker did not keep this view's draft, shown apart from what Save came to.
  const [notKept, setNotKept] = useState<string | null>(null);
  const notKeptNow = useRef<string | null>(null);
  const keeping = useRef<DraftKeeping | null>(null);
  const readStored = useRef(() => {});
  // While a switch to the List view is asked about: the host's accept/decline callbacks.
  const switching = useRef<PendingSwitch | null>(null);
  // While *Keep the draft and switch* awaits the worker's reply.
  const keepingToSwitch = useRef(false);
  // A switch to the List view made while Import's file waits to go into the text area: it waits with the file.
  const switchWithFile = useRef<PendingSwitch | null>(null);
  // Whether Chrome refused the first read, which leaves Import's file no base to go in against.
  const firstReadRefused = useRef(false);
  const [asking, setAsking] = useState(false);
  // What Enter does on the question's control that has the focus.
  const [questionSays, setQuestionSays] = useState<string | null>(null);
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  const ergonomics = useTextEditorErgonomics({
    textArea,
    keeping,
    stored,
    base,
    loadedText,
    mounted,
    outcome,
    setOutcome,
    onDirtyChange,
    canDiscard: () => everLoaded.current && !inFlight.current && offer === null && keptNow.current === null && importing.current === null && ownAskedNow.current === null && switching.current === null,
    onSave: () => saveRef.current(),
  });

  // The document is read as the view opens and again after every change to it (State). A read that lands
  // while nothing is typed loads the stored document as both texts; one that lands over typing changes
  // neither, so the next Save is refused rather than overwriting what the view did not show (G18). Reads
  // that land during a Save are left to the read made after its reply. The first read also takes the kept
  // draft, and while one is offered every change to it is read too.
  useEffect(() => {
    let open = true;
    mounted.current = true;
    const keeper = keepDraft(
      (message) => {
        notKeptNow.current = message;
        if (open) setNotKept(message);
      },
      () => void read(),
    );
    keeping.current = keeper;
    hasUnsaved.current = (storedText: string) => isTextDirty(keeper, storedText);
    meetImport.current = async (file) => {
      await keeper.flush();
      await saveEnded.current;
      const edit = keeper.unsavedEdit(stored.current);
      if (edit === undefined) return { kind: 'nothing-unsaved' };
      if (notKeptNow.current !== null) return { kind: 'not-kept', message: notKeptNow.current };
      ownAskedNow.current = { file, edit };
      if (open) setOwnAsked(ownAskedNow.current);
      return { kind: 'asked' };
    };
    const landed = (storedText: string, draft: Draft | undefined) => {
      const area = textArea.current;
      if (!open || area === null) return;
      stored.current = storedText;
      if (!everLoaded.current) return firstShown(area, storedText, draft);
      if (keptNow.current !== null) follow(storedText, draft);
      if (inFlight.current) return;
      // Nothing typed since the load: compare against `storedText` (not `base.current`) so a draft edited
      // back to `base` while another tab saved newer text is never silently overwritten or discarded (G18, G19).
      if (storedText !== base.current && area.value === loadedText.current && !keeper.unsaved(storedText)) {
        const [start, end] = [area.selectionStart, area.selectionEnd];
        area.value = storedText;
        base.current = storedText;
        loadedText.current = area.value;
        area.setSelectionRange(Math.min(start, area.value.length), Math.min(end, area.value.length));
        ergonomics.clearRevalidate();
        setOutcome(null);
        keeper.settled();
        ergonomics.syncCaret();
      }
      ergonomics.syncDirty();
      // After any load above, which leaves nothing unsaved.
      switchUnasked();
    };
    let reads = 0;
    const read = async () => {
      const made = ++reads;
      // A Text view opened again in this page reads `draft` once the closed one's requests have landed (G19).
      if (!everLoaded.current) await draftRequestsAnswered();
      let items: Record<string, unknown>;
      // Storage answers with what it holds then or later, after every edit the keeper has been told of so far.
      const seen = keeper.reading();
      try {
        items = await chrome.storage.local.get(['mappings', 'draft']);
      } catch (error) {
        if (open && !everLoaded.current) {
          setOutcome({ kind: 'unread', message: chromeMessage(error) });
          firstReadRefused.current = true;
          settleSwitchWithFile(false);
        }
        return;
      }
      const storedText = readMappings(items.mappings);
      // Every answer tells the keeper whether the stored document held the text after it was made (G19), even
      // after the view has closed, except during a Save, whose reply is followed by a read. One answered after a
      // later read was made shows an older state than the later one, which lands instead.
      if (!inFlight.current) keeper.storedRead(storedText, seen, made === reads);
      if (made === reads) landed(storedText, isDraft(items.draft) ? items.draft : undefined);
    };
    readStored.current = () => void read();
    // The document as its last change wrote it: a draft the worker then removes, as it does once another view's
    // Save stores the draft's text, can leave the text this view holds kept nowhere, which the keeper keeps again (G19).
    let written: string | undefined;
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      if ('mappings' in changes) written = readMappings(changes.mappings!.newValue);
      if ('mappings' in changes || ('draft' in changes && (!everLoaded.current || keptNow.current !== null))) void read();
      const draft = changes.draft;
      if (draft !== undefined && draft.newValue === undefined && isDraft(draft.oldValue)) keeper.draftRemoved(draft.oldValue, written);
    };
    // Leaving the page sends what is not yet sent, where Chrome lets the page finish it.
    const leaving = () => void keeper.flush();
    chrome.storage.onChanged.addListener(changed);
    window.addEventListener('pagehide', leaving);
    void read();
    return () => {
      open = false;
      mounted.current = false;
      switching.current = null;
      chrome.storage.onChanged.removeListener(changed);
      window.removeEventListener('pagehide', leaving);
      // Leaving the view while the page stays open, by Back or for another view, sends what is not yet sent (G19).
      void keeper.flush();
    };
  }, []);

  const handoffs = useTextViewHandoffs({
    caretLine,
    appliedCaretId,
    registerExitHooks,
    textArea,
    keeping,
    stored,
    loadedText,
    everLoaded,
    mounted,
    hasKeptOffer: () => keptNow.current !== null,
    hasBlockingQuestion: () => keptNow.current !== null || importing.current !== null || ownAskedNow.current !== null || offer !== null || switching.current !== null,
    onForeignDraft: (draft) => showKept(draft),
    syncCaret: ergonomics.syncCaret,
  });

  // A switch to the List view (by its id in `views.ts`, which lists this view) over unsaved changes, as the
  // keeper of the draft tells them, waits on the user's answer (G19); any other switch, and one with nothing
  // unsaved, goes at once, and the view's leaving keeps the draft, as a return to search does. Import's file is
  // an unsaved change the keeper is told of only once it is in the text area (G20): until then a switch to the
  // List view waits with it, so the file is never dropped unasked.
  useEffect(() => {
    const mayAsk = (to: SettingsView) => to.id === 'list';
    guardSwitch?.({
      mayAsk,
      switching: (to, proceed, decline) => {
        if (mayAsk(to) && fileWaitsForView()) {
          switchWithFile.current?.decline?.();
          switchWithFile.current = { proceed, decline };
          return;
        }
        if (!mayAsk(to) || keeping.current?.unsaved(stored.current) !== true) return proceed();
        switching.current?.decline?.();
        switching.current = { proceed, decline };
        setAsking(true);
      },
    });
    return () => guardSwitch?.(null);
  }, [guardSwitch]);

  // The first read: the stored document as both texts, and a kept draft offered, or asked about when Import's
  // file waits; with no kept draft, Import's file is the draft against the stored document as its base (G20). A
  // kept draft the stored document holds is no unsaved change and goes without asking (How G19).
  const firstShown = (area: HTMLTextAreaElement, storedText: string, draft: Draft | undefined) => {
    everLoaded.current = true;
    base.current = storedText;
    area.value = storedText;
    loadedText.current = area.value;
    if (draft !== undefined && !documentHolds(storedText, draft.text)) showKept(draft);
    else {
      // With a draft to drop, Import's file waits for the drop.
      if (draft !== undefined) drop(draft);
      else takeImport();
      if (importing.current === null) {
        if (!handoffs.applyPendingCaret(area)) placeCaret(area, { start: 0, end: 0 }, false);
      }
    }
    ergonomics.syncDirty();
    ergonomics.syncCaret();
    setLoaded(true);
  };

  const showKept = (draft: Draft) => {
    keptNow.current = draft;
    setKept(draft);
    // A kept draft found as Import's file waits is asked about first: a switch the file held gives way to it.
    const waitingSwitch = switchWithFile.current;
    switchWithFile.current = null;
    waitingSwitch?.decline?.();
  };

  // A kept draft the stored document holds goes without asking (How G19), by its name alone: read with it, the
  // document held its text after it was typed, so a change landing since leaves it no unsaved edit. Import's file
  // goes in once the draft has gone.
  const drop = (draft: Draft) => {
    void discardDraft(nameOf(draft)).then(() => {
      if (mounted.current && importing.current !== null && keptNow.current === null) takeImport();
    });
  };

  // Import's file goes into the text area as the draft, against the base the view loaded; nothing is stored.
  // Its edit is made when the user imported, or when they chose to replace a kept draft with it, so a draft typed
  // since in another view stays the newer one (Composition, *draft set*).
  const takeImport = (madeAt = importing.current?.time) => {
    const area = textArea.current;
    const file = importing.current;
    if (area === null || file === null) return;
    importing.current = null;
    setImportingName(null);
    area.value = file.text;
    loadedText.current = null;
    keeping.current?.edited(area.value, base.current, stored.current, madeAt);
    void keeping.current?.flush();
    ergonomics.setImportedFileName(file.fileName);
    ergonomics.syncDirty();
    if (!handoffs.applyPendingCaret(area)) {
      placeCaret(area, { start: 0, end: 0 }, true);
      ergonomics.syncCaret();
    }
    settleSwitchWithFile(true);
  };

  // Whether Import's file waits for the view, not for the user's answer about a kept draft: for the first read
  // to give it a base, or for a kept draft the stored document holds to be dropped.
  const fileWaitsForView = () => importing.current !== null && keptNow.current === null && !firstReadRefused.current;

  // A switch the file held, now that the file is the draft (`asks`) or cannot be: it asks over unsaved text as
  // any switch to the List view does, else goes.
  const settleSwitchWithFile = (asks: boolean) => {
    const pending = switchWithFile.current;
    if (pending === null) return;
    switchWithFile.current = null;
    if (!asks || keeping.current?.unsaved(stored.current) !== true) return pending.proceed();
    switching.current = pending;
    setAsking(true);
  };

  // While a kept draft is offered or asked about, it is the draft stored now: withdrawn once there is none, or
  // dropped once the stored document holds its text.
  const follow = (storedText: string, draft: Draft | undefined) => {
    if (draft !== undefined && !documentHolds(storedText, draft.text)) return showKept(draft);
    withdraw();
    if (draft !== undefined) drop(draft);
    else takeImport();
  };

  // The offer goes; if it had the focus, the text area takes it, the caret on the fragment's line.
  const withdraw = () => {
    const area = textArea.current;
    const hadFocus = root.current?.querySelector('.draft-offer')?.contains(document.activeElement) === true;
    keptNow.current = null;
    setKept(null);
    setDiscardFailure(null);
    if (area !== null && hadFocus) {
      if (!handoffs.applyPendingCaret(area)) {
        placeCaret(area, { start: 0, end: 0 }, true);
        ergonomics.syncCaret();
      }
    }
  };

  // The draft's own text and base: the base it was typed against, so a Save over a document changed since is
  // refused and reaches the merge rather than overwriting that change (G18).
  const resume = () => {
    const area = textArea.current;
    const draft = keptNow.current;
    if (area === null || draft === null) return;
    area.value = draft.text;
    base.current = draft.base;
    // The resumed text is the user's: no read replaces it, as after a Save that did not store.
    loadedText.current = null;
    keeping.current?.holds(draft);
    ergonomics.setImportedFileName(null);
    withdraw();
    ergonomics.syncDirty();
    ergonomics.syncCaret();
  };

  const discardInFlight = useRef(false);
  const discardKept = async () => {
    const draft = keptNow.current;
    if (draft === null || discardInFlight.current) return;
    discardInFlight.current = true;
    setDiscardFailure(null);
    const reply = await discardDraft(nameOf(draft));
    discardInFlight.current = false;
    // An offer that has since followed a newer draft stays: the user discarded the one shown before.
    if (!isNamed(keptNow.current ?? undefined, draft)) return;
    if (reply.kind === 'storage-failed') setDiscardFailure(reply.message);
    else withdraw();
  };

  // Import's file replaces the kept draft the user was asked about, which a discard then names until the
  // view's own draft is stored.
  const replaceWithImport = () => {
    const draft = keptNow.current;
    if (draft === null) return;
    keeping.current?.holds(draft);
    keptNow.current = null;
    setKept(null);
    takeImport(Date.now());
  };

  // Kept, the draft is offered as any kept draft is, and Import's file goes nowhere.
  const keepInsteadOfImport = () => {
    importing.current = null;
    setImportingName(null);
  };

  // Asked over the view's own unsaved text, Import's file replaces it, the view shown afresh with the file as the
  // draft against the stored document as last read, the edit made now; nothing is stored (G20). Kept, the text
  // stays where it is, and the file goes nowhere.
  const replaceOwnWithImport = () => {
    const area = textArea.current;
    const asked = ownAskedNow.current;
    if (area === null || asked === null) return;
    ownAskedNow.current = null;
    setOwnAsked(null);
    area.value = asked.file.text;
    base.current = stored.current;
    loadedText.current = null;
    ergonomics.clearRevalidate();
    setOffer(null);
    setOutcome(null);
    ergonomics.clearDiscardFailure();
    keeping.current?.edited(area.value, base.current, stored.current);
    void keeping.current?.flush();
    ergonomics.setImportedFileName(asked.file.fileName);
    ergonomics.syncDirty();
    placeCaret(area, { start: 0, end: 0 }, true);
    ergonomics.syncCaret();
  };
  const keepOwnInsteadOfImport = () => {
    ownAskedNow.current = null;
    setOwnAsked(null);
    const area = textArea.current;
    if (area !== null && !handoffs.applyPendingCaret(area)) area.focus();
  };

  // What the text area holds is kept as the draft, with the base it is typed against; once the stored document
  // holds it, the draft goes instead (G19).
  const keepText = () => {
    const area = textArea.current;
    if (area !== null) keeping.current?.edited(area.value, base.current, stored.current);
  };

  // Whether the Save stored the text.
  const save = async (): Promise<boolean> => {
    const area = textArea.current;
    if (area === null || !everLoaded.current || inFlight.current || ergonomics.discardInFlight.current || offer !== null || keptNow.current !== null || importing.current !== null || ownAskedNow.current !== null || switching.current !== null) return false;
    ergonomics.clearRevalidate();
    const text = area.value;
    const errors = documentErrors(text);
    inFlight.current = true;
    let ended = () => {};
    saveEnded.current = new Promise((resolve) => (ended = resolve));
    setSaving(true);
    if (errors.length === 0) setOutcome(null);
    ergonomics.clearDiscardFailure();
    // The text submitted is the draft first, so a Save refused (locally or by the worker), or cut short by the popup closing, leaves it kept.
    await keeping.current?.flush();
    if (errors.length > 0) {
      inFlight.current = false;
      if (mounted.current) {
        setSaving(false);
        loadedText.current = null;
        setOutcome({ kind: 'errors', errors });
      }
      ended();
      return false;
    }
    const reply = await send({ kind: 'replace', text, base: base.current });
    inFlight.current = false;
    if (!mounted.current) {
      ended();
      return reply.kind === 'applied';
    }
    setSaving(false);
    loadedText.current = reply.kind === 'applied' ? text : null;
    if (reply.kind === 'applied') {
      base.current = text;
      keeping.current?.settled();
      ergonomics.setImportedFileName(null);
      setOutcome({ kind: 'saved' });
      ergonomics.syncDirty();
      switchUnasked();
    } else if (reply.kind === 'invalid') setOutcome({ kind: 'errors', errors: documentErrors(text) });
    else if (reply.kind === 'changed') {
      setOutcome({ kind: 'changed' });
      setOffer({ parts: mergeTexts(base.current, text, reply.document), stored: reply.document });
    }
    // Chrome refused the write, or no reply came and it may have landed: either way the texts stay as they
    // were, so the next Save applies if nothing landed and is refused if it did, never overwriting it (G21).
    else setOutcome({ kind: 'failed', message: reply.message });
    readStored.current();
    ended();
    return reply.kind === 'applied';
  };
  saveRef.current = save;

  // The question's answers. *Save and switch* is the view's own Save, and the switch follows only once it stored
  // the text; else the view stays as a plain Save leaves it, the focus on Save (G17, G18, G21). *Stay* gives the
  // focus back to the text area, the caret where it was.
  const saveAndSwitch = async () => {
    const pending = switching.current;
    if (pending === null || saveWaits) return;
    switching.current = null;
    setAsking(false);
    saveButton.current?.focus();
    if ((await save()) && mounted.current) pending.proceed();
    else pending.decline?.();
  };
  // *Keep the draft and switch* keeps the view's text as the newest draft, timed at the act, whatever another
  // view kept or saved since, and switches once the worker stored it; refused, the view stays, the question gone,
  // the alert saying the text is not kept, the text there to save (G19, G21; State `draft`).
  const keepAndSwitch = async () => {
    const pending = switching.current;
    if (pending === null || keepingToSwitch.current) return;
    keepingToSwitch.current = true;
    const kept = (await keeping.current?.keepNow()) ?? true;
    keepingToSwitch.current = false;
    if (!mounted.current || switching.current !== pending) return;
    switching.current = null;
    if (kept) return pending.proceed();
    setAsking(false);
    pending.decline?.();
    textArea.current?.focus();
  };
  const stay = () => {
    const pending = switching.current;
    switching.current = null;
    setAsking(false);
    pending?.decline?.();
    // When an Import or draft/merge question remains open beneath SwitchQuestion, return focus to it rather than the read-only textarea.
    const remaining = root.current?.querySelector<HTMLElement>('.draft-offer button, .merge-offer button');
    if (remaining !== null && remaining !== undefined) remaining.focus();
    else if (textArea.current !== null && !handoffs.applyPendingCaret(textArea.current)) textArea.current.focus();
  };
  // A question whose text the stored document comes to hold, as a Save in flight as it was asked stores it, has
  // nothing left to ask: it goes, and the switch goes ahead, as one with nothing unsaved does (G19).
  const switchUnasked = () => {
    if (!mounted.current) return;
    const pending = switching.current;
    if (pending === null || keeping.current?.unsaved(stored.current) === true) return;
    switching.current = null;
    setAsking(false);
    pending.proceed();
  };

  // The merge, with the versions chosen, becomes the draft and the stored text it merged the base, so the next
  // Save stores both sides' changes, or is refused again if the document changed since. Nothing is stored here.
  // It is an edit: the kept draft takes the new base even when the text is as it was, so a draft resumed later
  // is not merged again against the old one.
  const bringIn = (merged: string) => {
    const area = textArea.current;
    if (area === null || offer === null) return;
    ergonomics.clearRevalidate();
    area.value = merged;
    base.current = offer.stored;
    setOffer(null);
    setOutcome({ kind: 'merged' });
    ergonomics.clearDiscardFailure();
    keepText();
    ergonomics.syncDirty();
    if (!handoffs.applyPendingCaret(area)) {
      placeCaret(area, { start: 0, end: 0 }, true);
      ergonomics.syncCaret();
    }
  };

  const waiting = ownAsked !== null ? 'question' : kept === null ? (importingName === null ? null : 'import') : importingName === null ? 'offer' : 'question';
  // The unsaved text offered or asked about: the view's own, which Import's file would replace, or another view's kept draft.
  const offered =
    ownAsked !== null
      ? { key: 'own', draft: ownAsked.edit, importing: ownAsked.file.fileName, onReplace: replaceOwnWithImport, onKeep: keepOwnInsteadOfImport }
      : kept !== null
        ? { key: importingName === null ? 'offer' : 'import', draft: kept, importing: importingName, onReplace: replaceWithImport, onKeep: keepInsteadOfImport }
        : null;
  const saveWaits = !loaded || saving || offer !== null || waiting !== null;
  useEscape(() => {
    if (inFlight.current || keepingToSwitch.current || discardInFlight.current || ergonomics.discardInFlight.current) return true;
    if (asking) {
      stay();
      return true;
    }
    if (offered !== null && offered.importing !== null) {
      offered.onKeep();
      return true;
    }
    return false;
  });
  const enter = questionSays ?? offerSays ?? whatEnterDoes(focused, { loaded, saving, discarding: ergonomics.discarding, offered: offer !== null, waiting, asking });
  useEffect(() => sayWhatEnterDoes?.(enter), [enter, sayWhatEnterDoes]);

  return (
    <div className="text-view" ref={root}>
      {asking && (
        <SwitchQuestion
          saveWaits={saveWaits ? whatEnterDoes('save', { loaded, saving, offered: offer !== null, waiting, asking: false }) : null}
          onSave={() => void saveAndSwitch()}
          onKeep={() => void keepAndSwitch()}
          onStay={stay}
          onSayEnter={setQuestionSays}
        />
      )}
      <p className="settings-text" id="text-view-hint">
        {openerTab
          ? 'One per line: name  https://url  \\ note · %s takes typed text.'
          : 'One mapping per line: a name, spaces, and a URL that starts with a scheme, as https: does. A backslash (\\) starts a comment, and a line of only a comment is a section heading. %s in a URL takes the text typed after the name.'}
      </p>
      {offered !== null && (
        <DraftOffer
          // Asked about Import's file, then offered: shown afresh, so the focus is on its first answer again.
          key={offered.key}
          draft={offered.draft}
          importing={offered.importing}
          changedSince={offered.draft.base !== stored.current}
          failure={discardFailure}
          onResume={resume}
          onDiscard={() => void discardKept()}
          onReplace={offered.onReplace}
          onKeep={offered.onKeep}
          onSayEnter={setOfferSays}
        />
      )}
      <textarea
        ref={textArea}
        className="text-view-area"
        aria-label="Document"
        aria-describedby="text-view-hint"
        aria-invalid={outcome?.kind === 'errors' ? true : undefined}
        wrap="off"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        // Read-only until it holds the stored document, from Save until the worker's reply, while a change is
        // offered, whose merge is of the text submitted, while a kept draft is offered, until Import's file is in,
        // and while a switch to the List view is asked about.
        readOnly={saveWaits || asking}
        onInput={() => {
          keepText();
          ergonomics.syncDirty();
          ergonomics.syncCaret();
          ergonomics.clearDiscardFailure();
          setOutcome((shown) => (shown?.kind === 'saved' ? null : shown));
          ergonomics.scheduleRevalidate();
        }}
        onKeyUp={ergonomics.syncCaret}
        onClick={ergonomics.syncCaret}
        onSelect={ergonomics.syncCaret}
        onFocus={() => setFocused('text')}
        onBlur={() => setFocused(null)}
      />
      <TextEditorStatus
        saveButton={saveButton}
        saveDisabled={saveWaits || asking || ergonomics.discarding}
        onSave={() => void save()}
        openerTab={openerTab}
        caret={ergonomics.caret}
        showDirty={ergonomics.dirty && !saving && offer === null && waiting === null && !asking}
        importedFileName={ergonomics.importedFileName}
        discarding={ergonomics.discarding}
        onDiscard={() => void ergonomics.discardOwnChanges()}
        discardFailure={ergonomics.discardFailure}
        saving={saving}
        outcome={outcome}
        notKept={notKept}
        onFocus={setFocused}
      />
      {offer !== null && <MergeOffer parts={offer.parts} onBringIn={bringIn} onSayEnter={setOfferSays} />}
      {outcome?.kind === 'errors' && <TextErrors errors={outcome.errors} onShow={ergonomics.showErrorLine} onFocusLine={(line) => setFocused(line === null ? null : { line })} />}
    </div>
  );
}
