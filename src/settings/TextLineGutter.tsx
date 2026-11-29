// Scroll-synced line-number gutter beside the unwrapped Text view `<textarea>` (G7, G16, G17, G32, L2, S14).
// Keeps the outer row `overflow: visible` and leaves `.text-view-area`'s own border/padding box untouched so
// stacked marks stay whole (G7). Decorative digits are `aria-hidden="true"` and non-focusable (G32).
import { useLayoutEffect, useRef, type RefObject } from 'react';

export interface TextLineGutterProps {
  textArea: RefObject<HTMLTextAreaElement | null>;
  /** Pre-formatted `\n`-separated line labels (blank continuation rows use a single space to hold 16px height). */
  gutterText: string;
  invalid: boolean;
  readOnly: boolean;
  describedBy: string;
  /** Optional ref populated with a synchronous scroll-offset sync callback for programmatic scroll updates. */
  syncScrollRef?: RefObject<(() => void) | null>;
  onInput(): void;
  onCaretChange(): void;
  onFocus(): void;
  onBlur(): void;
}

function lineCountOf(text: string): number {
  let count = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count++;
  return count;
}

export function TextLineGutter({
  textArea,
  gutterText,
  invalid,
  readOnly,
  describedBy,
  syncScrollRef,
  onInput,
  onCaretChange,
  onFocus,
  onBlur,
}: TextLineGutterProps) {
  const gutterRef = useRef<HTMLTextAreaElement>(null);
  const digits = Math.max(2, String(lineCountOf(gutterText)).length);

  const syncScroll = () => {
    const area = textArea.current;
    const gutter = gutterRef.current;
    if (area === null || gutter === null) return;
    gutter.scrollTop = area.scrollTop;
  };

  useLayoutEffect(() => {
    if (syncScrollRef !== undefined) syncScrollRef.current = syncScroll;
    return () => {
      if (syncScrollRef !== undefined) syncScrollRef.current = null;
    };
  }, [syncScrollRef]);

  useLayoutEffect(() => {
    const area = textArea.current;
    const gutter = gutterRef.current;
    if (area === null || gutter === null) return;
    const syncGeometry = () => {
      const height = area.offsetHeight;
      if (height > 0) gutter.style.height = `${height}px`;
      // Match any horizontal scrollbar height inside the unwrapped textarea (plus a small cushion for fractional
      // zoom rounding) so bottom scroll never clamps short.
      const hScroll = Math.max(0, area.offsetHeight - area.clientHeight - area.clientTop * 2);
      gutter.style.paddingBottom = `${16 + hScroll + 4}px`;
      gutter.scrollTop = area.scrollTop;
    };
    syncGeometry();
    const observer = new ResizeObserver(syncGeometry);
    observer.observe(area);
    return () => observer.disconnect();
  }, [textArea]);

  useLayoutEffect(() => {
    syncScroll();
  }, [gutterText]);

  return (
    <div
      className="text-view-editor"
      onMouseDown={(event) => {
        // Keep clicks on the decorative gutter from focusing `.view` in the popup or placing a caret/selection near the gutter.
        if (event.target !== textArea.current) event.preventDefault();
      }}
    >
      <textarea
        ref={gutterRef}
        className="text-view-gutter"
        style={{ width: `calc(${digits}ch + 17px)` }}
        value={gutterText}
        readOnly
        disabled
        tabIndex={-1}
        aria-hidden="true"
        wrap="off"
        spellCheck={false}
      />
      <textarea
        ref={textArea}
        className="text-view-area"
        aria-label="Document"
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        wrap="off"
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        readOnly={readOnly}
        onInput={onInput}
        onScroll={syncScroll}
        onKeyUp={onCaretChange}
        onClick={onCaretChange}
        onSelect={onCaretChange}
        onFocus={onFocus}
        onBlur={onBlur}
      />
    </div>
  );
}
