// TextView session handoffs, cross-surface draft transfers, post-flush exit guards, and OptionsPage
// `beforeunload` warning for known unkept edits (G18, G19, G31, E4).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { lineTextAt } from '../document/lines';
import { documentHolds, isDraft, isNamed, type Draft } from '../draft';
import type { StorageFailure } from '../error-messages';
import { readMappings } from '../stored-document';
import { draftRequestsAnswered, type DraftKeeping } from './draft-keeping';
import type { UnkeptExitReason } from './ExitQuestion';
import type { DraftTransferRequest } from './session-draft';
import type { CaretLineRequest, SettingsExitHooks, SettingsView, SwitchGuard } from './settings-view';
import { activeEditorLine, isCleanEditorText, scrollEditorToLine, selectEditorLine } from './text-editor';

export type PendingSwitch = { proceed: () => void; decline?: () => void };
export type PendingUnkeptExit = { reason: UnkeptExitReason; proceed: () => void; decline?: () => void };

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
  root: RefObject<HTMLDivElement | null>;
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
  hasKeptOffer(): boolean;
  fileWaitsForView(): boolean;
  hasOtherBlockingQuestion(): boolean;
  canSaveNow(): boolean;
  onSave(): Promise<boolean>;
  onForeignDraft(draft: Draft): void;
  onAdoptTransfer(draft: Draft): void;
  syncCaret(): void;
  syncGutterScroll(): void;
}

/**
 * Coordinates popup exit hooks (`beforeOpenInTab`, `beforeBack`, `beforeClose`), view-switch guards
 * (`SwitchQuestion` and `UnkeptExitQuestion`), live `caretLine` requests, and incoming *Open in tab*
 * `transferDraft` handoffs on a mounted `TextView`.
 */
