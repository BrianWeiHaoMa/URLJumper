// Prompts for unkept-draft exits (when Chrome could not keep the draft or a newer view superseded it before
// *Open in tab*) and for a dirty reused OptionsPage TextView receiving a different popup draft (G18, G19, L2).
import { useEffect, useId, useRef, useState } from 'react';
import { storageFailureText, type StorageFailure } from '../error-messages';

export type UnkeptExitReason = { kind: 'not-kept'; failure: StorageFailure } | { kind: 'superseded' };

interface UnkeptExitQuestionProps {
  reason: UnkeptExitReason;
  onStay(): void;
  onLeave(): void;
  onSayEnter(text: string | null): void;
}

export function UnkeptExitQuestion({ reason, onStay, onLeave, onSayEnter }: UnkeptExitQuestionProps) {
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState<0 | 1 | null>(null);
  const answers = [
    ['Stay', onStay, 'Enter stays in the Text view', 'settings-button settings-button-primary'],
    ['Leave without keeping', onLeave, 'Enter leaves without keeping the unsaved text', 'settings-button settings-button-destructive'],
  ] as const;

  useEffect(() => first.current?.focus(), []);
  const enter = focused === null ? null : answers[focused][2];
  useEffect(() => onSayEnter(enter), [enter, onSayEnter]);
  useEffect(() => () => onSayEnter(null), [onSayEnter]);

  return (
    <section className="switch-question" aria-labelledby={`${id}-heading`}>
      <h2 className="settings-heading" id={`${id}-heading`}>
        Leave without keeping unsaved text?
      </h2>
      <p className="settings-text">
        {reason.kind === 'not-kept'
          ? storageFailureText(
              reason.failure,
              'Chrome did not keep your unsaved text, so leaving loses it.',
              'URLJumper did not get a reply while keeping your unsaved text, so leaving may lose it.',
            )
          : "Another view kept a newer unsaved draft, so opening in a tab will drop this popup's unsaved text."}
      </p>
      <div className="settings-action">
        {answers.map(([label, onAnswer, , className], at) => (
          <button
            key={label}
            ref={at === 0 ? first : undefined}
            type="button"
            className={className}
            onClick={onAnswer}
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

interface TransferConflictQuestionProps {
  onKeepTab(): void;
  onReplace(): void;
  onSayEnter(text: string | null): void;
}

export function TransferConflictQuestion({ onKeepTab, onReplace, onSayEnter }: TransferConflictQuestionProps) {
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState<0 | 1 | null>(null);
  const answers = [
    ["Keep this tab's text", onKeepTab, "Enter keeps this tab's unsaved text", 'settings-button'],
    ['Replace with popup draft', onReplace, "Enter replaces this tab's text with the popup draft", 'settings-button settings-button-destructive'],
  ] as const;

  useEffect(() => first.current?.focus(), []);
  const enter = focused === null ? null : answers[focused][2];
  useEffect(() => onSayEnter(enter), [enter, onSayEnter]);
  useEffect(() => () => onSayEnter(null), [onSayEnter]);

  return (
    <section className="draft-offer" aria-labelledby={`${id}-heading`}>
      <h2 className="settings-heading" id={`${id}-heading`}>
        Replace unsaved text with popup draft?
      </h2>
      <p className="settings-text">This tab already has unsaved text. Keep this tab&apos;s text, or replace it with the draft from the popup?</p>
      <div className="settings-action">
        {answers.map(([label, onAnswer, , className], at) => (
          <button
            key={label}
            ref={at === 0 ? first : undefined}
            type="button"
            className={className}
            onClick={onAnswer}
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
