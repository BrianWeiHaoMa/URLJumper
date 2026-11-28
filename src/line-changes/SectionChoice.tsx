// The Section choice (G9, G12, P2): headings (and, in the Name form, *End of document*), one option each,
// chosen with the arrow keys or a click. A list rather than a native select, which cuts a long option's text
// (G7), or a radio group, whose unchecked members Tab never reaches; each heading's text wraps and is shown whole.
import { useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { ReadLine } from '../document/grammar';
import { headingName, type Section } from '../document/sections';

export interface SectionOption {
  /** Stable across redraws: `end`, or the heading's first line number. */
  key: string;
  label: string;
  /** True when choosing this option cannot apply (e.g. a row's own section); still focusable/selectable to show why. */
  disabled?: boolean;
}

/** Section labels: comment text, with `(line N)` appended only when another heading shares the same text (P2). */
export function sectionOptionLabels(lines: readonly ReadLine[], sections: readonly Section[]): string[] {
  const names = sections.map((section) => headingName(lines, section.heading));
  const counts = new Map<string, number>();
  for (const text of names) counts.set(text, (counts.get(text) ?? 0) + 1);
  return sections.map((section, index) => ((counts.get(names[index]!) ?? 0) > 1 ? `${names[index]} (line ${section.heading.first})` : names[index]!));
}

interface SectionChoiceProps {
  options: readonly SectionOption[];
  /** The chosen option's index; null when no option is chosen or the chosen heading is no longer in the document. */
  chosen: number | null;
  /** The choice takes no change while a write awaits its reply, keeping its name and the focus (G9, G32). */
  waiting: boolean;
  /** Accessible label for the listbox; defaults to "Section". */
  label?: string;
  /** Index chosen on Enter when `chosen` is null (default 0 for NameForm's *End of document*; null disables fallback). */
  fallbackIndex?: number | null;
  /** Optional `data-control` attribute on the listbox for host footer tracking. */
  control?: string;
  onChoose(index: number): void;
  /** Called when Enter confirms the chosen section. */
  onConfirm?(): void;
  onFocusChange?(focused: boolean): void;
}

export function SectionChoice({
  options,
  chosen,
  waiting,
  label = 'Section',
  fallbackIndex = 0,
  control,
  onChoose,
  onConfirm,
  onFocusChange,
}: SectionChoiceProps) {
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const optionId = (index: number) => `${baseId}-option-${index}`;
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
      const index = chosen !== null && chosen >= 0 && chosen < options.length ? chosen : fallbackIndex;
      if (index !== null && index >= 0 && index < options.length) onChoose(index);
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
      <span className="field-label" id={labelId}>
        {label}
      </span>
      <ul
        className="sections"
        role="listbox"
        tabIndex={0}
        data-control={control}
        aria-labelledby={labelId}
        aria-readonly={waiting}
        aria-activedescendant={chosen === null ? undefined : optionId(chosen)}
        onKeyDown={onKeyDown}
        onFocus={() => onFocusChange?.(true)}
        onBlur={() => onFocusChange?.(false)}
      >
        {options.map((option, index) => (
          <li
            key={option.key}
            id={optionId(index)}
            className="section"
            role="option"
            aria-selected={index === chosen}
            aria-disabled={option.disabled || undefined}
            onClick={() => !waiting && onChoose(index)}
          >
            {option.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
