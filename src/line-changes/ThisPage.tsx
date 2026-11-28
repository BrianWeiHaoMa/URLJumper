// What the page or link is called (G10, G11; How G10): the first mapping in document order whose URL matches
// the address (with bare-origin trailing `/` equated), plus `(+N more)` when additional mappings match, and
// its pencil, which opens that line's editor; in search and in the Name form.
import type { Mapping } from '../document/grammar';
import { Pencil } from './Pencil';
import './this-page.css';

interface ThisPageProps {
  mapping: Mapping;
  /** Additional matching mappings beyond the first in document order (0 when unique). */
  more?: number;
  /** Whether the indicator speaks of the current page or a right-clicked link (G11). */
  subject?: 'page' | 'link';
  /** While true, the pencil waits, as the Name form's actions do while its Save awaits a reply. */
  waiting?: boolean;
  /** Opens the editor of the mapping's line. */
  onEdit(line: number): void;
  onFocusChange(focused: boolean): void;
}

export function ThisPage({ mapping, more = 0, subject = 'page', waiting, onEdit, onFocusChange }: ThisPageProps) {
  const noun = subject === 'link' ? 'link' : 'page';
  const extra = more > 0 ? ` (+${more} more)` : '';
  return (
    <p className="this-page">
      This {noun} is "{mapping.name}"{extra}
      <Pencil name={mapping.name} waiting={waiting} onEdit={() => onEdit(mapping.line)} onFocusChange={onFocusChange} />
    </p>
  );
}
