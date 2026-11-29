// The Text view (In use, "Edit the text", "The most common failure"; G16, G17, G18, G21, G31; Composition,
// "Settings views"): the whole stored document in a native text area with a short grammar hint, and Save.
// The view holds two texts: the draft, which is what the text area holds, and the base, the stored string
// exactly as read (CRLF endings and all, empty when absent), never taken from the text area, which turns CRLF
// into LF (S14). The base moves only when the view loads the stored document, after an applied Save, and when
// a change is brought in, so the worker's check that the stored document is still the base keeps a Save from
// overwriting a change the view did not take in (G18). All prompt transitions are owned by `text-prompts.ts`
// so at most one bordered callout renders above the editor+gutter, owning Escape, focus, and footer.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { documentErrors } from '../document/grammar';
import { mergeTexts } from '../document/merge';
import { documentHolds, isDraft, isNamed, nameOf, type Draft } from '../draft';
import { useEscape } from '../escape';
import { storageFailureOf, storageFailureText, type StorageFailure } from '../error-messages';
import { chromeMessage, send } from '../requests';
import { readMappings } from '../stored-document';
import { discardDraft, draftRequestsAnswered, keepDraft, type DraftKeeping } from './draft-keeping';
import { Export, EXPORT_FILE_NAME } from './Export';
import { Import, type ImportedText } from './Import';
import { clearSessionDraft, ownSessionDraft, shouldAutoResumeDraft } from './session-draft';
import type { SettingsViewProps } from './settings-view';
import { TextCallout } from './TextCallout';
import { isTextDirty, placeCaret, useTextEditorErgonomics, whatEnterDoes, type Focused, type Outcome } from './text-editor';
import {
  activePrompt,
  closeDraftOffer,
  closePrompt,
  createMergePrompt,
  EMPTY_PROMPTS,
  escapeActionFor,
  findPrompt,
  hasPrompt,
  openPrompt,
  underlyingSaveBlocker,
  updateMergeChoice,
  updateMergeMissing,
  upsertDraftOffer,
  type TextPromptStack,
} from './text-prompts';
import { useBeforeUnloadGuard, useTextViewHandoffs } from './text-session';
import { TextEditorStatus } from './TextEditorStatus';
import { TextErrors } from './TextErrors';
import { TextLineGutter } from './TextLineGutter';
import './settings.css';
import './text-view.css';

/** What Import's file meets in the view: nothing unsaved; unsaved text not kept, with its failure; or unsaved text the view asks about. */
type ImportMeets = { kind: 'nothing-unsaved' } | { kind: 'not-kept'; failure: StorageFailure } | { kind: 'asked' };

/**
 * The Text view as a host shows it: *Import…* and *Export…* in the host's header, and below, the text area with
 * Save, shown afresh for each Import over nothing unsaved with the file as its draft, which asks about another
 * view's kept draft as it opens (G19, G20). The host's caret line is for the view as it opens.
 */
