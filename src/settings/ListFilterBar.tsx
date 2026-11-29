// Sticky filter and section-jump bar for the List view (F14, G4, G7, G15, G16, G32, L2, P2, R4, R7):
// filters by name, URL, note, unreadable raw text, or 1-based line number; offers an "N unreadable" toggle
// pill whenever unreadable lines exist; and jumps to any section heading cleanly below sticky headers.
import { useLayoutEffect, useRef } from 'react';
import { sectionLabel, type ListSection } from './list-filter';
import { syncOptionsScrollClearance } from './list-scroll';

export type ListFilterFocus = 'filter-input' | 'filter-clear' | 'filter-unreadable' | 'filter-section';

export interface ListFilterBarProps {
  query: string;
  unreadableOnly: boolean;
  unreadableCount: number;
  sections: readonly ListSection[];
  matchedRows: number;
  totalRows: number;
  filtering: boolean;
  editing: boolean;
  onQueryChange(query: string): void;
  onClear(): void;
  onToggleUnreadable(): void;
  onJumpToSection(section: ListSection): void;
  onFocusControl(control: ListFilterFocus | null): void;
}

export function ListFilterBar({
  query,
  unreadableOnly,
  unreadableCount,
  sections,
  matchedRows,
  totalRows,
  filtering,
  editing,
  onQueryChange,
  onClear,
  onToggleUnreadable,
  onJumpToSection,
  onFocusControl,
}: ListFilterBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar === null) return;
    const popupView = bar.closest<HTMLElement>('.popup .view');
    if (popupView !== null) {
      const syncPopup = () => {
        const sticky = getComputedStyle(bar).position === 'sticky';
        popupView.style.scrollPaddingTop = sticky ? `${Math.ceil(bar.getBoundingClientRect().height) + 8}px` : '';
      };
      syncPopup();
      const observer = new ResizeObserver(syncPopup);
      observer.observe(bar);
      window.addEventListener('resize', syncPopup);
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', syncPopup);
        popupView.style.scrollPaddingTop = '';
      };
    }

    syncOptionsScrollClearance();
    const observer = new ResizeObserver(() => syncOptionsScrollClearance());
    observer.observe(bar);
    return () => {
      observer.disconnect();
      bar.style.top = '';
      syncOptionsScrollClearance(bar);
    };
  }, [editing]);

  const handleClear = () => {
    onClear();
    inputRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className="list-filter-bar" ref={barRef} role="search" aria-label="Filter list">
      <input
        ref={inputRef}
        type="text"
        className="list-filter-input"
        aria-label="Filter list"
        placeholder="Filter by name, URL, note, or line…"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onFocus={() => onFocusControl('filter-input')}
        onBlur={() => onFocusControl(null)}
      />
      {query !== '' && (
        <button
          type="button"
          className="settings-button list-filter-clear"
          onClick={handleClear}
          onFocus={() => onFocusControl('filter-clear')}
          onBlur={() => onFocusControl(null)}
        >
          Clear
        </button>
      )}
      {unreadableCount > 0 && (
        <button
          type="button"
          className="list-filter-pill"
          aria-pressed={unreadableOnly}
          onClick={onToggleUnreadable}
          onFocus={() => onFocusControl('filter-unreadable')}
          onBlur={() => onFocusControl(null)}
        >
          {unreadableCount} unreadable
        </button>
      )}
      {sections.length > 0 && (
        // The chevron is the wrapper's, drawn beside the select rather than as its background, so the select's
        // background stays one color the contrast check can read.
        <span className="list-section-jump-wrap">
          <select
            className="list-section-jump"
            aria-label="Jump to section"
            value=""
            onChange={(event) => {
              const chosen = sections.find((section) => section.key === event.target.value);
              if (chosen !== undefined) onJumpToSection(chosen);
            }}
            onFocus={() => onFocusControl('filter-section')}
            onBlur={() => onFocusControl(null)}
          >
            <option value="">Jump to section…</option>
            {sections.map((section) => (
              <option key={section.key} value={section.key}>
                {sectionLabel(section)}
              </option>
            ))}
          </select>
        </span>
      )}
      {filtering && (
        <span className="list-filter-count" aria-live="polite">
          {matchedRows} of {totalRows}
        </span>
      )}
    </div>
  );
}
