// The row editor's rules (G12, G13, G14, G31, L2), pure, for `RowEditor.tsx`: the fields a line fills, what
// Save would write and what stops it, what became of a line a change found stale, the line *Open in text*
// names, the destination *Copy link* copies, what Enter does on a move or on a change to a line changed since,
// and what a refused move says. Every rule about the document's text they rest on is the document module's (R2).
import { anchorAt, findAnchor, type Anchor } from '../document/anchor';
import { fillArgument } from '../document/argument';
import { mappingOfLine, readDocument, type Mapping } from '../document/grammar';
import { insertionPoint } from '../document/insertion';
import { moveMapping, moveMappingToSection, type Immovable, type MoveDirection, type MoveOffer } from '../document/moving';
import { rewriteChecks } from '../document/rewriting';
import type { HeadingIdentity } from '../document/sections';
import { checkMapping, holderOfName, type FieldProblem, type MappingFields } from '../document/validation';
import { fieldProblemText } from './field-problems';
import { copySays, type FieldName } from './copy-feedback';

/** The fields an editor opened on the line whose exact text is `text` starts with: its name, URL, and note, empty for none. */
export function lineFields(text: string): MappingFields {
  const mapping = mappingOfLine(text);
  return { name: mapping?.name ?? '', url: mapping?.url ?? '', note: mapping?.note ?? '' };
}

/**
 * What Save of `fields` would write: over the line `anchor` names, or, with no anchor, a new line at the end
 * of the document (G9). `line` is the line it would be; `problem` and `takenBy` what stops it, as the worker
 * checks them against `document`, the stored document as last read, both at once (G8). `stale` says the
 * document as last read no longer holds the anchor, where nothing stops Save and the worker says so.
 */
export interface SaveCheck {
  line: number;
  problem: FieldProblem | null;
  takenBy: Mapping | null;
  stale: boolean;
}

export function saveCheck(document: string, anchor: Anchor | null, fields: MappingFields): SaveCheck {
  if (anchor === null) {
    const { lines, mappings } = readDocument(document);
    return { line: insertionPoint(lines, null).after + 1, ...checkMapping(fields, mappings), stale: false };
  }
  const checks = rewriteChecks(document, anchor, fields);
  if (checks.kind === 'stale') return { line: anchor.line, ...checkMapping(fields, []), stale: true };
  return { line: checks.line, problem: checks.problem, takenBy: checks.takenBy, stale: false };
}

/**
 * What became of the line an editor loaded as `loaded`, by `document`, the stored document a change was
 * refused against (G13): `changed`, anchored on the mapping line that now has the name it loaded, as names
 * compare, as that line now stands; else `gone`, never the line now at the old number.
 */
export type Became = { kind: 'changed'; now: Anchor } | { kind: 'gone' };

export function whatBecameOf(document: string, loaded: Anchor): Became {
  const name = mappingOfLine(loaded.text)?.name;
  const holder = name === undefined ? undefined : holderOfName(readDocument(document).mappings, name);
  const now = holder === undefined ? undefined : anchorAt(document, holder.line);
  return now === undefined ? { kind: 'gone' } : { kind: 'changed', now };
}

/** The line *Open in text* names: where the anchored line stands in `document` as last read, found again by its exact text, or undefined when the line is no longer there. */
export function textViewLine(document: string, anchor: Anchor): number | undefined {
  return findAnchor(readDocument(document).lines, anchor.line, anchor.text);
}

/**
 * The destination *Copy link* copies (G31): the URL opening the row navigates to, from the anchored line as
 * loaded, never from values typed and not saved: for the argument row, filled with its argument; for any
 * other, with every `%s` removed (F9, G6). Undefined when that is longer than Chrome opens (E7).
 */
export function destination(text: string, argument: string | null): string | undefined {
  const url = mappingOfLine(text)?.url;
  return url === undefined ? undefined : fillArgument(url, argument ?? '');
}

/**
 * What Enter does on *Move up* or *Move down* (L2), by what the move would come to on the document as last
 * read (`offer`), the line standing as line `line`: where it would go; for a line changed or gone since, the
 * attempt, which the worker refuses unless the line stands again as loaded; or nothing, and why. Like every
 * footer it holds no name.
 */
export function moveFooter(direction: MoveDirection, offer: MoveOffer, line: number): string {
  if (offer.kind === 'applied') return `Enter moves line ${offer.from} ${direction} to line ${offer.line}`;
  if (offer.kind === 'stale') return attemptFooter(`move line ${line} ${direction}`);
  return `Enter does nothing · ${whyImmovable(direction, offer, line)}`;
}

/**
 * What Enter does on a change (`save line N`, `delete line N`, `move line N up`) to a line the document as last
 * read shows changed or gone since the editor loaded it (L2): it sends the change, which the worker refuses
 * unless the line stands again as loaded (G13).
 */
export function attemptFooter(change: string): string {
  return `Enter tries to ${change} · the line has changed`;
}

/** What Enter does on the section-move picker or button (L2). */
export function sectionMoveFooter(offer: MoveOffer | null, line: number, headingMissing: boolean): string {
  if (offer === null) return 'Enter does nothing · choose a section';
  if (offer.kind === 'applied') return `Enter moves line ${offer.from} to line ${offer.line}`;
  if (offer.kind === 'stale') {
    return headingMissing ? `Enter tries to move line ${line} · the section heading is no longer there` : attemptFooter(`move line ${line}`);
  }
  return `Enter does nothing · ${whySectionImmovable(offer, line)}`;
}

