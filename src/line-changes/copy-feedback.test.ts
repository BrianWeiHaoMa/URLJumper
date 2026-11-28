import { describe, expect, test, vi } from 'vitest';
import { COPY_FEEDBACK_MS, createCopyCoordinator, type CopyFeedbackState } from './copy-feedback';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createCopyCoordinator', () => {
  test('sets copiedId on resolution and auto-clears after 2 seconds', async () => {
    vi.useFakeTimers();
    try {
      let state: CopyFeedbackState = { copiedId: null, error: null };
      const write = deferred();
      const coordinator = createCopyCoordinator({
        writeText: () => write.promise,
        setTimeout,
        clearTimeout,
        onChange: (next) => (state = next),
      });

      coordinator.copy('field-name', 'mail');
      expect(state).toEqual({ copiedId: null, error: null });

      write.resolve();
      await Promise.resolve();
      expect(state).toEqual({ copiedId: 'field-name', error: null });

      vi.advanceTimersByTime(COPY_FEEDBACK_MS - 1);
      expect(state.copiedId).toBe('field-name');

      vi.advanceTimersByTime(1);
      expect(state).toEqual({ copiedId: null, error: null });
    } finally {
      vi.useRealTimers();
    }
  });

  test('starting another copy or calling clear supersedes earlier in-flight writes and timers', async () => {
    vi.useFakeTimers();
    try {
      let state: CopyFeedbackState = { copiedId: null, error: null };
      const first = deferred();
      const second = deferred();
      const queue = [first, second];
      const coordinator = createCopyCoordinator({
        writeText: () => queue.shift()!.promise,
        setTimeout,
        clearTimeout,
        onChange: (next) => (state = next),
      });

      coordinator.copy('field-name', 'mail');
      coordinator.copy('tab-url', 'https://example.com/');

      second.resolve();
      await Promise.resolve();
      expect(state.copiedId).toBe('tab-url');

      // Superseded first write resolves late and must not overwrite the newer status.
      first.resolve();
      await Promise.resolve();
      expect(state.copiedId).toBe('tab-url');

      // Clearing on input cancels the active status and its pending timer.
      coordinator.clear();
      expect(state).toEqual({ copiedId: null, error: null });
      vi.advanceTimersByTime(COPY_FEEDBACK_MS);
      expect(state).toEqual({ copiedId: null, error: null });
    } finally {
      vi.useRealTimers();
    }
  });

  test('surfaces clipboard rejection as error and ignores superseded rejections', async () => {
    let state: CopyFeedbackState = { copiedId: null, error: null };
    const first = deferred();
    const second = deferred();
    const queue = [first, second];
    const coordinator = createCopyCoordinator({
      writeText: () => queue.shift()!.promise,
      setTimeout,
      clearTimeout,
      onChange: (next) => (state = next),
    });

    coordinator.copy('field-url', 'https://a.example/');
    coordinator.copy('copy-link', 'https://b.example/');
    first.reject(new Error('denied'));
    await Promise.resolve();
    await Promise.resolve();
    expect(state.error).toBeNull();

    second.reject(new Error('blocked'));
    await Promise.resolve();
    await Promise.resolve();
    expect(state.error).toEqual({ id: 'copy-link', text: 'Not copied. Chrome said: blocked' });
  });
});
