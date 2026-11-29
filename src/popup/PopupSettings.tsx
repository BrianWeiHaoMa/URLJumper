// The popup's settings (In use, "Preferences"; G31; Composition, "Popup"): the settings views inside the
// popup, reached by the gear in search and in the first-run state. Its header holds the way back, the list of
// views, the view's own controls (the List view's *Add mapping*, the Text view's *Import…* and *Export…*), and
// *Open in tab*, which opens the options page on the view shown; between header and footer the view scrolls
// (G7), and the footer says what Enter does wherever the focus is (L2). It gives the views the tab the popup was opened on, whose address *Copy tab URL*
// copies, shows its Text view on a line when the List view asks, and lets the view shown ask before another is
// shown in its place. It opens on the view chosen in Preferences, Preferences unless another was chosen. It
// holds none of the views' logic.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DraftName } from '../draft';
import type { PopupSettingsView } from '../preferences';
import { chromeMessage } from '../requests';
import { useListReturn, type ListReturnTarget } from '../settings/list-scroll';
import { openOptionsTab } from '../settings/open-options-tab';
import {
  settingsFragment,
  type CaretLineRequest,
  type SettingsExitHooks,
  type SettingsView,
  type SwitchGuard,
} from '../settings/settings-view';
import { enterOnView, SettingsNav } from '../settings/SettingsNav';
import { LIST_VIEW, SETTINGS_VIEWS, TEXT_VIEW } from '../settings/views';
import '../icons.css';
import { useFitToViewport } from './fit-to-viewport';
import './popup-settings.css';

interface PopupSettingsProps {
  /** The address of the tab the popup was opened on; undefined when Chrome granted none (E5). */
  tabUrl: string | undefined;
  /** The popup's window and active tab, captured as the popup opened, for same-window *Open in tab* reuse. */
  windowId: number | undefined;
  tabId: number | undefined;
  /** The view the settings open on, as stored when they opened: a later choice shows the next time. */
  opensOn: PopupSettingsView;
  /** Registers a pre-close hook for popup-closing Escape (e.g. flushing pending Text drafts and guarding unkept edits). */
  registerBeforeClose(hook: ((proceed: () => void) => Promise<boolean>) | null): void;
  /** Returns to search, or to the first-run state while the document is empty. */
  onBack(): void;
}

