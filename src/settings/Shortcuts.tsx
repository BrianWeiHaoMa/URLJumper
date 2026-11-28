// The shortcuts as Chrome has assigned them now, with the way to Chrome's page for changing them (E6, F5),
// shown by Preferences and by the popup's first-run state. Read as the view opens and again whenever its page
// is back in front, since the user changes them on Chrome's page, in another tab, and Chrome reports no change.
// Nothing here changes a shortcut.
import { useEffect, useState } from 'react';
import { chromeMessage } from '../requests';
import './settings.css';

/** Chrome's page for changing extensions' shortcuts. An extension page's link to it opens nothing, so a button opens it in a tab. */
const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';
/** F5's commands in its order; descriptions are read synchronously from the manifest so all three rows render immediately without vertical jump. */
const COMMAND_NAMES = ['open-new-tab', 'open-same-tab', 'name-this-page'] as const;

interface ShortcutRow {
  name: string;
  description: string;
  shortcut: string;
}

function initialShortcuts(): ShortcutRow[] {
  const manifestCommands = chrome.runtime.getManifest().commands ?? {};
  return COMMAND_NAMES.map((name) => ({ name, description: manifestCommands[name]?.description ?? name, shortcut: '' }));
}

/** In-popup keyboard shortcuts (G5, P1), shown in Preferences and omitted in FirstRun. */
const IN_POPUP_SHORTCUTS = [
  { description: 'Edit selected mapping', key: 'Ctrl+E' },
  { description: 'Open in the other tab mode', key: 'Shift+Enter' },
  { description: 'Open in a background tab', key: 'Ctrl/⌘+Enter' },
] as const;

interface ShortcutsProps {
  /** Whether to also list the in-popup shortcuts below Chrome's commands (omitted in FirstRun). */
  showInPopup?: boolean;
  /** Called as the button that opens Chrome's page gains and loses the focus. */
  onFocusChange(focused: boolean): void;
  /** Called with why Chrome's page did not open. */
  onMessage(message: string): void;
}

export function Shortcuts({ showInPopup = false, onFocusChange, onMessage }: ShortcutsProps) {
  const [shortcuts, setShortcuts] = useState<ShortcutRow[]>(initialShortcuts);

  // The keys Chrome has assigned now, never the suggested ones, which Chrome may have left unassigned (E6).
  // Chrome answers reads in the order they were made, so the last shows the latest.
  useEffect(() => {
    const read = () =>
      void chrome.commands.getAll().then((all) => {
        const byName = new Map(all.map((command) => [command.name, command]));
        const manifestCommands = chrome.runtime.getManifest().commands ?? {};
        setShortcuts(
          COMMAND_NAMES.map((name) => {
            const live = byName.get(name);
            return { name, description: live?.description || manifestCommands[name]?.description || name, shortcut: live?.shortcut ?? '' };
          }),
        );
      });
    const readIfShown = () => {
      if (document.visibilityState === 'visible') read();
    };
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', readIfShown);
    read();
    return () => {
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', readIfShown);
    };
  }, []);

  const openShortcutsPage = () => {
    chrome.tabs.create({ url: SHORTCUTS_PAGE }).catch((error: unknown) => onMessage(`Chrome's shortcuts page did not open. Chrome said: ${chromeMessage(error)}`));
  };

  const hasUnassigned = shortcuts.some((command) => command.shortcut === '');

  return (
    <>
      <dl className="shortcuts">
        {shortcuts.map((command) => (
          <div key={command.name} className="shortcut">
            <dt>{command.description}</dt>
            <dd className={command.shortcut === '' ? 'shortcut-unset' : undefined}>{command.shortcut || 'No shortcut set'}</dd>
          </div>
        ))}
      </dl>
      {hasUnassigned && <p className="shortcuts-hint">Chrome reserves Alt+Shift+N; + and right-click work without a shortcut.</p>}
      <button type="button" className="settings-button" onClick={openShortcutsPage} onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)}>
        Change shortcuts in Chrome
      </button>
      {showInPopup && (
        <>
          <h3 className="settings-subheading">In the popup</h3>
          <dl className="shortcuts in-popup-shortcuts">
            {IN_POPUP_SHORTCUTS.map((item) => (
              <div key={item.key} className="in-popup-shortcut">
                <dt>{item.description}</dt>
                <dd>{item.key}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </>
  );
}
