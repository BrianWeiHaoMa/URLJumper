// One row of the popup's list: the mapping's name and its URL, or for the argument row the URL filled with
// the argument (G1, G6). An argument alias listed without an argument shows each `%s` marked and a hint
// that Space and text fill it; an address match says so; the Name row offers to name the page with the
// typed text (G1 (f)). A long name or URL is shown from its start and cut with an ellipsis (G7).
import type { MouseEvent, ReactNode } from 'react';
import { argumentPieces, fillArgument, isArgumentAlias } from '../document/argument';
import { rowMatch, type MatchSpan, type SearchRow } from '../document/search';

const ARGUMENT_HINT = 'Space + text → %s';

/** A row that lists a mapping: every row but the Name row. */
export type MappingRow = Exclude<SearchRow, { group: 'name' }>;

export function rowId(index: number): string {
  return `row-${index}`;
}

interface RowProps {
  row: SearchRow;
  /** The current search text, used to mark the first matched substring in the row. */
  typed?: string;
  /** The row's index in the whole list. */
  index: number;
  /** How many rows the whole list holds. */
  count: number;
  selected: boolean;
  /** Whether the pointer is over this row's overlay pencil. */
  pencilHovered?: boolean;
  onClick(event: MouseEvent): void;
  onAuxClick?(event: MouseEvent): void;
}

export function Row({ row, typed, index, count, selected, pencilHovered = false, onClick, onAuxClick }: RowProps) {
  const classes = row.group === 'name' ? 'row' : pencilHovered ? 'row has-pencil pencil-hovered' : 'row has-pencil';
  return (
    <li
      id={rowId(index)}
      // A mapping row's name leaves room for its pencil, drawn over the row from outside the list (RowPencils.tsx).
      className={classes}
      role="option"
      // The Name row's words are three boxes, which a screen reader would read with spaces between.
      aria-label={row.group === 'name' ? nameRowLabel(row.name) : undefined}
      aria-selected={selected}
      aria-posinset={index + 1}
      aria-setsize={count}
      onClick={onClick}
      onAuxClick={onAuxClick}
    >
      {row.group === 'name' ? <NameRowText name={row.name} /> : <MappingRowText row={row} typed={typed} />}
    </li>
  );
}

/** A mapping row's name and URL as the list shows them; also above a row's editor. */
export function MappingRowText({ row, typed }: { row: MappingRow; typed?: string }) {
  const name = row.mapping.name;
  // The list holds an argument row only when its URL can be filled.
  const url = row.group === 'argument' ? fillArgument(row.mapping.url, row.argument)! : row.mapping.url;
  const argument = row.group === 'argument' ? row.argument : undefined;
  const note = row.group === 'note' ? (row.mapping.note ?? undefined) : undefined;
  const hinted = row.group !== 'argument' && isArgumentAlias(row.mapping.url);
  const address = row.group === 'address';
  const match = typed === undefined ? undefined : rowMatch(row, typed);
  const fullNameMatch = match?.field === 'name' && match.span.start === 0 && match.span.end === name.length;
  return (
    <>
      <span className="row-line">
        {/* Its own direction, from its first letter, so a right-to-left name is cut at its end, not its start. */}
        <span className={fullNameMatch ? 'row-name row-match' : 'row-name'} dir="auto">
          {match?.field === 'name' && !fullNameMatch ? highlighted(name, match.span) : name}
        </span>
        {argument !== undefined && (
          <span className="row-argument" dir="auto">
            {`→ ${argument}`}
          </span>
        )}
        {note !== undefined && (
          <span className="row-note" dir="auto">
            {match?.field === 'note' ? highlighted(note, match.span) : note}
          </span>
        )}
        {hinted && <span className="row-tag">{ARGUMENT_HINT}</span>}
        {address && <span className="row-tag">address match</span>}
      </span>
      <span className="row-line">
        <span className="row-url">{renderUrl(url, hinted, match?.field === 'url' ? match.span : undefined)}</span>
      </span>
    </>
  );
}

const nameRowLabel = (name: string) => `Name "${name}" for this page`;

/** *Name "‹name›" for this page*, the typed name cut with an ellipsis when long and the words around it whole. */
function NameRowText({ name }: { name: string }) {
  return (
    <span className="row-line name-row-line">
      <span className="name-row-words">Name "</span>
      {/* Its own direction, as a mapping row's name has, so right-to-left text is cut at its end, not its start. */}
      <span className="name-row-name" dir="auto">
        {name}
      </span>
      <span className="name-row-words">" for this page</span>
    </span>
  );
}

/** `text` with `span` wrapped in `.row-match` (weight/underline only, no background fill). */
function highlighted(text: string, span: MatchSpan): ReactNode {
  return (
    <>
      {text.slice(0, span.start)}
      <span className="row-match">{text.slice(span.start, span.end)}</span>
      {text.slice(span.end)}
    </>
  );
}

/** The URL with each `%s` marked when `hinted` and the first address match marked when `span` is present. */
function renderUrl(url: string, hinted: boolean, span: MatchSpan | undefined): ReactNode {
  if (!hinted) return span ? highlighted(url, span) : url;
  const pieces = argumentPieces(url);
  if (!span) return pieces.flatMap((piece, i) => (i === 0 ? [piece] : [<mark key={i} className="slot">%s</mark>, piece]));

  const nodes: ReactNode[] = [];
  let offset = 0;
  const pushSlice = (text: string, keyPrefix: string) => {
    const end = offset + text.length;
    const hitStart = Math.max(span.start, offset);
    const hitEnd = Math.min(span.end, end);
    if (hitStart < hitEnd) {
      if (hitStart > offset) nodes.push(text.slice(0, hitStart - offset));
      nodes.push(
        <span key={`${keyPrefix}-m`} className="row-match">
          {text.slice(hitStart - offset, hitEnd - offset)}
        </span>,
      );
      if (hitEnd < end) nodes.push(text.slice(hitEnd - offset));
    } else if (text !== '') {
      nodes.push(text);
    }
    offset = end;
  };

  for (let i = 0; i < pieces.length; i++) {
    if (i > 0) {
      const slotStart = offset;
      const slotEnd = offset + 2;
      const hitStart = Math.max(span.start, slotStart);
      const hitEnd = Math.min(span.end, slotEnd);
      nodes.push(
        <mark key={`s-${i}`} className="slot">
          {hitStart < hitEnd ? highlighted('%s', { start: hitStart - slotStart, end: hitEnd - slotStart }) : '%s'}
        </mark>,
      );
      offset = slotEnd;
    }
    pushSlice(pieces[i]!, `p-${i}`);
  }
  return nodes;
}
