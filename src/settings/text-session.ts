// TextView session handoffs, cross-surface draft transfers, post-flush exit guards, and OptionsPage
// `beforeunload` warning for known unkept edits (G18, G19, G31, E4).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { lineTextAt } from '../document/lines';
import { documentHolds, isDraft, isNamed, type Draft } from '../draft';
import type { StorageFailure } from '../error-messages';
import { chromeMessage } from '../requests';
import { readMappings } from '../stored-document';
import { draftRequestsAnswered, type DraftKeeping } from './draft-keeping';
import type { UnkeptExitReason } from './ExitQuestion';
import type { DraftTransferRequest } from './session-draft';
import type { CaretLineRequest, SettingsExitHooks, SettingsView, SwitchGuard } from './settings-view';
import { activeEditorLine, isCleanEditorText, scrollEditorToLine, selectEditorLine } from './text-editor';
import {
  activePrompt,
  closePrompt,
  EMPTY_PROMPTS,
  findPrompt,
  hasPrompt,
  openPrompt,
  updateTransferConflict,
  type PendingSwitch,
  type TextPromptStack,
} from './text-prompts';

/** Registers a native `beforeunload` warning on `OptionsPage` only while Chrome failed to keep an edit (E4, G19). */
export function useBeforeUnloadGuard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [enabled]);
}

interface TextViewHandoffsOptions {
  saveButton: RefObject<HTMLButtonElement | null>;
  caretLine: CaretLineRequest | undefined;
  appliedCaretId: RefObject<number>;
  transferDraft: DraftTransferRequest | undefined;
  appliedTransferId: RefObject<number>;
  guardSwitch?: (guard: SwitchGuard | null) => void;
  registerExitHooks?: (hooks: SettingsExitHooks | null) => void;
  textArea: RefObject<HTMLTextAreaElement | null>;
  keeping: RefObject<DraftKeeping | null>;
  stored: RefObject<string>;
  base: RefObject<string>;
  loadedText: RefObject<string | null>;
  notKeptNow: RefObject<StorageFailure | null>;
  everLoaded: RefObject<boolean>;
  mounted: RefObject<boolean>;
  promptsNow: RefObject<TextPromptStack>;
  updatePrompts(next: (prev: TextPromptStack) => TextPromptStack): TextPromptStack;
  hasKeptOffer(): boolean;
  fileWaitsForView(): boolean;
  isBusyForTransfer(): boolean;
  canSaveNow(): boolean;
  onSave(): Promise<boolean>;
  onForeignDraft(draft: Draft): void;
  onAdoptTransfer(draft: Draft): void;
  onSyncStoredBehind(): void;
  syncCaret(): void;
  syncGutterScroll(): void;
}

/**
 * Coordinates popup exit hooks (`beforeOpenInTab`, `beforeBack`, `beforeClose`), view-switch guards
 * (`SwitchQuestion` and `UnkeptExitQuestion`), live `caretLine` requests, and incoming *Open in tab*
 * `transferDraft` handoffs on a mounted `TextView`, storing all prompt states in the shared prompt stack.
 */