export function useTextViewHandoffs({
  root,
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
  hasKeptOffer,
  fileWaitsForView,
  hasOtherBlockingQuestion,
  canSaveNow,
  onSave,
  onForeignDraft,
  onAdoptTransfer,
  syncCaret,
  syncGutterScroll,
}: TextViewHandoffsOptions) {
  const pendingCaret = useRef<CaretLineRequest | null>(caretLine !== undefined && caretLine.id !== appliedCaretId.current ? caretLine : null);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [asking, setAsking] = useState(false);
  const switching = useRef<PendingSwitch | null>(null);
  const keepingToSwitch = useRef(false);
  const switchWithFile = useRef<PendingSwitch | null>(null);
  const [unkeptExit, setUnkeptExit] = useState<PendingUnkeptExit | null>(null);
  const unkeptExitNow = useRef<PendingUnkeptExit | null>(null);
  const [transferConflict, setTransferConflict] = useState<Draft | null>(null);
  const transferConflictNow = useRef<Draft | null>(null);
  const exiting = useRef(false);

  const hasBlockingQuestion = () =>
    hasOtherBlockingQuestion() || switching.current !== null || unkeptExitNow.current !== null || transferConflictNow.current !== null;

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
    switching.current = pending;
    setAsking(true);
  };

  const saveAndSwitch = async () => {
    const pending = switching.current;
    if (pending === null || !canSaveNow()) return;
    switching.current = null;
    setAsking(false);
    saveButton.current?.focus();
    if ((await onSave()) && mounted.current) pending.proceed();
    else pending.decline?.();
  };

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
    const remaining = root.current?.querySelector<HTMLElement>('.draft-offer button, .merge-offer button');
    if (remaining !== null && remaining !== undefined) remaining.focus();
    else if (textArea.current !== null && !applyPendingCaret(textArea.current)) textArea.current.focus();
  };

  const switchUnasked = () => {
    if (!mounted.current) return;
    const pending = switching.current;
    if (pending === null || keeping.current?.unsaved(stored.current) === true) return;
    switching.current = null;
    setAsking(false);
    pending.proceed();
  };

  useEffect(
    () => () => {
      switching.current = null;
    },
    [],
  );

  const openUnkeptExit = (reason: UnkeptExitReason, proceed: () => void, decline?: () => void) => {
    if (switching.current !== null) {
      switching.current.decline?.();
      switching.current = null;
      setAsking(false);
    }
    unkeptExitNow.current?.decline?.();
    const next: PendingUnkeptExit = { reason, proceed, decline };
    unkeptExitNow.current = next;
    setUnkeptExit(next);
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
    const pending = unkeptExitNow.current;
    unkeptExitNow.current = null;
    setUnkeptExit(null);
    pending?.decline?.();
    const remaining = root.current?.querySelector<HTMLElement>('.draft-offer button, .merge-offer button');
    if (remaining !== null && remaining !== undefined) remaining.focus();
    else textArea.current?.focus();
  };

  const leaveUnkeptExit = () => {
    const pending = unkeptExitNow.current;
    unkeptExitNow.current = null;
    setUnkeptExit(null);
    pending?.proceed();
  };

  const keepTabText = () => {
    transferConflictNow.current = null;
    setTransferConflict(null);
    clearPendingCaret();
    textArea.current?.focus();
  };

  const replaceWithTransfer = () => {
    const draft = transferConflictNow.current;
    transferConflictNow.current = null;
    setTransferConflict(null);
    if (draft === null) return;
    void chrome.storage.local.get(['mappings', 'draft']).then((items) => {
      if (!mounted.current) return;
      const storedText = readMappings(items.mappings);
      const current = isDraft(items.draft) ? items.draft : undefined;
      if (current !== undefined && !documentHolds(storedText, current.text) && isNamed(current, draft)) {
        stored.current = storedText;
        onAdoptTransfer(current);
        return;
      }
      if (current !== undefined && !documentHolds(storedText, current.text)) {
        stored.current = storedText;
        onForeignDraft(current);
        return;
      }
      textArea.current?.focus();
    });
  };

  useEffect(() => {
    const hasNewCaret = caretLine !== undefined && caretLine.id !== appliedCaretId.current;
    const hasNewTransfer = transferDraft !== undefined && transferDraft.id !== appliedTransferId.current;
    if (hasNewCaret) pendingCaret.current = caretLine;
    if (!hasNewCaret && !hasNewTransfer) return;

    const area = textArea.current;
    if (area === null || !everLoaded.current) return;

    if (hasNewTransfer) {
      const request = transferDraft;
      appliedTransferId.current = request.id;
      let cancelled = false;
      void draftRequestsAnswered()
        .then(() => chrome.storage.local.get(['mappings', 'draft']))
        .then(
          (items) => {
            if (cancelled || !mounted.current) return;
            const currentArea = textArea.current;
            if (currentArea === null) return;
            const storedText = readMappings(items.mappings);
            const draft = isDraft(items.draft) ? items.draft : undefined;
            if (draft !== undefined && !documentHolds(storedText, draft.text) && isNamed(draft, request.draft)) {
              stored.current = storedText;
              if (hasOtherBlockingQuestion() && !hasKeptOffer()) return;
              if (hasKeptOffer() || isCleanEditorText(currentArea, loadedText.current, keeping.current, storedText)) {
                if (hasOtherBlockingQuestion()) return;
                onAdoptTransfer(draft);
                return;
              }
              if (currentArea.value === draft.text && base.current === draft.base) {
                keeping.current?.holds(draft);
                applyPendingCaret(currentArea);
                return;
              }
              transferConflictNow.current = draft;
              setTransferConflict(draft);
              return;
            }
            if (
              draft !== undefined &&
              !documentHolds(storedText, draft.text) &&
              !hasBlockingQuestion() &&
              isCleanEditorText(currentArea, loadedText.current, keeping.current, storedText)
            ) {
              stored.current = storedText;
              onForeignDraft(draft);
              return;
            }
            if (!hasBlockingQuestion()) applyPendingCaret(currentArea);
          },
          () => {
            if (!cancelled && mounted.current && textArea.current !== null && !hasBlockingQuestion()) {
              applyPendingCaret(textArea.current);
            }
          },
        );
      return () => {
        cancelled = true;
      };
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
        if (exiting.current) return decline?.();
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
            if (unkeptExitNow.current !== null) {
              unkeptExitNow.current.decline?.();
              unkeptExitNow.current = null;
              setUnkeptExit(null);
            }
            switching.current?.decline?.();
            switching.current = { proceed, decline };
            setAsking(true);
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
    asking,
    switching,
    keepingToSwitch,
    unkeptExit,
    unkeptExitNow,
    transferConflict,
    transferConflictNow,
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
    capturePendingCaretSource,
    scrollPendingCaret,
    applyPendingCaret,
  };
}
