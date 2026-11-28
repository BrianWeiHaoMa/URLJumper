// Search empty state for documents that are not empty/whitespace-only (G30 reserves FirstRun and
// *Load example mappings* strictly for absent or whitespace-only documents) yet hold zero valid mappings:
// comment-only or unreadable-only documents (G7, G30, G32, L2).
interface SearchEmptyStateProps {
  /** Number of unreadable lines in the document, from `readDocument`. */
  unreadableCount: number;
  onNamePage(): void;
  onSettings(): void;
  onFocusChange(control: 'name-page' | 'settings' | null): void;
}

export function SearchEmptyState({ unreadableCount, onNamePage, onSettings, onFocusChange }: SearchEmptyStateProps) {
  const explanation =
    unreadableCount === 0
      ? 'No valid mappings yet. This document only has comments.'
      : `No valid mappings yet. This document has ${unreadableCount === 1 ? '1 unreadable line' : `${unreadableCount} unreadable lines`} you can fix in Settings.`;

  return (
    <div className="search-empty">
      <p className="search-empty-text">{explanation}</p>
      <div className="search-empty-actions">
        <button
          type="button"
          className="search-empty-action search-empty-primary"
          onClick={onNamePage}
          onFocus={() => onFocusChange('name-page')}
          onBlur={() => onFocusChange(null)}
        >
          Name this page
        </button>
        <button
          type="button"
          className="search-empty-action"
          onClick={onSettings}
          onFocus={() => onFocusChange('settings')}
          onBlur={() => onFocusChange(null)}
        >
          Open settings
        </button>
      </div>
    </div>
  );
}
