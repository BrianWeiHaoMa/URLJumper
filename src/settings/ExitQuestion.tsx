// Prompts for unkept-draft exits (when Chrome could not keep the draft or a newer view superseded it before
// *Open in tab*) and for a dirty reused OptionsPage TextView receiving a different popup draft (G18, G19, L2).
import { useEffect, useId, useRef, useState } from 'react';
import { storageFailureText, type StorageFailure } from '../error-messages';
import type { UnkeptExitReason } from './text-prompts';

export type { UnkeptExitReason };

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
    <section className="text-callout switch-question" aria-labelledby={`${id}-heading`}>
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
  replacing?: boolean;
  failure?: StorageFailure | null;
  onKeepTab(): void;
  onReplace(): void;
  onSayEnter(text: string | null): void;
}

export function TransferConflictQuestion({
  replacing = false,
  failure = null,
  onKeepTab,
  onReplace,
  onSayEnter,
}: TransferConflictQuestionProps) {
  const id = useId();
  const first = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState<0 | 1 | null>(null);
  const answers = [
    [
      "Keep this tab's text",
      onKeepTab,
      replacing ? 'Replacing · Enter does nothing until it finishes' : "Enter keeps this tab's unsaved text",
      'settings-button',
    ],
    [
      replacing ? 'Replacing…' : 'Replace with popup draft',
      onReplace,
      replacing ? 'Replacing · Enter does nothing until it finishes' : "Enter replaces this tab's text with the popup draft",
      'settings-button settings-button-destructive',
    ],
  ] as const;

  useEffect(() => first.current?.focus(), []);
  const enter = focused === null ? null : answers[focused][2];
  useEffect(() => onSayEnter(enter), [enter, onSayEnter]);
  useEffect(() => () => onSayEnter(null), [onSayEnter]);

  return (
    <section className="text-callout draft-offer" aria-labelledby={`${id}-heading`}>
      <h2 className="settings-heading" id={`${id}-heading`}>
        Replace unsaved text with popup draft?
      </h2>
      <p className="settings-text">This tab already has unsaved text. Keep this tab&apos;s text, or replace it with the draft from the popup?</p>
      {failure !== null && (
        <p className="settings-alert" role="alert">
          {storageFailureText(
            failure,
            'Could not read the popup draft.',
            'URLJumper did not get a reply while reading the popup draft.',
          )}
        </p>
      )}
      <div className="settings-action">
        {answers.map(([label, onAnswer, , className], at) => (
          <button
            key={at}
            ref={at === 0 ? first : undefined}
            type="button"
            className={className}
            aria-disabled={replacing}
            onClick={() => {
              if (!replacing) onAnswer();
            }}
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