export function TextView({ headerControls, headerLabels, sayWhatEnterDoes, caretLine, transferDraft, ...props }: SettingsViewProps) {
  const [imported, setImported] = useState<{ file: ImportedText; count: number }>();
  const [dirty, setDirty] = useState(false);
  const hasUnsaved = useRef((_storedText: string) => false);
  const appliedCaretId = useRef(0);
  const appliedTransferId = useRef(0);
  const meetImport = useRef(async (_file: ImportedText): Promise<ImportMeets> => ({ kind: 'nothing-unsaved' }));
  const take = async (file: ImportedText): Promise<string | null> => {
    const meets = await meetImport.current(file);
    if (meets.kind === 'not-kept') return storageFailureText(meets.failure, `Not imported: Chrome is not keeping your unsaved text, which ${file.fileName} would replace. Save it, then import again.`, `Not imported: URLJumper did not get a reply while keeping your unsaved text, which ${file.fileName} would replace. Save it, then import again.`);
    if (meets.kind === 'nothing-unsaved') {
      if (caretLine !== undefined) appliedCaretId.current = caretLine.id;
      if (transferDraft !== undefined) appliedTransferId.current = transferDraft.id;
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
      <Import header={headerControls} showLabel={headerLabels} onImport={take} onFocusChange={focusChange('import')} />
      <Export header={headerControls} showLabel={headerLabels} hasUnsavedEdits={(text) => hasUnsaved.current(text)} dirty={dirty} onFocusChange={focusChange('export')} />
      <TextEditor
        key={imported?.count ?? 0}
        {...props}
        caretLine={caretLine}
        appliedCaretId={appliedCaretId}
        transferDraft={transferDraft}
        appliedTransferId={appliedTransferId}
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
  imported?: ImportedText;
  appliedCaretId: RefObject<number>;
  appliedTransferId: RefObject<number>;
  meetImport: RefObject<(file: ImportedText) => Promise<ImportMeets>>;
  hasUnsaved: RefObject<(storedText: string) => boolean>;
  onDirtyChange(dirty: boolean): void;
}

function TextEditor({
  sayWhatEnterDoes, caretLine, appliedCaretId, transferDraft, appliedTransferId, warnOnUnload,
  openerTab, imported, meetImport, hasUnsaved, onDirtyChange, guardSwitch, registerExitHooks,
}: TextEditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const base = useRef('');
  const loadedText = useRef<string | null>('');
  const everLoaded = useRef(false);
  const stored = useRef('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const saveEnded = useRef<Promise<void>>(Promise.resolve());
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [focused, setFocused] = useState<Focused>(null);
  const [prompts, setPrompts] = useState<TextPromptStack>(EMPTY_PROMPTS);
  const promptsNow = useRef<TextPromptStack>(EMPTY_PROMPTS);
  const [promptSays, setPromptSays] = useState<string | null>(null);
  const [storedChangedBehind, setStoredChangedBehind] = useState(false);
  const importing = useRef(imported ?? null);
  const [importingName, setImportingName] = useState(imported?.fileName ?? null);
  const mounted = useRef(false);
  const [discardFailure, setDiscardFailure] = useState<StorageFailure | null>(null);
  const [notKept, setNotKept] = useState<StorageFailure | null>(null);
  const notKeptNow = useRef<StorageFailure | null>(null);
  const keeping = useRef<DraftKeeping | null>(null);
  const readStored = useRef(() => {});
  const firstReadRefused = useRef(false);
  const saveRef = useRef<() => Promise<boolean>>(async () => false);
  const canSaveRef = useRef<() => boolean>(() => false);
  const canDiscardRef = useRef<() => boolean>(() => false);

  const updatePrompts = (next: (prev: TextPromptStack) => TextPromptStack): TextPromptStack => {
    const updated = next(promptsNow.current);
    promptsNow.current = updated;
    if (mounted.current) setPrompts(updated);
    return updated;
  };

  const keptDraftNow = (): Draft | null =>
    findPrompt(promptsNow.current, 'draft-offer')?.draft ?? findPrompt(promptsNow.current, 'import-kept')?.draft ?? null;

  const syncStoredBehind = () => {
    if (!mounted.current) return;
    const dirtyNow = isTextDirty(keeping.current, stored.current);
    setStoredChangedBehind(everLoaded.current && dirtyNow && stored.current !== base.current);
  };

  useBeforeUnloadGuard(warnOnUnload === true && notKept !== null);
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
    canDiscard: () => canDiscardRef.current(),
    onSave: () => saveRef.current(),
  });

  useEffect(() => {
    let open = true;
    mounted.current = true;
    const keeper = keepDraft(
      (message) => {
        notKeptNow.current = message;
        if (open) setNotKept(message);
      },
      () => void read(),
      (name) => {
        if (name !== null) ownSessionDraft(name);
        else clearSessionDraft();
      },
    );
    keeping.current = keeper;
    hasUnsaved.current = (storedText: string) => isTextDirty(keeper, storedText);
    meetImport.current = async (file) => {
      await keeper.flush();
      await saveEnded.current;
      const edit = keeper.unsavedEdit(stored.current);
      if (edit === undefined) return { kind: 'nothing-unsaved' };
      if (notKeptNow.current !== null) return { kind: 'not-kept', failure: notKeptNow.current };
      if (open) updatePrompts((stack) => openPrompt(stack, { kind: 'import-own', file, edit }));
      return { kind: 'asked' };
    };
    const landed = (storedText: string, draft: Draft | undefined) => {
      const area = textArea.current;
      if (!open || area === null) return;
      stored.current = storedText;
      if (!everLoaded.current) return firstShown(area, storedText, draft);
      const cleanUpdate = !inFlight.current && storedText !== base.current && area.value === loadedText.current && !keeper.unsaved(storedText);
      if (cleanUpdate) {
        const [start, end] = [area.selectionStart, area.selectionEnd];
        area.value = storedText;
        base.current = storedText;
        loadedText.current = area.value;
        area.setSelectionRange(Math.min(start, area.value.length), Math.min(end, area.value.length));
        ergonomics.clearRevalidate();
        setOutcome(null);
        keeper.settled();
        ergonomics.syncGutter();
        ergonomics.syncCaret();
      }
      if (keptDraftNow() !== null) follow(storedText, draft);
      if (inFlight.current) return;
      ergonomics.syncDirty();
      syncStoredBehind();
      handoffs.switchUnasked();
    };
    let reads = 0;
    const read = async () => {
      const made = ++reads;
      if (!everLoaded.current) await draftRequestsAnswered();
      let items: Record<string, unknown>;
      const seen = keeper.reading();
      try {
        items = await chrome.storage.local.get(['mappings', 'draft']);
      } catch (error) {
        if (open && !everLoaded.current) {
          setOutcome({ kind: 'unread', message: chromeMessage(error) });
          firstReadRefused.current = true;
          handoffs.settleSwitchWithFile(false);
        }
        return;
      }
      const storedText = readMappings(items.mappings);
      if (!inFlight.current) keeper.storedRead(storedText, seen, made === reads);
      if (made === reads) landed(storedText, isDraft(items.draft) ? items.draft : undefined);
    };
    readStored.current = () => void read();
    let written: string | undefined;
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'local') return;
      if ('mappings' in changes) written = readMappings(changes.mappings!.newValue);
      if ('mappings' in changes || ('draft' in changes && (!everLoaded.current || keptDraftNow() !== null))) void read();
      const draft = changes.draft;
      if (draft !== undefined && draft.newValue === undefined && isDraft(draft.oldValue)) keeper.draftRemoved(draft.oldValue, written);
    };
    const leaving = () => void keeper.flush();
    chrome.storage.onChanged.addListener(changed);
    window.addEventListener('pagehide', leaving);
    void read();
    return () => {
      open = false;
      mounted.current = false;
      chrome.storage.onChanged.removeListener(changed);
      window.removeEventListener('pagehide', leaving);
      void keeper.flush();
    };
  }, []);

  const transferDraftRef = useRef(transferDraft);
  transferDraftRef.current = transferDraft;
  const adoptDraft = (area: HTMLTextAreaElement, draft: Draft, restored: boolean) => {
    area.value = draft.text;
    base.current = draft.base;
    loadedText.current = null;
    keeping.current?.holds(draft);
    ergonomics.setImportedFileName(null);
    handoffs.setRestoredDraft(restored);
  };
  const applyRestoredDraft = (area: HTMLTextAreaElement, draft: Draft, focus: boolean) => {
    importing.current = null;
    setImportingName(null);
    adoptDraft(area, draft, true);
    ergonomics.clearRevalidate();
    updatePrompts(() => EMPTY_PROMPTS);
    setOutcome(null);
    ergonomics.clearDiscardFailure();
    ergonomics.syncDirty();
    syncStoredBehind();
    ergonomics.syncGutter();
    if (!handoffs.applyPendingCaret(area)) placeCaret(area, { start: 0, end: 0 }, focus);
    ergonomics.syncCaret();
  };

  const fileWaitsForView = () => importing.current !== null && keptDraftNow() === null && !firstReadRefused.current;

  const handoffs = useTextViewHandoffs({
    saveButton,
    caretLine,
    appliedCaretId,
    transferDraft,
    appliedTransferId,
    guardSwitch,
    registerExitHooks,
    textArea,
    keeping,
    stored,
    base,
    loadedText,
    notKeptNow,
    everLoaded,
    mounted,
    promptsNow,
    updatePrompts,
    hasKeptOffer: () => hasPrompt(promptsNow.current, 'draft-offer') && importing.current === null,
    fileWaitsForView,
    isBusyForTransfer: () => inFlight.current || fileWaitsForView(),
    canSaveNow: () => canSaveRef.current(),
    onSave: () => saveRef.current(),
    onForeignDraft: (draft) => showKept(draft),
    onAdoptTransfer: (draft) => {
      if (keptDraftNow() !== null) withdraw(false);
      if (textArea.current !== null) applyRestoredDraft(textArea.current, draft, true);
    },
    onSyncStoredBehind: syncStoredBehind,
    syncCaret: ergonomics.syncCaret,
    syncGutterScroll: () => ergonomics.syncGutterScroll.current?.(),
  });

  canDiscardRef.current = () =>
    everLoaded.current &&
    !inFlight.current &&
    importing.current === null &&
    activePrompt(promptsNow.current) === null;

  const firstShown = (area: HTMLTextAreaElement, storedText: string, draft: Draft | undefined) => {
    everLoaded.current = true;
    base.current = storedText;
    area.value = storedText;
    loadedText.current = area.value;
    handoffs.capturePendingCaretSource(storedText);
    const latestTransfer = transferDraftRef.current;
    const initialTransfer = latestTransfer !== undefined && latestTransfer.id !== appliedTransferId.current ? latestTransfer : undefined;
    if (initialTransfer !== undefined) appliedTransferId.current = initialTransfer.id;
    if (shouldAutoResumeDraft(draft, storedText, importing.current !== null, initialTransfer?.draft)) {
      applyRestoredDraft(area, draft!, false);
    } else if (draft !== undefined && !documentHolds(storedText, draft.text)) {
      showKept(draft);
    } else {
      if (draft !== undefined) drop(draft);
      else takeImport();
      if (importing.current === null) {
        if (!handoffs.applyPendingCaret(area)) placeCaret(area, { start: 0, end: 0 }, false);
      }
    }
    ergonomics.syncDirty();
    syncStoredBehind();
    ergonomics.syncGutter();
    ergonomics.syncCaret();
    setLoaded(true);
  };

  const active = activePrompt(prompts);
  const keptShown = active?.kind === 'draft-offer' || active?.kind === 'import-kept' ? active.draft : null;
  useLayoutEffect(() => {
    if (keptShown !== null && textArea.current !== null) handoffs.scrollPendingCaret(textArea.current);
  }, [keptShown, caretLine]);

  const showKept = (draft: Draft) => {
    const file = importing.current;
    updatePrompts((stack) =>
      upsertDraftOffer(stack, file === null ? { kind: 'draft-offer', draft } : { kind: 'import-kept', draft, fileName: file.fileName }),
    );
    handoffs.clearSwitchWithFile();
  };

  const drop = (draft: Draft) => {
    void discardDraft(nameOf(draft)).then(() => {
      if (mounted.current && importing.current !== null && keptDraftNow() === null) takeImport();
    });
  };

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
    syncStoredBehind();
    ergonomics.syncGutter();
    if (!handoffs.applyPendingCaret(area)) {
      placeCaret(area, { start: 0, end: 0 }, true);
      ergonomics.syncCaret();
    }
    handoffs.settleSwitchWithFile(true);
    handoffs.drainPendingTransfer();
  };

  const follow = (storedText: string, draft: Draft | undefined) => {
    if (draft !== undefined && !documentHolds(storedText, draft.text)) return showKept(draft);
    withdraw();
    if (draft !== undefined) drop(draft);
    else takeImport();
  };

  const withdraw = (applyCaret = true) => {
    const area = textArea.current;
    const activeEl = document.activeElement;
    const shouldFocus =
      activeEl === null || activeEl === document.body || root.current?.querySelector('.draft-offer')?.contains(activeEl) === true;
    const after = updatePrompts((stack) => closeDraftOffer(stack));
    setDiscardFailure(null);
    if (area !== null && applyCaret && activePrompt(after) === null) {
      if (!handoffs.applyPendingCaret(area, shouldFocus) && shouldFocus) {
        placeCaret(area, { start: 0, end: 0 }, true);
        ergonomics.syncCaret();
      }
    }
  };

  const resume = () => {
    const area = textArea.current;
    const draft = keptDraftNow();
    if (area === null || draft === null) return;
    adoptDraft(area, draft, false);
    ergonomics.syncGutter();
    withdraw();
    ergonomics.syncDirty();
    syncStoredBehind();
    ergonomics.syncCaret();
  };

  const discardInFlight = useRef(false);
  const discardKept = async () => {
    const draft = keptDraftNow();
    if (draft === null || discardInFlight.current) return;
    discardInFlight.current = true;
    setDiscardFailure(null);
    const reply = await discardDraft(nameOf(draft));
    discardInFlight.current = false;
    if (!isNamed(keptDraftNow() ?? undefined, draft)) return;
    if (reply.kind === 'storage-failed') setDiscardFailure(storageFailureOf(reply));
    else withdraw();
  };

  const replaceWithImport = () => {
    const draft = keptDraftNow();
    if (draft === null) return;
    keeping.current?.holds(draft);
    updatePrompts((stack) => closeDraftOffer(stack));
    takeImport(Date.now());
  };

  const keepInsteadOfImport = () => {
    const draft = keptDraftNow();
    importing.current = null;
    setImportingName(null);
    if (draft !== null) {
      updatePrompts((stack) => upsertDraftOffer(stack, { kind: 'draft-offer', draft }));
    }
    handoffs.drainPendingTransfer();
  };

  const replaceOwnWithImport = () => {
    const area = textArea.current;
    const asked = findPrompt(promptsNow.current, 'import-own');
    if (area === null || asked === null) return;
    updatePrompts(() => EMPTY_PROMPTS);
    area.value = asked.file.text;
    base.current = stored.current;
    loadedText.current = null;
    ergonomics.clearRevalidate();
    setOutcome(null);
    ergonomics.clearDiscardFailure();
    keeping.current?.edited(area.value, base.current, stored.current);
    void keeping.current?.flush();
    ergonomics.setImportedFileName(asked.file.fileName);
    handoffs.setRestoredDraft(false);
    ergonomics.syncDirty();
    syncStoredBehind();
    ergonomics.syncGutter();
    placeCaret(area, { start: 0, end: 0 }, true);
    ergonomics.syncCaret();
  };

  const keepOwnInsteadOfImport = () => {
    const after = updatePrompts((stack) => closePrompt(stack, 'import-own'));
    if (activePrompt(after) === null) {
      const area = textArea.current;
      if (area !== null && !handoffs.applyPendingCaret(area)) area.focus();
    }
  };

  const keepText = () => {
    const area = textArea.current;
    if (area !== null) keeping.current?.edited(area.value, base.current, stored.current);
  };

  const save = async (): Promise<boolean> => {
    const area = textArea.current;
    if (
      area === null ||
      !everLoaded.current ||
      inFlight.current ||
      ergonomics.discardInFlight.current ||
      importing.current !== null ||
      activePrompt(promptsNow.current) !== null
    )
      return false;
    ergonomics.clearRevalidate();
    const text = area.value;
    const saveBase = base.current;
    const errors = documentErrors(text);
    inFlight.current = true;
    let ended = () => {};
    saveEnded.current = new Promise((resolve) => (ended = resolve));
    setSaving(true);
    if (errors.length === 0) setOutcome(null);
    ergonomics.clearDiscardFailure();
    await keeping.current?.flush();
    if (errors.length > 0) {
      inFlight.current = false;
      if (mounted.current) {
        setSaving(false);
        loadedText.current = null;
        ergonomics.syncGutter();
        setOutcome({ kind: 'errors', errors });
        syncStoredBehind();
      }
      readStored.current();
      ended();
      handoffs.drainPendingTransfer();
      return false;
    }
    const reply = await send({ kind: 'replace', text, base: saveBase });
    inFlight.current = false;
    if (!mounted.current) {
      ended();
      return reply.kind === 'applied';
    }
    setSaving(false);
    loadedText.current = reply.kind === 'applied' ? text : null;
    if (reply.kind !== 'applied') ergonomics.syncGutter();
    if (reply.kind === 'applied') {
      base.current = text;
      stored.current = text;
      keeping.current?.settled();
      ergonomics.setImportedFileName(null);
      handoffs.setRestoredDraft(false);
      setOutcome({ kind: 'saved' });
      ergonomics.syncDirty();
      syncStoredBehind();
      ergonomics.syncGutter();
      handoffs.switchUnasked();
    } else if (reply.kind === 'invalid') {
      setOutcome({ kind: 'errors', errors: documentErrors(text) });
    } else if (reply.kind === 'changed') {
      stored.current = reply.document;
      setOutcome({ kind: 'changed' });
      updatePrompts((stack) => openPrompt(stack, createMergePrompt(mergeTexts(saveBase, text, reply.document), reply.document)));
      syncStoredBehind();
    } else {
      setOutcome({ kind: 'failed', ...storageFailureOf(reply) });
    }
    readStored.current();
    ended();
    handoffs.drainPendingTransfer();
    return reply.kind === 'applied';
  };
  saveRef.current = save;

  const bringIn = (merged: string) => {
    const area = textArea.current;
    const merge = findPrompt(promptsNow.current, 'merge');
    if (area === null || merge === null) return;
    ergonomics.clearRevalidate();
    area.value = merged;
    base.current = merge.stored;
    const after = updatePrompts((stack) => closePrompt(stack, 'merge'));
    setOutcome({ kind: 'merged' });
    ergonomics.clearDiscardFailure();
    keepText();
    ergonomics.syncDirty();
    syncStoredBehind();
    ergonomics.syncGutter();
    if (activePrompt(after) === null && !handoffs.applyPendingCaret(area)) {
      placeCaret(area, { start: 0, end: 0 }, true);
      ergonomics.syncCaret();
    }
  };

  const cancelMerge = () => {
    const after = updatePrompts((stack) => closePrompt(stack, 'merge'));
    setOutcome((shown) => (shown?.kind === 'changed' ? null : shown));
    syncStoredBehind();
    const area = textArea.current;
    if (activePrompt(after) === null && area !== null && !handoffs.applyPendingCaret(area)) {
      area.focus();
    }
  };

  const blocker = underlyingSaveBlocker(prompts);
  const waiting: 'offer' | 'question' | 'import' | null =
    blocker.waiting ?? (importingName === null ? null : 'import');
  const promptOpen = active !== null;
  const saveWaits = !loaded || saving || blocker.hasMerge || waiting !== null;
  canSaveRef.current = () => !saveWaits;

  useEscape(() => {
    if (
      inFlight.current ||
      handoffs.keepingToSwitch.current ||
      handoffs.transferRecheckInFlight.current ||
      discardInFlight.current ||
      ergonomics.discardInFlight.current ||
      handoffs.exiting.current
    )
      return true;
    const action = escapeActionFor(activePrompt(promptsNow.current));
    if (action === null) return false;
    switch (action) {
      case 'unkept-exit':
        handoffs.stayFromUnkeptExit();
        return true;
      case 'transfer-conflict':
        handoffs.keepTabText();
        return true;
      case 'switch':
        handoffs.stay();
        return true;
      case 'import-own':
        keepOwnInsteadOfImport();
        return true;
      case 'import-kept':
        keepInsteadOfImport();
        return true;
      case 'merge':
        cancelMerge();
        return true;
    }
  });

  const enter =
    promptSays ??
    whatEnterDoes(focused, {
      loaded,
      saving,
      discarding: ergonomics.discarding,
      offered: blocker.hasMerge,
      waiting,
      asking: promptOpen,
    });
  useEffect(() => sayWhatEnterDoes?.(enter), [enter, sayWhatEnterDoes]);

  return (
    <div className="text-view" ref={root}>
      <TextCallout
        active={active}
        saveWaits={saveWaits ? whatEnterDoes('save', { loaded, saving, offered: blocker.hasMerge, waiting, asking: false }) : null}
        storedText={stored.current}
        discardFailure={discardFailure}
        onSaveAndSwitch={() => void handoffs.saveAndSwitch()}
        onKeepAndSwitch={() => void handoffs.keepAndSwitch()}
        onStay={handoffs.stay}
        onStayFromUnkeptExit={handoffs.stayFromUnkeptExit}
        onLeaveUnkeptExit={handoffs.leaveUnkeptExit}
        onKeepTabText={handoffs.keepTabText}
        onReplaceWithTransfer={handoffs.replaceWithTransfer}
        onResume={resume}
        onDiscardKept={() => void discardKept()}
        onReplaceOwnWithImport={replaceOwnWithImport}
        onKeepOwnInsteadOfImport={keepOwnInsteadOfImport}
        onReplaceWithImport={replaceWithImport}
        onKeepInsteadOfImport={keepInsteadOfImport}
        onChooseMerge={(conflict, side) => updatePrompts((stack) => updateMergeChoice(stack, conflict, side))}
        onMergeMissing={() => updatePrompts((stack) => updateMergeMissing(stack, true))}
        onBringIn={bringIn}
        onCancelMerge={cancelMerge}
        onSayEnter={setPromptSays}
      />
      <p className="settings-text" id="text-view-hint">
        {openerTab
          ? 'One per line: name  https://url  \\ note · %s takes typed text.'
          : 'One mapping per line: a name, spaces, and a URL that starts with a scheme, as https: does. A backslash (\\) starts a comment, and a line of only a comment is a section heading. %s in a URL takes the text typed after the name.'}
      </p>
      <TextLineGutter
        textArea={textArea}
        gutterText={ergonomics.gutterText}
        invalid={outcome?.kind === 'errors'}
        readOnly={saveWaits || promptOpen}
        describedBy="text-view-hint"
        syncScrollRef={ergonomics.syncGutterScroll}
        onInput={() => {
          handoffs.setRestoredDraft(false);
          keepText();
          ergonomics.syncDirty();
          syncStoredBehind();
          ergonomics.syncGutter();
          ergonomics.syncCaret();
          ergonomics.clearDiscardFailure();
          setOutcome((shown) => (shown?.kind === 'saved' ? null : shown));
          ergonomics.scheduleRevalidate();
        }}
        onCaretChange={ergonomics.syncCaret}
        onFocus={() => setFocused('text')}
        onBlur={() => setFocused(null)}
      />
      <TextEditorStatus
        saveButton={saveButton}
        saveDisabled={saveWaits || promptOpen || ergonomics.discarding}
        onSave={() => void save()}
        openerTab={openerTab}
        caret={ergonomics.caret}
        showDirty={ergonomics.dirty && !saving && !blocker.hasMerge && waiting === null && !promptOpen}
        showStoredChanged={storedChangedBehind && !saving && !blocker.hasMerge}
        restoredDraft={handoffs.restoredDraft}
        importedFileName={ergonomics.importedFileName}
        discarding={ergonomics.discarding}
        onDiscard={() =>
          void ergonomics.discardOwnChanges().then(() => {
            if (mounted.current) {
              if (!isTextDirty(keeping.current, stored.current)) handoffs.setRestoredDraft(false);
              syncStoredBehind();
            }
          })
        }
        discardFailure={ergonomics.discardFailure}
        saving={saving}
        outcome={outcome}
        notKept={notKept}
        onFocus={setFocused}
      />
      {outcome?.kind === 'errors' && <TextErrors errors={outcome.errors} onShow={ergonomics.showErrorLine} onFocusLine={(line) => setFocused(line === null ? null : { line })} />}
    </div>
  );
}
