// The first-run state (In use, "First run"; G30): while the document is absent or holds only whitespace, the
// popup shows it in place of search: *Name this page*, selected so Enter starts it, *Load example mappings*,
// which has the worker store F11's example document, and the shortcuts as Chrome reports them now, with the
// way to Chrome's page for changing them (E6). Its header has the gear to settings, never focused first. Below
// the header, after an update from 1.x, the notice of what is new (G25). A footer says what Enter does.
import { useState, type ReactNode, type RefObject } from 'react';
import { useEscape } from '../escape';
import { Shortcuts } from '../settings/Shortcuts';
import { useFitToViewport } from './fit-to-viewport';
import { SettingsGear } from './PopupSettings';
import { footerWithNotice } from './upgrade-notice';
import { UpgradeNotice, type Notice } from './UpgradeNotice';
import './first-run.css';

interface FirstRunProps {
  /** Whether the popup knows the page it names yet, so that *Name this page* opens the form. */
  ready: boolean;
  /** Whether *Load example mappings* awaits the worker's reply (coordinated at `Popup` lifetime). */
  loading: boolean;
  /** The last change's confirmation, with its Undo, while it lives. */
  confirmation: ReactNode;
  /** What Enter does while the confirmation's Undo has the focus; undefined while it does not. */
  undoFooter: string | undefined;
  /** Why the last attempt did nothing, until the next. */
  message: string | null;
  /** The notice of what is new, while it shows. */
  notice: Notice;
  /** The *Name this page* button, which the popup focuses when nothing else has the focus. */
  namePage: RefObject<HTMLButtonElement | null>;
  onNamePage(): void;
  onLoadExample(): void;
  onSettings(): void;
  onMessage(message: string | null): void;
}

export function FirstRun({ ready, loading, confirmation, undoFooter, message, notice, namePage, onNamePage, onLoadExample, onSettings, onMessage }: FirstRunProps) {
  const layout = useFitToViewport();
  const [focused, setFocused] = useState<'settings' | 'load' | 'shortcuts' | null>(null);
  useEscape(() => loading);

  const footer =
    undoFooter ??
    (focused === 'shortcuts'
      ? "Enter opens Chrome's shortcuts page"
      : loading
        ? 'Loading · Enter does nothing until it is stored'
        : focused === 'load'
          ? 'Enter loads the example mappings'
          : focused === 'settings'
            ? 'Enter opens settings'
            : ready
              ? 'Enter opens the Name form'
              : 'Enter does nothing until the popup is ready');

  return (
    <main className="popup" ref={layout.root}>
      <header className="form-header">
        <h1 className="form-title">No mappings yet</h1>
        <SettingsGear disabled={loading} onClick={onSettings} onFocusChange={(on) => setFocused(on ? 'settings' : null)} />
      </header>
      <UpgradeNotice notice={notice} start={namePage} />
      <div className="view" ref={layout.view} role="region" aria-label="Getting started">
        <div className="view-content" ref={layout.content}>
          {message !== null && (
            <p className="message" role="alert">
              {message}
            </p>
          )}
          <p className="first-run-intro">Give the page you are on a name to open it by, or load example mappings to see how they are written.</p>
          <div className="first-run-actions">
            <button
              ref={namePage}
              type="button"
              className="first-run-action name-first"
              aria-disabled={loading}
              onClick={onNamePage}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat) event.preventDefault();
              }}
            >
              Name this page
            </button>
            <button
              type="button"
              className="first-run-action"
              aria-disabled={loading}
              onClick={onLoadExample}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.repeat) event.preventDefault();
              }}
              onFocus={() => setFocused('load')}
              onBlur={() => setFocused(null)}
            >
              Load example mappings
            </button>
          </div>
          <p className="first-run-tip">
            Tip: type <kbd className="keyword">{chrome.runtime.getManifest().omnibox?.keyword ?? 'uj'}</kbd> and a space in Chrome&apos;s address bar to jump without the popup.
          </p>
          <h2 className="first-run-heading">Shortcuts</h2>
          <div className="first-run-shortcuts">
            <Shortcuts onFocusChange={(on) => setFocused(on ? 'shortcuts' : null)} onMessage={onMessage} />
          </div>
        </div>
      </div>
      {confirmation && <div className="popup-confirmation">{confirmation}</div>}
      <footer className="footer">{footerWithNotice(footer, notice)}</footer>
    </main>
  );
}