export function useTextViewHandoffs({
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
  hasKeptOffer,
  fileWaitsForView,
  isBusyForTransfer,
  canSaveNow,
  onSave,
  onForeignDraft,
  onAdoptTransfer,
  onSyncStoredBehind,
  syncCaret,
  syncGutterScroll,
}: TextViewHandoffsOptions) {
  const pendingCaret = useRef<CaretLineRequest | null>(caretLine !== undefined && caretLine.id !== appliedCaretId.current ? caretLine : null);
  const pendingTransfer = useRef<DraftTransferRequest | null>(null);
  const transferSeq = useRef(0);
  const transferRecheckInFlight = useRef(false);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const keepingToSwitch = useRef(false);
  const switchWithFile = useRef<PendingSwitch | null>(null);
  const exiting = useRef(false);

  const hasBlockingQuestion = () => isBusyForTransfer() || activePrompt(promptsNow.current) !== null;

  const clearSwitchWithFile = () => {
    const waitingSwitch = switchWithFile.current;
    switchWithFile.current = null;
    waitingSwitch?.decline?.();
  };

  const settleSwitchWithFile = (asks: boolean) => {
    const pending = switchWithFile.current;
    if (pending === null) return;
    switchWithFile.current = null;
    if (!asks || keeping.current?.unsaved(stored.current) !== true) return pending.proceed();
    updatePrompts((stack) => openPrompt(stack, { kind: 'switch', pending }));
  };

  const saveAndSwitch = async () => {
    const pending = findPrompt(promptsNow.current, 'switch')?.pending ?? null;
    if (pending === null || !canSaveNow()) return;
    updatePrompts((stack) => closePrompt(stack, 'switch'));
    saveButton.current?.focus();
    if ((await onSave()) && mounted.current) pending.proceed();
    else pending.decline?.();
  };

  const keepAndSwitch = async () => {
    const pending = findPrompt(promptsNow.current, 'switch')?.pending ?? null;
    if (pending === null || keepingToSwitch.current) return;
    keepingToSwitch.current = true;
    const kept = (await keeping.current?.keepNow()) ?? true;
    keepingToSwitch.current = false;
    if (!mounted.current || findPrompt(promptsNow.current, 'switch')?.pending !== pending) return;
    const after = updatePrompts((stack) => closePrompt(stack, 'switch'));
    if (kept) return pending.proceed();
    pending.decline?.();
    if (activePrompt(after) === null) textArea.current?.focus();
  };

  const stay = () => {
    const pending = findPrompt(promptsNow.current, 'switch')?.pending ?? null;
    const after = updatePrompts((stack) => closePrompt(stack, 'switch'));
    pending?.decline?.();
    if (activePrompt(after) === null && textArea.current !== null && !applyPendingCaret(textArea.current)) {
      textArea.current.focus();
    }
  };

  const switchUnasked = () => {
    if (!mounted.current) return;
    const pending = findPrompt(promptsNow.current, 'switch')?.pending ?? null;
    if (pending === null || keeping.current?.unsaved(stored.current) === true) return;
    updatePrompts((stack) => closePrompt(stack, 'switch'));
    pending.proceed();
  };

  const openUnkeptExit = (reason: UnkeptExitReason, proceed: () => void, decline?: () => void) => {
    const existingSwitch = findPrompt(promptsNow.current, 'switch')?.pending;
    if (existingSwitch !== undefined) existingSwitch.decline?.();
    const existingUnkept = findPrompt(promptsNow.current, 'unkept-exit')?.pending;
    if (existingUnkept !== undefined) existingUnkept.decline?.();
    updatePrompts((stack) => openPrompt(closePrompt(stack, 'switch'), { kind: 'unkept-exit', pending: { reason, proceed, decline } }));
  };

  const capturePendingCaretSource = (storedText: string) => {
    const req = pendingCaret.current;
    if (req === null || req.text !== undefined || req.direct === true) return;
    const text = lineTextAt(storedText, req.line);
    if (text !== undefined) pendingCaret.current = { ...req, text };
  };

  const scrollPendingCaret = (area: HTMLTextAreaElement): boolean => {
    const req = pendingCaret.current;
    if (req === null) return false;
    capturePendingCaretSource(stored.current);
    scrollEditorToLine(area, pendingCaret.current!, loadedText.current, keeping.current, stored.current);
    syncGutterScroll();
    return true;
  };

  const applyPendingCaret = (area: HTMLTextAreaElement, focus = true): boolean => {
    const req = pendingCaret.current;
    if (req === null) return false;
    capturePendingCaretSource(stored.current);
    const resolved = pendingCaret.current!;
    appliedCaretId.current = resolved.id;
    pendingCaret.current = null;
    selectEditorLine(area, resolved, loadedText.current, keeping.current, stored.current, focus);
    syncCaret();
    return true;
  };

  const clearPendingCaret = () => {
    const req = pendingCaret.current;
    if (req !== null) {
      appliedCaretId.current = req.id;
      pendingCaret.current = null;
    }
  };

  const stayFromUnkeptExit = () => {
    const pending = findPrompt(promptsNow.current, 'unkept-exit')?.pending ?? null;
    const after = updatePrompts((stack) => closePrompt(stack, 'unkept-exit'));
    pending?.decline?.();
    if (activePrompt(after) === null) textArea.current?.focus();
  };

  const leaveUnkeptExit = () => {
    const pending = findPrompt(promptsNow.current, 'unkept-exit')?.pending ?? null;
    updatePrompts((stack) => closePrompt(stack, 'unkept-exit'));
    pending?.proceed();
  };

  const keepTabText = () => {
    if (transferRecheckInFlight.current) return;
    const after = updatePrompts((stack) => closePrompt(stack, 'transfer-conflict'));
    clearPendingCaret();
    if (activePrompt(after) === null) textArea.current?.focus();
  };

  const replaceWithTransfer = () => {
    const conflict = findPrompt(promptsNow.current, 'transfer-conflict');
    if (conflict === null || transferRecheckInFlight.current) return;
    const draft = conflict.draft;
    transferRecheckInFlight.current = true;
    updatePrompts((stack) => updateTransferConflict(stack, { replacing: true, failure: null }));
    void chrome.storage.local.get(['mappings', 'draft']).then(
      (items) => {
        transferRecheckInFlight.current = false;
        if (!mounted.current) return;
        const storedText = readMappings(items.mappings);
        const current = isDraft(items.draft) ? items.draft : undefined;
        stored.current = storedText;
        onSyncStoredBehind();
        if (current !== undefined && !documentHolds(storedText, current.text) && isNamed(current, draft)) {
          updatePrompts(() => EMPTY_PROMPTS);
          onAdoptTransfer(current);
          return;
        }
        if (current !== undefined && !documentHolds(storedText, current.text)) {
          updatePrompts(() => EMPTY_PROMPTS);
          onForeignDraft(current);
          return;
        }
        const after = updatePrompts((stack) => closePrompt(stack, 'transfer-conflict'));
        clearPendingCaret();
        if (activePrompt(after) === null) textArea.current?.focus();
      },
      (error) => {
        transferRecheckInFlight.current = false;
        if (!mounted.current) return;
        updatePrompts((stack) =>
          updateTransferConflict(stack, {
            replacing: false,
            failure: { message: chromeMessage(error) },
          }),
        );
      },
    );
  };

  const evaluatePendingTransfer = () => {
    const request = pendingTransfer.current;
    const area = textArea.current;
    if (request === null || area === null || !everLoaded.current || isBusyForTransfer() || transferRecheckInFlight.current) {
      return;
    }
    const seq = ++transferSeq.current;
    void draftRequestsAnswered()
      .then(() => chrome.storage.local.get(['mappings', 'draft']))
      .then(
        (items) => {
          if (!mounted.current || seq !== transferSeq.current) return;
          if (isBusyForTransfer() || transferRecheckInFlight.current) return;
          pendingTransfer.current = null;
          const currentArea = textArea.current;
          if (currentArea === null) return;
          const storedText = readMappings(items.mappings);
          const draft = isDraft(items.draft) ? items.draft : undefined;
          stored.current = storedText;
          onSyncStoredBehind();
          if (draft !== undefined && !documentHolds(storedText, draft.text) && isNamed(draft, request.draft)) {
            const stack = promptsNow.current;
            const hasBlockingOwnPrompt =
              hasPrompt(stack, 'merge') ||
              hasPrompt(stack, 'import-own') ||
              hasPrompt(stack, 'import-kept') ||
              hasPrompt(stack, 'switch') ||
              hasPrompt(stack, 'unkept-exit');
            if (!hasBlockingOwnPrompt && (hasKeptOffer() || isCleanEditorText(currentArea, loadedText.current, keeping.current, storedText))) {
              updatePrompts(() => EMPTY_PROMPTS);
              onAdoptTransfer(draft);
              return;
            }
            if (currentArea.value === draft.text && base.current === draft.base) {
              keeping.current?.holds(draft);
              if (activePrompt(promptsNow.current) === null) applyPendingCaret(currentArea);
              return;
            }
            updatePrompts((prev) => openPrompt(prev, { kind: 'transfer-conflict', draft, replacing: false, failure: null }));
            return;
          }
          if (
            draft !== undefined &&
            !documentHolds(storedText, draft.text) &&
            !hasBlockingQuestion() &&
            isCleanEditorText(currentArea, loadedText.current, keeping.current, storedText)
          ) {
            onForeignDraft(draft);
            return;
          }
          if (!hasBlockingQuestion()) applyPendingCaret(currentArea);
        },
        () => {
          if (!mounted.current || seq !== transferSeq.current) return;
          pendingTransfer.current = null;
          if (textArea.current !== null && !hasBlockingQuestion()) applyPendingCaret(textArea.current);
        },
      );
  };

  useEffect(() => {
    const hasNewCaret = caretLine !== undefined && caretLine.id !== appliedCaretId.current;
    const hasNewTransfer = transferDraft !== undefined && transferDraft.id !== appliedTransferId.current;
    if (hasNewCaret) pendingCaret.current = caretLine;
    if (!hasNewCaret && !hasNewTransfer) return;

    const area = textArea.current;
    if (area === null || !everLoaded.current) return;

    if (hasNewTransfer) {
      appliedTransferId.current = transferDraft.id;
      pendingTransfer.current = transferDraft;
      evaluatePendingTransfer();
      return;
    }

    if (hasNewCaret && hasKeptOffer()) {
      scrollPendingCaret(area);
      return;
    }

    if (hasBlockingQuestion()) return;
    if (!isCleanEditorText(area, loadedText.current, keeping.current, stored.current)) {
      applyPendingCaret(area);
      return;
    }
    let cancelled = false;
    void chrome.storage.local.get(['mappings', 'draft']).then(
      (items) => {
        if (cancelled || !mounted.current || pendingCaret.current?.id !== caretLine?.id) return;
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
        if (!cancelled && mounted.current && pendingCaret.current?.id === caretLine?.id && textArea.current !== null && !hasBlockingQuestion()) {
          applyPendingCaret(textArea.current);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [caretLine, transferDraft]);

  useEffect(() => {
    const mayAsk = (to: SettingsView) => to.id === 'list' || notKeptNow.current !== null;
    guardSwitch?.({
      mayAsk,
      switching: (to, proceed, decline) => {
        if (exiting.current || transferRecheckInFlight.current) return decline?.();
        if (to.id === 'list' && fileWaitsForView()) {
          switchWithFile.current?.decline?.();
          switchWithFile.current = { proceed, decline };
          return;
        }
        if (keeping.current?.unsaved(stored.current) !== true) return proceed();
        exiting.current = true;
        void keeping.current.flush().then(() => {
          exiting.current = false;
          if (!mounted.current) return;
          if (keeping.current?.unsaved(stored.current) !== true) return proceed();
          if (to.id === 'list') {
            const existingUnkept = findPrompt(promptsNow.current, 'unkept-exit')?.pending;
            if (existingUnkept !== undefined) existingUnkept.decline?.();
            const existingSwitch = findPrompt(promptsNow.current, 'switch')?.pending;
            if (existingSwitch !== undefined) existingSwitch.decline?.();
            updatePrompts((stack) => openPrompt(closePrompt(stack, 'unkept-exit'), { kind: 'switch', pending: { proceed, decline } }));
            return;
          }
          if (notKeptNow.current !== null) {
            openUnkeptExit({ kind: 'not-kept', failure: notKeptNow.current }, proceed, decline);
            return;
          }
          proceed();
        });
      },
    });
    return () => guardSwitch?.(null);
  }, [guardSwitch]);

  useEffect(() => {
    const checkUnkeptExit = async (proceed: () => void): Promise<boolean> => {
      exiting.current = true;
      await keeping.current?.flush();
      exiting.current = false;
      if (!mounted.current) return false;
      if (keeping.current?.unsaved(stored.current) && notKeptNow.current !== null) {
        openUnkeptExit({ kind: 'not-kept', failure: notKeptNow.current }, proceed);
        return false;
      }
      return true;
    };
    registerExitHooks?.({
      beforeOpenInTab: async (proceedWithoutDraft) => {
        exiting.current = true;
        await keeping.current?.flush();
        exiting.current = false;
        if (!mounted.current) return false;
        const area = textArea.current;
        if (area === null || !everLoaded.current || hasKeptOffer()) return {};
        const line = activeEditorLine(area, loadedText.current, keeping.current, stored.current);
        if (keeping.current?.unsaved(stored.current)) {
          if (notKeptNow.current !== null) {
            openUnkeptExit({ kind: 'not-kept', failure: notKeptNow.current }, () => proceedWithoutDraft(line));
            return false;
          }
          const ownName = keeping.current.keptName();
          const items = await chrome.storage.local.get('draft').catch(() => ({}) as Record<string, unknown>);
          if (!mounted.current) return false;
          const storedDraft = isDraft(items.draft) ? items.draft : undefined;
          const currentArea = textArea.current;
          if (ownName === undefined || !isNamed(storedDraft, ownName) || (currentArea !== null && storedDraft?.text !== currentArea.value)) {
            openUnkeptExit({ kind: 'superseded' }, () => proceedWithoutDraft(line));
            return false;
          }
          return { line, draft: ownName };
        }
        return { line };
      },
      beforeBack: checkUnkeptExit,
      beforeClose: checkUnkeptExit,
    });
    return () => registerExitHooks?.(null);
  }, [registerExitHooks]);

  return {
    restoredDraft,
    setRestoredDraft,
    keepingToSwitch,
    transferRecheckInFlight,
    exiting,
    clearSwitchWithFile,
    settleSwitchWithFile,
    saveAndSwitch,
    keepAndSwitch,
    stay,
    switchUnasked,
    stayFromUnkeptExit,
    leaveUnkeptExit,
    keepTabText,
    replaceWithTransfer,
    drainPendingTransfer: evaluatePendingTransfer,
    capturePendingCaretSource,
    scrollPendingCaret,
    applyPendingCaret,
  };
}
