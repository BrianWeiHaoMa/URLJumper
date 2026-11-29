// Preferences (In use, "Preferences"; F3, F6, F15, G27, E6): the search order with *Reset learned order*, the
// theme, the view the popup's settings open on, the address-bar keyword, and the shortcuts. What is chosen is
// read from storage when the view opens and after every change, so every surface shows the same; a choice is
// stored as it is made, and nothing is stored until one is, so a profile that never chose keeps Document order,
// System, and Preferences (G23). The learned usage is removed by the worker, its only writer (R1).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SearchOrder } from '../document/search';
import { useEscape } from '../escape';
import { storageFailureText } from '../error-messages';
import {
  readPopupSettingsView,
  readSearchOrder,
  readTheme,
  storePopupSettingsView,
  storeSearchOrder,
  storeTheme,
  type PopupSettingsView,
  type Theme,
} from '../preferences';
import { chromeMessage, send } from '../requests';
import { readUsage } from '../stored-document';
import { Choice, type ChoiceOption } from './Choice';
import type { SettingsViewProps } from './settings-view';
import { Shortcuts } from './Shortcuts';
import './settings.css';

const ORDERS: readonly ChoiceOption<SearchOrder>[] = [
  { value: 'document', label: 'Document order' },
  { value: 'smart', label: 'Smart order' },
];
const THEMES: readonly ChoiceOption<Theme>[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];
// The ids and titles of `./views`, which lists this view and so cannot be imported here.
const POPUP_SETTINGS_VIEWS: readonly ChoiceOption<PopupSettingsView>[] = [
  { value: 'preferences', label: 'Preferences' },
  { value: 'list', label: 'List' },
  { value: 'text', label: 'Text' },
];

interface Chosen {
  order: SearchOrder;
  theme: Theme;
  popupSettingsView: PopupSettingsView;
  hasUsage: boolean;
}

/** Where the focus is among the view's controls, which says what Enter does. */
type Focused = 'order' | 'theme' | 'popup-settings-view' | 'reset' | 'confirm-reset' | 'cancel-reset' | 'shortcuts' | 'whats-new' | null;

/** The reset of the learned order: idle, awaiting inline confirmation, awaiting the worker, or done. */
type Reset = 'idle' | 'confirming' | 'resetting' | 'done';