export function PopupSettings({ tabUrl, windowId, tabId, opensOn, registerBeforeClose, onBack }: PopupSettingsProps) {
  const layout = useFitToViewport();
  const [shown, setShown] = useState<SettingsView>(() => SETTINGS_VIEWS.find((view) => view.id === opensOn) ?? SETTINGS_VIEWS[0]);
  // The line the Text view shows when the List view asked for it; showing another view drops it.
  const caretId = useRef(0);
  const [caretLine, setCaretLine] = useState<CaretLineRequest>();
  const { listReturn, stage: stageListReturn, onAcceptedView: onAcceptedListReturnView, consume: consumeListReturn } = useListReturn();
  const [viewSays, setViewSays] = useState('Enter does nothing');
  const [focused, setFocused] = useState<'back' | 'open-in-tab' | SettingsView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Where in the header the view shown puts its own controls, once drawn.
  const [viewControls, setViewControls] = useState<HTMLElement | null>(null);
  // What the view shown asks before another is shown in its place, as it registered it (G19).
  const switchGuard = useRef<SwitchGuard | null>(null);
  const guardSwitch = useCallback((guard: SwitchGuard | null) => {
    switchGuard.current = guard;
  }, []);
  const exitHooks = useRef<SettingsExitHooks | null>(null);
  const registerExitHooks = useCallback(
    (hooks: SettingsExitHooks | null) => {
      exitHooks.current = hooks;
      registerBeforeClose(hooks?.beforeClose ?? null);
    },
    [registerBeforeClose],
  );
  useEffect(() => () => registerBeforeClose(null), [registerBeforeClose]);
  const openingInTab = useRef(false);
  const backing = useRef(false);

  // The focus goes to the view's first control as it is shown, never to nothing (G32): while the view has none
  // yet, as the List view before its first read, and the control that had it went with the view left, as the
  // answer to its question does, to the shown view's button.
  useLayoutEffect(() => {
    const controls = layout.view.current?.querySelectorAll<HTMLElement>('.view-content *') ?? [];
    const first = [...controls].find((control) => control.tabIndex >= 0 && !control.matches(':disabled'));
    if (first !== undefined) first.focus();
    else if (document.activeElement === document.body) layout.root.current?.querySelector<HTMLElement>('.settings-nav [aria-current="page"]')?.focus();
  }, [shown]);

  const show = (view: SettingsView) => {
    if (view === shown) return;
    const proceed = () => {
      setCaretLine(undefined);
      onAcceptedListReturnView(view.id === LIST_VIEW.id);
      setShown(view);
    };
    if (switchGuard.current === null) proceed();
    else switchGuard.current.switching(view, proceed);
  };
  const showTextView = (line: number, text?: string, ret?: ListReturnTarget) => {
    caretId.current += 1;
    setCaretLine({ line, id: caretId.current, text });
    stageListReturn(ret);
    setShown(TEXT_VIEW);
  };

  const handleBack = async () => {
    if (backing.current || openingInTab.current) return;
    backing.current = true;
    try {
      const canLeave = (await exitHooks.current?.beforeBack?.(onBack)) ?? true;
      if (canLeave) onBack();
    } finally {
      backing.current = false;
    }
  };

  const launchTab = async (line?: number, draft?: DraftName) => {
    if (openingInTab.current) return;
    openingInTab.current = true;
    setMessage(null);
    try {
      const fragment = settingsFragment(shown.id, shown.id === TEXT_VIEW.id ? line : undefined, shown.id === TEXT_VIEW.id ? draft : undefined);
      await openOptionsTab(fragment, { windowId, activeTabId: tabId });
      window.close();
    } catch (error: unknown) {
      setMessage(`Settings did not open in a tab. Chrome said: ${chromeMessage(error)}`);
    } finally {
      openingInTab.current = false;
    }
  };

  const openInTab = async () => {
    if (openingInTab.current || backing.current) return;
    openingInTab.current = true;
    setMessage(null);
    try {
      const handoff = await exitHooks.current?.beforeOpenInTab?.((line) => void launchTab(line));
      if (handoff === false) return;
      const fragment = settingsFragment(shown.id, shown.id === TEXT_VIEW.id ? handoff?.line : undefined, shown.id === TEXT_VIEW.id ? handoff?.draft : undefined);
      await openOptionsTab(fragment, { windowId, activeTabId: tabId });
      window.close();
    } catch (error: unknown) {
      setMessage(`Settings did not open in a tab. Chrome said: ${chromeMessage(error)}`);
    } finally {
      openingInTab.current = false;
    }
  };

  const footer =
    focused === 'back'
      ? 'Enter leaves settings'
      : focused === 'open-in-tab'
        ? 'Enter opens settings in a tab'
        : focused !== null
          ? enterOnView(focused, shown, switchGuard.current?.mayAsk(focused) ?? false)
          : viewSays;
  const { View } = shown;

  return (
    <main className="popup" ref={layout.root}>
      <h1 className="sr-only">URLJumper settings</h1>
      <header className="settings-bar">
        <button type="button" className="settings-bar-button" onClick={() => void handleBack()} onFocus={() => setFocused('back')} onBlur={() => setFocused(null)}>
          Back
        </button>
        <SettingsNav views={SETTINGS_VIEWS} shown={shown} onShow={show} onFocusView={setFocused} />
        <span className="settings-bar-view-controls" ref={setViewControls} />
        <button
          type="button"
          className="icon-button open-in-tab"
          aria-label="Open in tab"
          title="Open in tab"
          onClick={() => void openInTab()}
          onFocus={() => setFocused('open-in-tab')}
          onBlur={() => setFocused(null)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
            <path d="M6.5 3.5h-3v9h9v-3" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9.5 2.5h4v4M13.5 2.5 8 8" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </header>
      <div className="view" ref={layout.view} role="region" aria-label={shown.title}>
        <div className="view-content" ref={layout.content}>
          {message !== null && (
            <p className="message" role="alert">
              {message}
            </p>
          )}
          <View
            sayWhatEnterDoes={setViewSays}
            openerTab={{ url: tabUrl }}
            headerControls={viewControls}
            focusFirstOnReady
            caretLine={caretLine}
            listReturn={listReturn}
            onListReturnConsumed={consumeListReturn}
            showTextView={showTextView}
            guardSwitch={guardSwitch}
            registerExitHooks={registerExitHooks}
          />
        </div>
      </div>
      <footer className="footer">{footer}</footer>
    </main>
  );
}

interface SettingsGearProps {
  disabled?: boolean;
  onClick(): void;
  onFocusChange(focused: boolean): void;
}

/** The gear that opens the popup's settings, drawn inline so nothing loads from outside the package (R6). */
export function SettingsGear({ disabled = false, onClick, onFocusChange }: SettingsGearProps) {
  return (
    <button
      type="button"
      className="icon-button settings-gear"
      aria-label="Settings"
      title="Settings"
      aria-disabled={disabled || undefined}
      onClick={onClick}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        {/* Six teeth at 60-degree steps around (8, 8), tips on radius 6.6 and roots on 4.85, so the outline is
            symmetric about both axes and centered on the hub. */}
        <path
          d="M6.18 3.5L6.52 1.57A6.6 6.6 0 0 1 9.48 1.57L9.82 3.5A4.85 4.85 0 0 1 10.99 4.18L12.83 3.5A6.6 6.6 0 0 1 14.31 6.07L12.8 7.33A4.85 4.85 0 0 1 12.8 8.67L14.31 9.93A6.6 6.6 0 0 1 12.83 12.5L10.99 11.82A4.85 4.85 0 0 1 9.82 12.5L9.48 14.43A6.6 6.6 0 0 1 6.52 14.43L6.18 12.5A4.85 4.85 0 0 1 5.01 11.82L3.17 12.5A6.6 6.6 0 0 1 1.69 9.93L3.2 8.67A4.85 4.85 0 0 1 3.2 7.33L1.69 6.07A6.6 6.6 0 0 1 3.17 3.5L5.01 4.18A4.85 4.85 0 0 1 6.18 3.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="8" r="2.05" fill="none" stroke="currentColor" strokeWidth="1.65" />
      </svg>
    </button>
  );
}
