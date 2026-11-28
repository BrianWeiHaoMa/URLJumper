// The Text view's offer of a kept draft as it opens (G19; In use, "Edit the text"; L2): unsaved text a Text
// view kept, which this view offers back to resume, its text and its base restored, or to discard; or, when
// Import's file waits, asks whether to replace it with the file or keep it. It takes the focus as it is shown,
// and the text area takes no typing until the user answers.
import { useEffect, useId, useRef, useState } from 'react';
import { typedAt, type Draft } from '../draft';
import { storageFailureText, type StorageFailure } from '../error-messages';

interface DraftOfferProps {
  /** The unsaved text asked about, by when it was typed: a kept draft, or the view's own text Import would replace. */
  draft: Pick<Draft, 'time'>;
  /** The name of the file Import read, when it waits on the answer; null for the offer to resume or discard. */
  importing: string | null;
  /** Whether the stored document has changed since the draft was typed against it. */
  changedSince: boolean;
  /** Why discarding the draft failed or could not be confirmed. */
  failure: StorageFailure | null;
  onResume(): void;
  onDiscard(): void;
  onReplace(): void;
  onKeep(): void;
  /** Called with what Enter does on the offer's control that gains the focus, and with null as it loses it. */
  onSayEnter(text: string | null): void;
}

export function DraftOffer({ draft, importing, changedSince, failure, onResume, onDiscard, onReplace, onKeep, onSayEnter }: DraftOfferProps) {
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState<0 | 1 | null>(null);
  const answers =
    importing === null
      ? ([
          ['Resume', onResume, 'Enter resumes the unsaved text', false],
          ['Discard', onDiscard, 'Enter discards the unsaved text', true],
        ] as const)
      : ([
          ['Keep the unsaved text', onKeep, 'Enter keeps the unsaved text and imports nothing', false],
          ['Replace it with the file', onReplace, 'Enter replaces the unsaved text with the file', true],
        ] as const);

  useEffect(() => first.current?.focus(), []);
  const enter = focused === null ? null : answers[focused][2];
  useEffect(() => onSayEnter(enter), [enter, onSayEnter]);
  // Answered or withdrawn, the offer goes, and with it what it said.
  useEffect(() => () => onSayEnter(null), [onSayEnter]);

  return (
    <section className="draft-offer" aria-labelledby={`${id}-heading`}>
      <h2 className="settings-heading" id={`${id}-heading`}>
        Unsaved text kept
      </h2>
      <p className="settings-text">
        {importing === null
          ? `Text typed in a Text view at ${typedAt(draft)} was not saved. Resume it to go on editing it, or discard it.`
          : `Your unsaved text from ${typedAt(draft)} is not saved. Importing ${importing} replaces it.`}
        {changedSince && ' The stored document has changed since it was typed: Save then offers to bring that change in.'}
      </p>
      {failure !== null && (
        <p className="settings-alert" role="alert">
          {storageFailureText(failure, 'Not discarded.', 'URLJumper did not get a reply, so it cannot tell whether the unsaved text was discarded.')}
        </p>
      )}
      <div className="settings-action">
        {answers.map(([label, onAnswer, , destructive], at) => (
          <button
            key={label}
            ref={at === 0 ? first : undefined}
            type="button"
            className={destructive ? 'settings-button settings-button-destructive' : 'settings-button'}
            onClick={onAnswer}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.repeat) event.preventDefault();
            }}
            onFocus={() => setFocused(at as 0 | 1)}
            onBlur={() => setFocused(null)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
