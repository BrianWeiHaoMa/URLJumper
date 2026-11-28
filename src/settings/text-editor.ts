// Shared helpers for the Text view editor (G16, G17, G19, G20, G32, L2): status wording, Enter-key footer
// descriptions, Ctrl/Cmd+S shortcut matching, whole-line selection and caret-position tracking, live error
// jump resolution, and the single dirty-state check shared by TextView and Export.
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { documentErrors, type DocumentError } from '../document/grammar';
import { storedLineAtTextAreaOffset, textAreaCaretPosition, textAreaLineRange } from '../document/lines';
import { documentHolds, isDraft, type Draft } from '../draft';
import { readMappings } from '../stored-document';
import { COPY_TAB_URL_SAYS } from './copy-tab-url';
import type { DraftKeeping } from './draft-keeping';
import type { CaretLineRequest, SettingsExitHooks } from './settings-view';

/** Debounce interval before live error revalidation runs while validation errors are shown. */
export const LIVE_REVALIDATE_MS = 150;

/** What the last Save came to, or why the document could not be read; shown until the next Save or live fix. */
export type Outcome =
  | { kind: 'saved' }
  | { kind: 'errors'; errors: DocumentError[] }
  | { kind: 'changed' }
  | { kind: 'merged' }
  | { kind: 'failed'; message: string }
  | { kind: 'unread'; message: string };

/** Where the focus is among the view's controls, which says what Enter does: an error by its line. */
export type Focused = 'text' | 'save' | 'copy' | 'discard' | { line: number } | null;

/** 1-based line and column of the caret inside the textarea. */
export interface CaretPosition {
  line: number;
  column: number;
}

/** Whether a keyboard event is a plain, non-composing Ctrl+S or Cmd+S save shortcut. */
export function isSaveShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>): boolean {
  if (event.isComposing || event.altKey || event.shiftKey || event.key === 'Process') return false;
  if (!event.ctrlKey && !event.metaKey) return false;
  return event.key.toLowerCase() === 's';
}

/** Tooltip text naming the platform's Save shortcut. */
export function saveShortcutTitle(): string {
  const mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);
  return mac ? 'Save (⌘S)' : 'Save (Ctrl+S)';
}

/** Single dirty-state check shared by TextView, Export, and session-resume flows. */
export function isTextDirty(keeper: DraftKeeping | null, storedText: string): boolean {
  return keeper?.unsaved(storedText) === true;
}

/** Label describing unsaved edits or an unsaved imported file. */
export function dirtyLabel(importedFileName: string | null): string {
  return importedFileName !== null ? `Imported ${importedFileName} — not saved` : 'Unsaved changes';
}

/**
 * Revalidates `text` synchronously when an error button is activated (even inside the live-revalidation
 * debounce window) so the jump lands on the error's current line rather than a stale number.
 */
export function resolveErrorJump(
  text: string,
  index: number,
  fallbackLine: number,
): { errors: DocumentError[]; targetLine: number | null } {
  const errors = documentErrors(text);
  if (errors.length === 0) return { errors, targetLine: null };
  return { errors, targetLine: errors.find((error) => error.line === fallbackLine)?.line ?? errors[index]?.line ?? errors[0]?.line ?? fallbackLine };
}

/** Current 1-based line and column of the textarea's caret. */
export function currentCaretPosition(area: HTMLTextAreaElement): CaretPosition {
  return textAreaCaretPosition(area.value, area.selectionStart);
}

/** Current 1-based line of the textarea's caret, reused by handoffs such as *Open in tab*. */
export function currentTextAreaLine(area: HTMLTextAreaElement): number {
  return currentCaretPosition(area).line;
}

/** Single home for whether `area` still holds the clean stored document (matching stored-line coordinates). */
export function isCleanEditorText(
  area: Pick<HTMLTextAreaElement, 'value'>,
  loadedText: string | null,
  keeper: DraftKeeping | null,
  storedText: string,
): boolean {
  return area.value === loadedText && !isTextDirty(keeper, storedText);
}