export function Preferences({ sayWhatEnterDoes }: SettingsViewProps) {
  const [chosen, setChosen] = useState<Chosen | undefined>(undefined);
  const [focused, setFocused] = useState<Focused>(null);
  const [reset, setReset] = useState<Reset>('idle');
  // Why the last choice or reset stored nothing, until the next.
  const [message, setMessage] = useState<string | null>(null);
  const resetInFlight = useRef(false);
  const resetButton = useRef<HTMLButtonElement>(null);
  const cancelResetButton = useRef<HTMLButtonElement>(null);
  const returnFocusToReset = useRef(false);
  // The keyword's one home is the manifest (F6); it is shown, never changed (N10).
  const keyword = chrome.runtime.getManifest().omnibox?.keyword;
  const hasUsage = chosen?.hasUsage ?? false;

  useEffect(() => {
    // Every read asks again, and Chrome answers reads in the order they were made, so the last shows the latest.
    const read = () =>
      void chrome.storage.local.get(['searchOrder', 'themePref', 'popupSettingsView', 'usage']).then(({ searchOrder, themePref, popupSettingsView, usage }) => {
        const storedUsage = readUsage(usage);
        setChosen({
          order: readSearchOrder(searchOrder),
          theme: readTheme(themePref),
          popupSettingsView: readPopupSettingsView(popupSettingsView),
          hasUsage: storedUsage !== undefined && Object.keys(storedUsage).length > 0,
        });
      });
    const changed = (_changes: unknown, area: string) => {
      if (area === 'local') read();
    };
    chrome.storage.onChanged.addListener(changed);
    read();
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);

  // Disarm an open confirmation if another surface cleared usage meanwhile; keep focus where the user moved it.
  useEffect(() => {
    if (reset === 'confirming' && !hasUsage) {
      if (focused === 'confirm-reset' || focused === 'cancel-reset') returnFocusToReset.current = true;
      setReset('idle');
    }
  }, [reset, hasUsage, focused]);

  // Focus Cancel when arming (never the destructive button), and return focus to Reset on Cancel or confirm.
  useLayoutEffect(() => {
    if (reset === 'confirming') {
      cancelResetButton.current?.focus();
    } else if (returnFocusToReset.current) {
      returnFocusToReset.current = false;
      resetButton.current?.focus();
    }
  }, [reset]);

  const enter =
    focused === 'order' || focused === 'theme' || focused === 'popup-settings-view'
      ? 'The arrow keys choose · Enter does nothing'
      : focused === 'reset'
        ? reset === 'resetting'
          ? 'Resetting · Enter does nothing until it is done'
          : hasUsage
            ? 'Enter asks to confirm resetting the learned order'
            : 'Enter does nothing · no learned order to reset'
        : focused === 'confirm-reset'
          ? 'Enter removes the learned order'
          : focused === 'cancel-reset'
            ? 'Enter cancels resetting the learned order'
            : focused === 'shortcuts'
              ? "Enter opens Chrome's shortcuts page"
              : focused === 'whats-new'
                ? "Enter opens what's new in a new tab"
                : 'Enter does nothing';
  useEffect(() => sayWhatEnterDoes?.(enter), [enter, sayWhatEnterDoes]);

  // Shown as stored: the change it makes shows when Chrome reports it, and a refused one leaves the old choice shown.
  // Preserves an in-flight or armed reset across other preference changes.
  const choose = (store: () => Promise<void>, what: string) => {
    setMessage(null);
    setReset((current) => (current === 'done' ? 'idle' : current));
    store().catch((error: unknown) => setMessage(`${what} was not stored. Chrome said: ${chromeMessage(error)}`));
  };

  const armReset = () => {
    if (!hasUsage || resetInFlight.current || reset === 'resetting') return;
    setMessage(null);
    setReset('confirming');
  };

  const cancelReset = () => {
    if (resetInFlight.current) return;
    returnFocusToReset.current = true;
    setReset('idle');
  };

  useEscape(() => {
    if (resetInFlight.current) return true;
    if (reset === 'confirming') {
      cancelReset();
      return true;
    }
    return false;
  });

  const confirmReset = async () => {
    if (resetInFlight.current) return;
    resetInFlight.current = true;
    returnFocusToReset.current = true;
    setMessage(null);
    setReset('resetting');
    const reply = await send({ kind: 'reset-usage' });
    resetInFlight.current = false;
    if (reply.kind === 'done') {
      setChosen((current) => (current === undefined ? current : { ...current, hasUsage: false }));
      setReset('done');
    } else {
      setReset('idle');
      setMessage(storageFailureText(reply, 'The learned order was not reset.', 'URLJumper did not get a reply, so it cannot tell whether the learned order was reset.'));
    }
  };

  const guardRepeat = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  };

  const openWhatsNew = () => {
    setMessage(null);
    chrome.tabs
      .create({ url: chrome.runtime.getURL('whats-new.html') })
      .catch((error: unknown) => setMessage(`What's new did not open in a tab. Chrome said: ${chromeMessage(error)}`));
  };

  return (
    <div className="preferences">
      {message !== null && (
        <p className="settings-alert" role="alert">
          {message}
        </p>
      )}
      <section className="settings-section" aria-labelledby="order-heading">
        <h2 className="settings-heading" id="order-heading">
          Search order
        </h2>
        <Choice
          labelledBy="order-heading"
          options={ORDERS}
          chosen={chosen?.order}
          onChoose={(order) => choose(() => storeSearchOrder(order), labelOf(ORDERS, order))}
          onFocusChange={(on) => setFocused(on ? 'order' : null)}
        />
        <p className="settings-text">Smart order ranks frequently and recently used mappings first; Document order lists them as the document does.</p>
        <div className="settings-action">
          {reset === 'confirming' ? (
            <>
              <button
                key="confirm-reset"
                type="button"
                className="settings-button settings-button-destructive"
                onClick={() => void confirmReset()}
                onKeyDown={guardRepeat}
                onFocus={() => setFocused('confirm-reset')}
                onBlur={() => setFocused((current) => (current === 'confirm-reset' ? null : current))}
              >
                Confirm reset
              </button>
              <button
                key="cancel-reset"
                ref={cancelResetButton}
                type="button"
                className="settings-button"
                onClick={cancelReset}
                onKeyDown={guardRepeat}
                onFocus={() => setFocused('cancel-reset')}
                onBlur={() => setFocused((current) => (current === 'cancel-reset' ? null : current))}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                key="reset"
                ref={resetButton}
                type="button"
                className="settings-button"
                aria-disabled={!hasUsage || reset === 'resetting'}
                onClick={armReset}
                onKeyDown={guardRepeat}
                onFocus={() => setFocused('reset')}
                onBlur={() => setFocused((current) => (current === 'reset' ? null : current))}
              >
                {reset === 'resetting' ? 'Resetting…' : 'Reset learned order'}
              </button>
              {reset === 'done' && (
                <p className="settings-status" role="status">
                  Learned order removed.
                </p>
              )}
            </>
          )}
        </div>
      </section>
      <section className="settings-section" aria-labelledby="theme-heading">
        <h2 className="settings-heading" id="theme-heading">
          Theme
        </h2>
        <Choice
          labelledBy="theme-heading"
          options={THEMES}
          chosen={chosen?.theme}
          onChoose={(theme) => choose(() => storeTheme(theme), `The ${labelOf(THEMES, theme)} theme`)}
          onFocusChange={(on) => setFocused(on ? 'theme' : null)}
        />
      </section>
      <section className="settings-section" aria-labelledby="popup-settings-view-heading">
        <h2 className="settings-heading" id="popup-settings-view-heading">
          Popup settings open on
        </h2>
        <Choice
          labelledBy="popup-settings-view-heading"
          options={POPUP_SETTINGS_VIEWS}
          chosen={chosen?.popupSettingsView}
          onChoose={(view) => choose(() => storePopupSettingsView(view), `Opening on ${labelOf(POPUP_SETTINGS_VIEWS, view)}`)}
          onFocusChange={(on) => setFocused(on ? 'popup-settings-view' : null)}
        />
      </section>
      <section className="settings-section" aria-labelledby="keyword-heading">
        <h2 className="settings-heading" id="keyword-heading">
          Address bar
        </h2>
        <p className="settings-text">
          In Chrome's address bar, type <kbd className="keyword">{keyword}</kbd> and a space, then a name. The keyword is always {keyword}.
        </p>
      </section>
      <section className="settings-section" aria-labelledby="shortcuts-heading">
        <h2 className="settings-heading" id="shortcuts-heading">
          Shortcuts
        </h2>
        <Shortcuts showInPopup onFocusChange={(on) => setFocused(on ? 'shortcuts' : null)} onMessage={setMessage} />
      </section>
      <section className="settings-section" aria-labelledby="about-heading">
        <h2 className="settings-heading" id="about-heading">
          About
        </h2>
        <button
          type="button"
          className="settings-button"
          onClick={openWhatsNew}
          onFocus={() => setFocused('whats-new')}
          onBlur={() => setFocused((current) => (current === 'whats-new' ? null : current))}
        >
          What's new
        </button>
      </section>
    </div>
  );
}

function labelOf<T extends string>(options: readonly ChoiceOption<T>[], value: T): string {
  return options.find((option) => option.value === value)!.label;
}
