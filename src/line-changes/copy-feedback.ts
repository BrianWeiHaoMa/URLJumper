// Host-coordinated transient inline "Copied" feedback (G7, G31, G32, S14):
// one monotonic token guards all copy controls in the active view so activating any copy control or editing
// any field immediately clears any prior "Copied" state, superseded in-flight clipboard resolutions are
// ignored, and successful copies auto-clear after COPY_FEEDBACK_MS.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MappingFields } from '../document/validation';
import { chromeMessage } from '../requests';

export type FieldName = keyof MappingFields;

const FIELD_WORD: Record<FieldName, string> = { name: 'name', url: 'URL', note: 'note' };

export function fieldCopyId(field: FieldName): string {
  return `field-${field}`;
}

export function copiedFieldOf(copiedId: string | null): FieldName | null {
  return copiedId === 'field-name' ? 'name' : copiedId === 'field-url' ? 'url' : copiedId === 'field-note' ? 'note' : null;
}

/** What Enter does with the focus on `field`'s copy button (L2). */
export function copySays(field: FieldName, empty = false): string {
  return empty ? `Enter does nothing · The ${FIELD_WORD[field]} is empty` : `Enter copies the ${FIELD_WORD[field]}`;
}

export const COPY_FEEDBACK_MS = 2_000;

export interface CopyError {
  id: string;
  text: string;
}

export interface CopyFeedbackState {
  copiedId: string | null;
  error: CopyError | null;
}

export interface CopyFeedback extends CopyFeedbackState {
  /** Writes `text` to the clipboard for control `id`, immediately clearing any prior copy state. */
  copy(id: string, text: string): void;
  /** Immediately clears any active "Copied" status or copy error and invalidates in-flight writes. */
  clear(): void;
}

export interface CopyCoordinatorEnv {
  writeText(text: string): Promise<void>;
  setTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
  onChange(state: CopyFeedbackState): void;
}

/** Pure coordinator behind `useCopyFeedback`, testable without a DOM. */
export function createCopyCoordinator(env: CopyCoordinatorEnv) {
  let token = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      env.clearTimeout(timer);
      timer = null;
    }
  };

  const clear = () => {
    token += 1;
    stopTimer();
    env.onChange({ copiedId: null, error: null });
  };

  const copy = (id: string, text: string) => {
    const mine = ++token;
    stopTimer();
    env.onChange({ copiedId: null, error: null });
    env.writeText(text).then(
      () => {
        if (token !== mine) return;
        env.onChange({ copiedId: id, error: null });
        timer = env.setTimeout(() => {
          if (token !== mine) return;
          timer = null;
          env.onChange({ copiedId: null, error: null });
        }, COPY_FEEDBACK_MS);
      },
      (error: unknown) => {
        if (token !== mine) return;
        env.onChange({ copiedId: null, error: { id, text: `Not copied. Chrome said: ${chromeMessage(error)}` } });
      },
    );
  };

  const dispose = () => {
    token += 1;
    stopTimer();
  };

  return { copy, clear, dispose };
}

/** Shares one transient inline "Copied" lifetime across all copy controls in a view. */
export function useCopyFeedback(): CopyFeedback {
  const [state, setState] = useState<CopyFeedbackState>({ copiedId: null, error: null });
  const coordinatorRef = useRef<ReturnType<typeof createCopyCoordinator> | null>(null);
  if (coordinatorRef.current === null) {
    coordinatorRef.current = createCopyCoordinator({
      writeText: (text) => navigator.clipboard.writeText(text),
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (handle) => globalThis.clearTimeout(handle),
      onChange: setState,
    });
  }
  useEffect(() => () => coordinatorRef.current?.dispose(), []);
  const copy = useCallback((id: string, text: string) => coordinatorRef.current?.copy(id, text), []);
  const clear = useCallback(() => coordinatorRef.current?.clear(), []);
  return useMemo(() => ({ copiedId: state.copiedId, error: state.error, copy, clear }), [state.copiedId, state.error, copy, clear]);
}
