// The popup's row editor (In use, "Edit from a suggestion"; G7, G25, L2; Composition, "Popup"): one line's
// editor as a view of its own, taking the popup's list while it is open: above, the row's name and URL as the
// list showed them; below the header, after an update from 1.x, the notice of what is new (G25); the editor
// scrolling between header and footer (G7), with *Copy tab URL* above its fields (G31); and a footer that says
// what Enter does where the focus is. It gives the editor what the popup has: the document as last read, and
// *Open in text* as a new tab on the options page's Text view at the line (Composition, "Settings views").
import { useRef, useState } from 'react';
import type { Anchor } from '../document/anchor';
import { fillArgument, isArgumentAlias } from '../document/argument';
import { mappingOfLine, type Mapping } from '../document/grammar';
import { useCopyFeedback } from '../line-changes/copy-feedback';
import type { Outcome } from '../line-changes/outcomes';
import { textViewLine } from '../line-changes/row-editor';
import { RowEditor } from '../line-changes/RowEditor';
import { COPY_TAB_URL_SAYS } from '../settings/copy-tab-url';
import { CopyTabUrl } from '../settings/CopyTabUrl';
import { openOptionsTab } from '../settings/open-options-tab';
import { settingsFragment } from '../settings/settings-view';
import { readMappings } from '../stored-document';
import { useFitToViewport } from './fit-to-viewport';
import { MappingRowText, type MappingRow } from './Row';
import { footerWithNotice } from './upgrade-notice';
import { UpgradeNotice, type Notice } from './UpgradeNotice';

interface PopupRowEditorProps {
  /** The stored document as last read. */
  document: string;
  /** The line as the read the popup showed held it when the editor opened. */
  anchor: Anchor;
  /** The argument row's argument when opened from it, else null. */
  argument: string | null;
  /** The address of the tab the popup was opened on, which *Copy tab URL* copies; undefined when Chrome granted none. */
  tabUrl: string | undefined;
  /** The popup's window and active tab, captured as the popup opened, for same-window *Open in text* reuse. */
  windowId: number | undefined;
  tabId: number | undefined;
  /** The notice of what is new, while it shows. */
  notice: Notice;
  /** Whether Cancel/Back returns to an in-progress Name form instead of Search. */
  returnsToNameForm?: boolean;
  onStored(outcome: Outcome): void;
  onEditInstead(anchor: Anchor): void;
  onBack(): void;
  onUnchanged(): void;
}

export function PopupRowEditor({ document, anchor, argument, tabUrl, windowId, tabId, notice, returnsToNameForm = false, onStored, onEditInstead, onBack, onUnchanged }: PopupRowEditorProps) {
  const layout = useFitToViewport();
  const nameField = useRef<HTMLInputElement>(null);
  const copyFeedback = useCopyFeedback();
  const [enterSays, setEnterSays] = useState('Enter does nothing');
  const [copyFocused, setCopyFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backFocused, setBackFocused] = useState(false);
  const [currentAnchor, setCurrentAnchor] = useState<Anchor | null>(anchor);
  const [loadedAnchor, setLoadedAnchor] = useState(anchor);
  if (loadedAnchor.line !== anchor.line || loadedAnchor.text !== anchor.text) {
    setLoadedAnchor(anchor);
    setCurrentAnchor(anchor);
  }
  const openingInText = useRef(false);
  const currentMapping = currentAnchor === null ? undefined : mappingOfLine(currentAnchor.text);
  const activeArgument =
    argument !== null && currentMapping !== undefined && isArgumentAlias(currentMapping.url) && fillArgument(currentMapping.url, argument) !== undefined
      ? argument
      : null;
  const row = currentMapping === undefined ? undefined : listedRow(currentMapping, activeArgument);
  const backSays = returnsToNameForm ? 'Enter returns to the Name form, storing nothing' : 'Enter closes the editor, storing nothing';
  const openInText = async (line: number): Promise<void> => {
    if (openingInText.current || currentAnchor === null) return;
    openingInText.current = true;
    try {
      // Re-read storage before navigating so a concurrent edit or deletion before storage.onChanged never opens an unrelated line.
      const latest = readMappings((await chrome.storage.local.get('mappings')).mappings);
      const liveLine = textViewLine(latest, currentAnchor);
      if (liveLine === undefined) return;
      await openOptionsTab(settingsFragment('text', liveLine ?? line), { windowId, activeTabId: tabId });
      window.close();
    } finally {
      openingInText.current = false;
    }
  };

  return (
    <main className="popup" ref={layout.root}>
      <header className="editor-header">
        <div className="editor-header-top">
          <button
            type="button"
            className="header-back"
            aria-disabled={busy}
            onClick={() => !busy && onBack()}
            onFocus={() => setBackFocused(true)}
            onBlur={() => setBackFocused(false)}
          >
            Back
          </button>
          <h1 className="form-title">{currentAnchor === null ? 'New mapping' : 'Edit mapping'}</h1>
        </div>
        {row !== undefined && (
          <div className="editor-header-row">
            <MappingRowText row={row} />
          </div>
        )}
      </header>
      <UpgradeNotice notice={notice} start={nameField} />
      <div className="view" ref={layout.view} role="region" aria-label="Row editor">
        <div className="view-content" ref={layout.content}>
          {/* Above the fields, as in the List view's editor, for a URL to paste over the line's own. */}
          <div className="settings-action editor-copy">
            <CopyTabUrl url={tabUrl} feedback={copyFeedback} onFocusChange={setCopyFocused} />
          </div>
          <RowEditor
            document={document}
            anchor={anchor}
            copyLink={{ argument: activeArgument }}
            start={nameField}
            openInText={openInText}
            onStored={onStored}
            onEditInstead={onEditInstead}
            onBack={onBack}
            onUnchanged={onUnchanged}
            cancelSays={backSays}
            copyFeedback={copyFeedback}
            onBusy={setBusy}
            onAnchorChange={setCurrentAnchor}
            sayWhatEnterDoes={setEnterSays}
          />
        </div>
      </div>
      <footer className="footer">{footerWithNotice(backFocused && !busy ? backSays : copyFocused ? COPY_TAB_URL_SAYS : enterSays, notice)}</footer>
    </main>
  );
}

/** The row as the list showed it: the argument row with its argument, else the line's mapping. */
function listedRow(mapping: Mapping, argument: string | null): MappingRow {
  return argument === null ? { group: 'all', mapping } : { group: 'argument', mapping, argument };
}
