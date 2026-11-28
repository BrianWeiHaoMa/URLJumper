// The Name form's Section choice (G9, P2): *End of document* and every heading, one option each, chosen with
// the arrow keys or a click. A list rather than a native select, which cuts a long option's text (G7), or a
// radio group, whose unchecked members Tab never reaches; each heading's text wraps and is shown whole.
import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export interface SectionOption {
  /** Stable across redraws: `end`, or the heading's first line number. */
  key: string;
  label: string;
}

interface SectionChoiceProps {
  options: readonly SectionOption[];
  /** The chosen option's index; null when the chosen heading is no longer in the document. */
  chosen: number | null;
  /** The choice takes no change while Save awaits its reply, keeping its name and the focus (G9, G32). */
  waiting: boolean;
  onChoose(index: number): void;
  /** Called when Enter confirms the chosen section and moves focus forward. */
  onConfirm?(): void;
  onFocusChange?(focused: boolean): void;
}

const optionId = (index: number) => `section-${index}`;

export function SectionChoice({ options, chosen, waiting, onChoose, onConfirm, onFocusChange }: SectionChoiceProps) {
  // The option chosen with a key is scrolled into view; nothing scrolls when the form appears.
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (!moved.current || chosen === null) return;
    moved.current = false;
    document.getElementById(optionId(chosen))?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (event.repeat || waiting) return;
      const index = chosen !== null && chosen >= 0 && chosen < options.length ? chosen : 0;
      onChoose(index);
      onConfirm?.();
      return;
    }
    const last = options.length - 1;
    const from = chosen ?? -1;
    const to = { ArrowDown: Math.min(from + 1, last), ArrowUp: Math.max(from - 1, 0), Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (waiting) return;
    moved.current = true;
    onChoose(to);
  };

  return (
    <div className="field">
      <span className="field-label" id="section-label">
        Section
      </span>
      <ul
        className="sections"
        role="listbox"
        tabIndex={0}
        aria-labelledby="section-label"
        aria-readonly={waiting}
        aria-activedescendant={chosen === null ? undefined : optionId(chosen)}
        onKeyDown={onKeyDown}
        onFocus={() => onFocusChange?.(true)}
        onBlur={() => onFocusChange?.(false)}
      >
        {options.map((option, index) => (
          <li key={option.key} id={optionId(index)} className="section" role="option" aria-selected={index === chosen} onClick={() => !waiting && onChoose(index)}>
            {option.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