/** What a move the worker refused as immovable says (G13, G21), by `document`, the stored document it refused on: nothing was stored, and why. */
export function notMovedText(document: string, anchor: Anchor, direction: MoveDirection): string {
  const refused = moveMapping(document, anchor, direction);
  const line = textViewLine(document, anchor) ?? anchor.line;
  return refused.kind === 'immovable' ? `Not moved: ${whyImmovable(direction, refused, line)} now, and nothing was stored.` : 'Not moved: nothing was stored.';
}

/** What a section move the worker refused as immovable says (G13, G21), by `document`, the stored document it refused on. */
export function notMovedToSectionText(document: string, anchor: Anchor, heading: HeadingIdentity): string {
  const refused = moveMappingToSection(document, anchor, heading);
  const line = textViewLine(document, anchor) ?? anchor.line;
  return refused.kind === 'immovable' ? `Not moved: ${whySectionImmovable(refused, line)} now, and nothing was stored.` : 'Not moved: nothing was stored.';
}

/** Why the line, standing as line `line`, cannot move that way (G12): no mapping lies beyond it, or a line with its name is in the way. */
export function whyImmovable(direction: MoveDirection, { passing }: Immovable, line: number): string {
  if (passing === null) return `line ${line} is the ${direction === 'up' ? 'first' : 'last'} mapping`;
  return `line ${passing}, which has this name, is in the way`;
}

/** Why the line, standing as line `line`, cannot move to the chosen section (G12): already there, or a line with its name is in the way. */
function whySectionImmovable({ passing }: Immovable, line: number): string {
  if (passing === null) return `line ${line} is already in this section`;
  return `line ${passing}, which has this name, is in the way`;
}

/** The specific action currently awaiting its worker reply, so its button and footer reflect its pending state. */
export type Pending = 'save' | 'delete' | 'move-up' | 'move-down' | 'move-section';

/** The editor's controls, by which the footer says what Enter does. */
export type EditorControl =
  | 'field'
  | `copy-${FieldName}`
  | 'save'
  | 'delete'
  | 'copy'
  | 'move-up'
  | 'move-down'
  | 'section-choice'
  | 'move-section'
  | 'open'
  | 'cancel'
  | 'edit-again'
  | 'edit-instead';

export interface EditorFooterState {
  busy: Pending | null;
  stale: { became: Became } | null;
  anchor: Anchor | null;
  check: SaveCheck;
  /** The line *Open in text* names; undefined when no anchor or the line is stale/gone. */
  textLine: number | undefined;
  fields: MappingFields;
  moves: Record<MoveDirection, MoveOffer> | null;
  sectionState: { offer: MoveOffer | null; headingMissing: boolean } | null;
  cancelSays: string;
  filledLink: boolean;
}

/** What Enter does with the focus on `focused` (L2); like every footer it holds no name or URL, which can be as long as the document. */
export function editorFooter(
  focused: EditorControl | null,
  { busy, stale, anchor, check, textLine, fields, moves, sectionState, cancelSays, filledLink }: EditorFooterState,
): string {
  if (busy === 'save') return 'Saving · Enter does nothing until it is stored';
  if (busy === 'delete') return 'Deleting · Enter does nothing until it is stored';
  if (busy !== null) return 'Moving · Enter does nothing until it is stored';
  switch (focused) {
    case null:
      return 'Enter does nothing';
    case 'cancel':
      return cancelSays;
    case 'copy':
      return filledLink ? 'Enter copies the filled link' : 'Enter copies the link';
    case 'copy-name':
    case 'copy-url':
    case 'copy-note': {
      const field = focused.slice('copy-'.length) as FieldName;
      return copySays(field, fields[field] === '');
    }
    case 'open':
      if (stale !== null) return 'Enter does nothing · Edit again first';
      if (textLine === undefined) return 'Enter does nothing · the line has changed';
      return `Enter opens the Text view in a tab at line ${textLine}`;
    case 'edit-instead':
      return `Enter edits line ${check.takenBy?.line ?? ''} instead`;
    case 'edit-again':
      return stale?.became.kind === 'changed' ? `Enter edits line ${stale.became.now.line} as it is now, keeping your values` : 'Enter edits again, to save your values as a new line';
    case 'delete':
      if (stale !== null) return 'Enter does nothing · Edit again first';
      return check.stale ? attemptFooter(`delete line ${check.line}`) : `Enter deletes line ${check.line}`;
    case 'move-up':
    case 'move-down': {
      const direction = focused === 'move-up' ? 'up' : 'down';
      return stale !== null || moves === null ? 'Enter does nothing · Edit again first' : moveFooter(direction, moves[direction], check.line);
    }
    case 'section-choice':
    case 'move-section':
      if (stale !== null || sectionState === null) return 'Enter does nothing · Edit again first';
      return sectionMoveFooter(sectionState.offer, check.line, sectionState.headingMissing);
  }
  if (stale !== null) return 'Enter does nothing · Edit again first';
  if (check.takenBy !== null) return `Enter does nothing · Line ${check.takenBy.line} already has this name.`;
  if (check.problem !== null) return `Enter does nothing · ${fieldProblemText(check.problem, check.line, fields.url)}`;
  if (anchor === null) return `Enter saves it as line ${check.line}`;
  return check.stale ? attemptFooter(`save line ${check.line}`) : `Enter saves line ${check.line}`;
}
