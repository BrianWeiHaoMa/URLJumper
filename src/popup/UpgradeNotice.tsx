// The notice of what is new (In use, "Upgrade from 1.x"; G25; State, `upgradeNotice`): one line, shown in
// search, the first-run state, and the Name form while the worker's `pending` mark of an update from 1.x
// stands and this popup has not dismissed it. Any keystroke but Tab and Shift+Tab dismisses it and still does
// what it does, also in settings, where it is not drawn; its close control dismisses it; activating it opens
// the what's-new page bundled with the extension in a new tab, removes `upgradeNotice` after `tabs.create`
// resolves, and then activates that tab so popup closure never skips the removal (E4, State). A failure leaves
// the notice and its controls in place for retry or dismissal. The notice is announced politely once per popup
// open without moving focus from the view's starting control (G32).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { chromeMessage } from '../requests';
import { activatesControl, dismissesNotice, type NoticeControl } from './upgrade-notice';
import './upgrade-notice.css';

/** The page the notice opens, at the package's root. */
const WHATS_NEW_PAGE = 'whats-new.html';
const NOTICE_TEXT = "URLJumper 2.0 is here: see what's new";

export interface Notice {
  /** Whether the notice shows where a view draws it: the last read found `upgradeNotice` pending, and this popup has not dismissed it. */
  shown: boolean;
  /** Polite live announcement shown once per popup session when the notice first appears, without moving focus. */
  announcement: string;
  /** Which of its controls has the focus, which the footer follows. */
  focused: NoticeControl | null;
  dismiss(): Promise<void>;
  onFocusChange(control: NoticeControl | null): void;
  /** Called by the notice as a view draws it (true) and takes it away (false); while drawn, it takes its keystrokes itself. */
  onDrawn(drawn: boolean): void;
}

/**
 * The notice's state for the whole popup, across its views. `pending` is whether the popup's last read found
 * `upgradeNotice` pending. A dismissal holds in this popup whatever a later answer says: a read made before
 * the removal can answer after it.
 */
export function useUpgradeNotice(pending: boolean): Notice {
  const [dismissed, setDismissed] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const announced = useRef(false);
  const removed = useRef(false);
  const [focused, setFocused] = useState<NoticeControl | null>(null);
  const drawn = useRef(false);
  const dismiss = useCallback(async () => {
    if (removed.current) return;
    removed.current = true;
    setDismissed(true);
    setAnnouncement('');
    // Should Chrome refuse the removal, the next popup shows the notice again, which is all a refusal can cost.
    await chrome.storage.local.remove('upgradeNotice').catch(() => undefined);
  }, []);
  const shown = pending && !dismissed;

  useEffect(() => {
    if (shown && !announced.current) {
      announced.current = true;
      setAnnouncement(NOTICE_TEXT);
    }
  }, [shown]);

  // In settings, which do not draw the notice, a keystroke dismisses it all the same: this popup showed it.
  useLayoutEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (!drawn.current && dismissesNotice(event)) void dismiss();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [shown, dismiss]);
  const onDrawn = useCallback((on: boolean) => {
    drawn.current = on;
    if (!on) setAnnouncement('');
  }, []);
  return { shown, announcement, focused, dismiss, onFocusChange: setFocused, onDrawn };
}

interface UpgradeNoticeProps {
  notice: Notice;
  /** The control the view starts on, which takes the focus when the notice goes with the focus in it (G32). */
  start: RefObject<HTMLElement | null>;
}

export function UpgradeNotice({ notice, start }: UpgradeNoticeProps) {
  const own = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { shown, announcement, dismiss, onFocusChange, onDrawn } = notice;

  // A focus inside the notice goes to where the view starts before the notice goes, never to nothing, so a
  // character typed on the notice lands there.
  const leave = useCallback(() => {
    setFailure(null);
    if (own.current?.contains(document.activeElement)) start.current?.focus();
    return dismiss();
  }, [dismiss, start]);

  // Open the tab inactive first so the popup stays alive until `tabs.create` resolves and `upgradeNotice` is
  // removed, then activate the tab (E4, G25, State). A rejection keeps `upgradeNotice` and the buttons for retry.
  const open = useCallback(async () => {
    if (opening.current) return;
    opening.current = true;
    setFailure(null);
    try {
      const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(WHATS_NEW_PAGE), active: false });
      await leave();
      if (tab?.id !== undefined) await chrome.tabs.update(tab.id, { active: true });
      window.close();
    } catch (error: unknown) {
      opening.current = false;
      setFailure(`What's new did not open in a tab. Chrome said: ${chromeMessage(error)}`);
    }
  }, [leave]);

  useLayoutEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (!dismissesNotice(event)) return;
      // Enter or Space on one of the notice's controls is that control's activation, done here: the control
      // goes with the notice before its own activation, on a later event, could reach it.
      if (activatesControl(event) && (event.target === openButton.current || event.target === closeButton.current)) {
        event.preventDefault();
        if (event.target === openButton.current) void open();
        else void leave();
        return;
      }
      void leave();
    };
    // Captured, so the notice is dismissed before the key does what it does, and the key is let through.
    document.addEventListener('keydown', onKey, true);
    onDrawn(true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      onDrawn(false);
    };
  }, [shown, leave, open, onDrawn]);

  return (
    <>
      <p className="sr-only upgrade-notice-live" role={announcement !== '' ? 'status' : undefined} aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {shown && (
        <div className="upgrade-notice" ref={own} role="region" aria-label="What's new">
          <button
            ref={openButton}
            type="button"
            className="upgrade-notice-open"
            onClick={() => void open()}
            onFocus={() => onFocusChange('open')}
            onBlur={() => onFocusChange(null)}
          >
            {NOTICE_TEXT}
          </button>
          <button
            ref={closeButton}
            type="button"
            className="upgrade-notice-close"
            aria-label="Close the notice of what's new"
            title="Close"
            onClick={() => void leave()}
            onFocus={() => onFocusChange('close')}
            onBlur={() => onFocusChange(null)}
          >
            ×
          </button>
        </div>
      )}
      {failure !== null && (
        <p className="message upgrade-notice-failure" role="alert">
          {failure}
        </p>
      )}
    </>
  );
}
