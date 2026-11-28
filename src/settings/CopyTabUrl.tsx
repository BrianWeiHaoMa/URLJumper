// *Copy tab URL* (G31; Composition, "Chrome"): in the popup's Text view, its List view's *Add mapping* form, and
// its row editors, the List view's and the one a suggestion opens, alone: the address of the tab the popup was
// opened on, as the host gives it, put on the clipboard inside the user's click or key, which the clipboard
// needs (S14). Without Chrome's grant there is no address (E5), and nothing to copy.
import { useCopyFeedback, type CopyFeedback } from '../line-changes/copy-feedback';
import './settings.css';

interface CopyTabUrlProps {
  /** The opener tab's address; undefined when Chrome granted none. */
  url: string | undefined;
  /** Host-shared copy feedback coordinator so Copy buttons in the active view share one transient "Copied" state. */
  feedback?: CopyFeedback;
  onFocusChange(focused: boolean): void;
}

export function CopyTabUrl({ url, feedback, onFocusChange }: CopyTabUrlProps) {
  const localFeedback = useCopyFeedback();
  const active = feedback ?? localFeedback;
  if (url === undefined) return <p className="settings-text">Copy tab URL: Chrome gave no address for the tab this popup was opened on.</p>;

  return (
    <>
      <button type="button" className="settings-button" onClick={() => active.copy('tab-url', url)} onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)}>
        Copy tab URL
      </button>
      {active.copiedId === 'tab-url' && (
        <span className="copy-status" role="status" data-copied="tab-url">
          Copied
        </span>
      )}
      {active.error?.id === 'tab-url' && (
        <p className="settings-alert" role="alert">
          {active.error.text}
        </p>
      )}
    </>
  );
}