/** Active 1-based line in stored-document coordinates when clean (S14), else in textarea coordinates. */
export function activeEditorLine(
  area: Pick<HTMLTextAreaElement, 'value' | 'selectionStart'>,
  loadedText: string | null,
  keeper: DraftKeeping | null,
  storedText: string,
): number {
  return isCleanEditorText(area, loadedText, keeper, storedText)
    ? storedLineAtTextAreaOffset(storedText, area.selectionStart)
    : textAreaCaretPosition(area.value, area.selectionStart).line;
}

/** Selects 1-based `line` using stored-document coordinates when clean (S14), else textarea coordinates. */
export function selectEditorLine(
  area: HTMLTextAreaElement,
  line: number,
  loadedText: string | null,
  keeper: DraftKeeping | null,
  storedText: string,
) {
  selectTextAreaLine(area, line, true, isCleanEditorText(area, loadedText, keeper, storedText) ? storedText : area.value);
}

/**
 * What Enter does where the focus is (L2), given whether the document is read, a Save is under way, a change is
 * offered, what the view waits for: a kept draft offered, asked about for Import, or Import's file going in, and
 * whether a switch to the List view is asked about.
 */
export function whatEnterDoes(
  focused: Focused,
  {
    loaded,
    saving,
    discarding = false,
    offered,
    waiting,
    asking,
  }: { loaded: boolean; saving: boolean; discarding?: boolean; offered: boolean; waiting: 'offer' | 'question' | 'import' | null; asking: boolean },
): string {
  if (focused === null) return 'Enter does nothing';
  if (focused === 'copy') return COPY_TAB_URL_SAYS;
  if (discarding && (focused === 'discard' || focused === 'save')) return 'Discarding · Enter does nothing until it finishes';
  if (focused === 'discard') return 'Enter discards unsaved changes';
  if (typeof focused === 'object') return `Enter moves the caret to line ${focused.line}`;
  if (!loaded) return 'Enter does nothing until the document is read';
  if (saving) return 'Saving · Enter does nothing until it is stored';
  if (offered) return 'Enter does nothing until the change is brought in';
  if (waiting === 'offer') return 'Enter does nothing until the unsaved text is resumed or discarded';
  if (waiting === 'question') return 'Enter does nothing until the unsaved text is kept or replaced';
  if (waiting === 'import') return 'Enter does nothing until the file is in';
  if (asking) return 'Enter does nothing until the switch to List is answered';
  return focused === 'text' ? 'Enter starts a new line' : 'Enter saves the text';
}

export function outcomeText(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'saved':
      return 'Saved';
    case 'errors':
      return `Not saved: ${outcome.errors.length === 1 ? '1 error' : `${outcome.errors.length} errors`}`;
    case 'changed':
      return 'Not saved: the stored document changed after this text was loaded, in another view or window. Your text is kept as you typed it.';
    case 'merged':
      return "The stored document's change is in your text. It is not stored until you save.";
    case 'failed':
      return `Not saved: your text is kept as you typed it. Chrome said: ${outcome.message}`;
    case 'unread':
      return `The document could not be read. Chrome said: ${outcome.message}`;
  }
}

/**
 * Sets the textarea selection to `[range.start, range.end]` and scrolls that line into view; with `focus`, the
 * textarea takes focus first and is scrolled whole into view. Its lines do not wrap, so the line's top is its
 * row times the line height.
 */
export function placeCaret(area: HTMLTextAreaElement, range: { start: number; end: number }, focus: boolean) {
  if (focus) {
    area.focus();
    area.scrollIntoView({ block: 'nearest' });
  }
  area.setSelectionRange(range.start, range.end);
  const style = getComputedStyle(area);
  const lineHeight = parseFloat(style.lineHeight);
  const row = textAreaCaretPosition(area.value, range.start).line - 1;
  const top = parseFloat(style.paddingTop) + row * lineHeight;
  if (top < area.scrollTop || top + lineHeight > area.scrollTop + area.clientHeight) area.scrollTop = Math.max(0, top - (area.clientHeight - lineHeight) / 2);
  area.scrollLeft = 0;
}

/** Selects the whole target line (without its line break) and scrolls it into view. */
export function selectTextAreaLine(area: HTMLTextAreaElement, line: number, focus: boolean, document = area.value) {
  placeCaret(area, textAreaLineRange(document, line), focus);
}

