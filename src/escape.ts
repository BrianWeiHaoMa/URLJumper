// Document-level Escape handling (In use, "Jump"; G21, G32): an open form or cancellable question registers a
// handler that returns true when it consumes Escape (to cancel or, while a write is in flight, as a no-op).
// Capture-phase registration with `preventDefault()` lets `Popup`'s bubble-phase listener close the popup only
// when no active form or question consumed the key.
import { useEffect, useRef } from 'react';

export function useEscape(onEscape: () => boolean) {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (latest.current()) event.preventDefault();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
}