interface TextEditorErgonomicsOptions {
  textArea: RefObject<HTMLTextAreaElement | null>;
  keeping: RefObject<DraftKeeping | null>;
  stored: RefObject<string>;
  base: RefObject<string>;
  loadedText: RefObject<string | null>;
  mounted: RefObject<boolean>;
  outcome: Outcome | null;
  setOutcome: Dispatch<SetStateAction<Outcome | null>>;
  onDirtyChange(dirty: boolean): void;
  canDiscard(): boolean;
  onSave(): Promise<boolean>;
}

/**
 * Owns TextView's ergonomics state and handlers: Ctrl/Cmd+S saving, live debounced error revalidation and
 * synchronous error-jump resolution, 1-based caret tracking, dirty/imported state, and observable conditional
 * `Discard changes`.
 */
export function useTextEditorErgonomics({
  textArea,
  keeping,
  stored,
  base,
  loadedText,
  mounted,
  outcome,
  setOutcome,
  onDirtyChange,
  canDiscard,
  onSave,
}: TextEditorErgonomicsOptions) {
  const [dirty, setDirty] = useState(false);
  const [importedFileName, setImportedFileName] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const discardInFlight = useRef(false);
  const [discardFailure, setDiscardFailure] = useState<string | null>(null);
  const [caret, setCaret] = useState<CaretPosition>({ line: 1, column: 1 });
  const revalidateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showingErrors = useRef(false);
  showingErrors.current = outcome?.kind === 'errors';
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  const clearRevalidate = () => {
    clearTimeout(revalidateTimer.current);
    revalidateTimer.current = undefined;
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      event.preventDefault();
      void saveRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearRevalidate();
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const syncDirty = () => {
    const next = isTextDirty(keeping.current, stored.current);
    if (!next && document.activeElement?.closest('.text-view-dirty') !== null) textArea.current?.focus();
    setDirty(next);
    onDirtyChange(next);
    if (!next) setImportedFileName(null);
  };
  const syncCaret = () => {
    const area = textArea.current;
    if (area === null) return;
    const pos = currentCaretPosition(area);
    setCaret((prev) => (prev.line === pos.line && prev.column === pos.column ? prev : pos));
  };
  const scheduleRevalidate = () => {
    if (!showingErrors.current) return;
    clearRevalidate();
    revalidateTimer.current = setTimeout(() => {
      revalidateTimer.current = undefined;
      const area = textArea.current;
      if (!mounted.current || area === null || !showingErrors.current) return;
      const next = documentErrors(area.value);
      if (next.length === 0 && document.activeElement?.closest('.text-errors') !== null) area.focus();
      setOutcome(next.length === 0 ? null : { kind: 'errors', errors: next });
    }, LIVE_REVALIDATE_MS);
  };
  const showErrorLine = (line: number, index: number) => {
    const area = textArea.current;
    if (area === null) return;
    clearRevalidate();
    const { errors, targetLine } = resolveErrorJump(area.value, index, line);
    if (targetLine === null) {
      setOutcome(null);
      area.focus();
      return;
    }
    setOutcome({ kind: 'errors', errors });
    selectTextAreaLine(area, targetLine, true);
    syncCaret();
  };
  const discardOwnChanges = async () => {
    const area = textArea.current;
    if (area === null || discardInFlight.current || !canDiscard()) return;
    clearRevalidate();
    discardInFlight.current = true;
    setDiscarding(true);
    setDiscardFailure(null);
    const result = await keeping.current?.discardOwnDraft();
    discardInFlight.current = false;
    if (!mounted.current) return;
    setDiscarding(false);
    if (result?.kind === 'storage-failed') {
      if (showingErrors.current) {
        const next = documentErrors(area.value);
        setOutcome(next.length === 0 ? null : { kind: 'errors', errors: next });
      }
      return setDiscardFailure(result.message);
    }
    if (result?.kind === 'stale') return syncDirty();
    const storedText = stored.current;
    area.value = storedText;
    base.current = storedText;
    loadedText.current = area.value;
    setImportedFileName(null);
    setOutcome(null);
    syncDirty();
    placeCaret(area, { start: 0, end: 0 }, true);
    syncCaret();
  };

  return {
    dirty,
    importedFileName,
    setImportedFileName,
    discarding,
    discardInFlight,
    discardFailure,
    clearDiscardFailure: () => setDiscardFailure(null),
    caret,
    syncDirty,
    syncCaret,
    clearRevalidate,
    scheduleRevalidate,
    showErrorLine,
    discardOwnChanges,
  };
}

interface TextViewHandoffsOptions {
  caretLine: CaretLineRequest | undefined;
  appliedCaretId: RefObject<number>;
  registerExitHooks?: (hooks: SettingsExitHooks | null) => void;
  textArea: RefObject<HTMLTextAreaElement | null>;
  keeping: RefObject<DraftKeeping | null>;
  stored: RefObject<string>;
  loadedText: RefObject<string | null>;
  everLoaded: RefObject<boolean>;
  mounted: RefObject<boolean>;
  hasKeptOffer(): boolean;
  hasBlockingQuestion(): boolean;
  onForeignDraft(draft: Draft): void;
  syncCaret(): void;
}

/**
 * Owns TextView's popup exit hooks (`beforeOpenInTab`, `beforeClose`) and live `caretLine` request
 * application, including checking for a foreign kept draft when a clean mounted TextView receives a
 * navigation request.
 */
export function useTextViewHandoffs({
  caretLine,
  appliedCaretId,
  registerExitHooks,
  textArea,
  keeping,
  stored,
  loadedText,
  everLoaded,
  mounted,
  hasKeptOffer,
  hasBlockingQuestion,
  onForeignDraft,
  syncCaret,
}: TextViewHandoffsOptions) {
  const pendingCaret = useRef<CaretLineRequest | null>(caretLine !== undefined && caretLine.id !== appliedCaretId.current ? caretLine : null);

  const applyPendingCaret = (area: HTMLTextAreaElement): boolean => {
    const req = pendingCaret.current;
    if (req === null) return false;
    appliedCaretId.current = req.id;
    pendingCaret.current = null;
    selectEditorLine(area, req.line, loadedText.current, keeping.current, stored.current);
    syncCaret();
    return true;
  };

  useEffect(() => {
    if (caretLine === undefined || caretLine.id === appliedCaretId.current) return;
    pendingCaret.current = caretLine;
    const area = textArea.current;
    if (area === null || !everLoaded.current || hasBlockingQuestion()) return;
    if (!isCleanEditorText(area, loadedText.current, keeping.current, stored.current)) {
      applyPendingCaret(area);
      return;
    }
    let cancelled = false;
    void chrome.storage.local.get(['mappings', 'draft']).then(
      (items) => {
        if (cancelled || !mounted.current || pendingCaret.current?.id !== caretLine.id) return;
        const currentArea = textArea.current;
        if (currentArea === null || hasBlockingQuestion()) return;
        const storedText = readMappings(items.mappings);
        const draft = isDraft(items.draft) ? items.draft : undefined;
        if (draft !== undefined && !documentHolds(storedText, draft.text) && isCleanEditorText(currentArea, loadedText.current, keeping.current, storedText)) {
          stored.current = storedText;
          onForeignDraft(draft);
          return;
        }
        applyPendingCaret(currentArea);
      },
      () => {
        if (!cancelled && mounted.current && pendingCaret.current?.id === caretLine.id && textArea.current !== null && !hasBlockingQuestion()) {
          applyPendingCaret(textArea.current);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [caretLine]);

  useEffect(() => {
    registerExitHooks?.({
      beforeOpenInTab: async () => {
        await keeping.current?.flush();
        const area = textArea.current;
        if (area === null || !everLoaded.current || hasKeptOffer()) return {};
        return { line: activeEditorLine(area, loadedText.current, keeping.current, stored.current) };
      },
      beforeClose: async () => {
        await keeping.current?.flush();
        return true;
      },
    });
    return () => registerExitHooks?.(null);
  }, [registerExitHooks]);

  return { applyPendingCaret };
}
