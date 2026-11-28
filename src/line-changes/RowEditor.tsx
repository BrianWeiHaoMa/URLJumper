// The row editor (In use, "Edit from a suggestion" and "Edit the list"; G12, G13, G14, G21, G31, L2): name,
// URL, and note fields filled from one mapping line as loaded, each with a copy button at its right that copies
// the field's value as it stands (G31), with *Save*, which rewrites that line alone, *Delete*, which removes it
// at once and asks nothing, *Copy link* where the host offers it, *Move up*, *Move down*, and *Move to section*
// where the host offers them, *Open in text* where the host offers it, and *Cancel*, which stores nothing. The
// line is the anchor from the read the editor was opened on, which no later read moves: a change the worker
// finds stale stores nothing, and the editor says what became of the line and offers *Edit again*, which
// anchors on the line as it now stands, keeping the typed values, or, the line gone, saves them as a new line
// at the end (G9). Only the host moves it otherwise, keeping the editor open on the line a move left. Its
// checks come from the document module against the document as last read, so a Save that keeps its name is
// never blocked as taken, a taken name is named, with the offer to edit that line instead, beside any other
// problem (G8), and a move the document does not admit is offered disabled, saying why (G12). While a change
// awaits its reply the fields take no typing and every action waits, so the reply lands on the editor that sent
// it (G21). It never reads storage, closes its host, or shows a confirmation: a stored change's outcome goes to
// the host. It writes only through the worker's requests (R1); no key deletes or moves a line (P1).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { anchorAt, findAnchor, type Anchor } from '../document/anchor';
import { mappingOfLine, readDocument } from '../document/grammar';
import { movesAdmitted, sectionMoveAdmitted, type MoveDirection, type MoveOffer } from '../document/moving';
import { findSection, namedSections, sectionContaining, type HeadingIdentity } from '../document/sections';
import type { MappingFields } from '../document/validation';
import { useEscape } from '../escape';
import { chromeMessage, send, type InsertReply } from '../requests';
import { fieldProblemText, refusedValuesText } from './field-problems';
import { copyField, copySays, copyText, MappingFieldsGroup, type FieldName, type Said } from './MappingField';
import { insertedOutcome, movedOutcome, removedOutcome, rewrittenOutcome, type Outcome } from './outcomes';
import {
  attemptFooter,
  destination,
  lineFields,
  moveFooter,
  notMovedText,
  notMovedToSectionText,
  saveCheck,
  sectionMoveFooter,
  textViewLine,
  whatBecameOf,
  type Became,
  type SaveCheck,
} from './row-editor';
import { EditorButtons, EditorMessages, SectionMove, type Change, type EditorActions, type Stale } from './RowEditorControls';
import { sectionOptionLabels, type SectionOption } from './SectionChoice';
import './line-form.css';
import './row-editor.css';

export interface RowEditorProps {
  /** The stored document as last read, given again after every read. */
  document: string;
  /** The line as loaded: its number and exact text from the read the editor was opened on; given anew by a host that keeps the editor open on the line a move left, which the editor then edits. */
  anchor: Anchor;
  /** *Copy link*, offered only when given, with the argument of the row it was opened from: the argument row's, else null, which fills the URL it copies. */
  copyLink?: { argument: string | null };
  /** The name field, where the editor starts, which a host gives the focus as the notice of what is new does. */
  start: RefObject<HTMLInputElement | null>;
  /** Opens the Text view on line N, the host's way; *Open in text* is offered only when it is given. A rejection is said in the editor. */
  openInText?(line: number): Promise<void>;
  /** Whether *Move up*, *Move down*, and *Move to section* are offered. */
  offersMoves?: boolean;
  /** A change stored: the host confirms the outcome and closes the editor, or, after a move, keeps it open on the line, which the editor is then ready to change again. */
  onStored(outcome: Outcome): void;
  /** *Edit "‹name›" instead*: the host opens the editor on that line, its anchor from the document the editor last rendered. */
  onEditInstead(anchor: Anchor): void;
  /** *Cancel*: the host closes the editor, nothing stored. */
  onBack(): void;
  /** Called with what Enter does where the focus is in the editor, whenever that changes (L2). */
  sayWhatEnterDoes(text: string): void;
  /** Called with true as a change is sent and with false as its reply lands, so a host can hold its other edits meanwhile (G21). */
  onBusy?(busy: boolean): void;
}

/** The editor's controls, by which the footer says what Enter does. */
type Control =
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

export function RowEditor({ document: stored, anchor: loaded, copyLink, start, openInText, offersMoves, onStored, onEditInstead, onBack, sayWhatEnterDoes, onBusy }: RowEditorProps) {
  const baseId = useId();
  const problemId = `${baseId}-problem`;
  const takenId = `${baseId}-taken`;
  const [pickedHeading, setPickedHeading] = useState<HeadingIdentity | null>(null);
  const [anchor, setAnchor] = useAnchor(loaded, () => setPickedHeading(null));
  const [fields, setFields] = useState<MappingFields>(() => lineFields(loaded.text));
  const [focused, setFocused] = useState<Control | null>(null);
  const check = useMemo(() => saveCheck(stored, anchor, fields), [stored, anchor, fields]);
  const textLine = useMemo(() => (anchor === null ? undefined : textViewLine(stored, anchor)), [stored, anchor]);
  // Once per read of the document, which can be ten thousand lines.
  const moves = useMemo(() => (offersMoves && anchor !== null ? movesAdmitted(stored, anchor) : null), [offersMoves, stored, anchor]);
  const sectionState = useMemo(() => {
    if (!offersMoves || anchor === null) return null;
    const { lines } = readDocument(stored);
    const sections = namedSections(lines);
    if (sections.length === 0) return null;
    const labels = sectionOptionLabels(lines, sections);
    const foundLine = findAnchor(lines, anchor.line, anchor.text);
    const currentIndex = foundLine === undefined ? -1 : sectionContaining(sections, foundLine);
    const options: SectionOption[] = sections.map((section, index) => ({
      key: `${section.heading.first}`,
      label: labels[index]!,
      disabled: index === currentIndex,
    }));
    const pickedSection = pickedHeading === null ? undefined : findSection(lines, pickedHeading);
    const chosenIndex =
      pickedHeading === null
        ? currentIndex === -1
          ? null
          : currentIndex
        : pickedSection === undefined
          ? null
          : sections.findIndex((section) => section.heading.first === pickedSection.heading.first);
    const headingMissing = pickedHeading !== null && pickedSection === undefined;
    const target = pickedHeading ?? (currentIndex === -1 ? null : sections[currentIndex]!.identity);
    const offer = target === null ? null : sectionMoveAdmitted(stored, anchor, target);
    return { sections, options, chosenIndex, headingMissing, offer };
  }, [offersMoves, stored, anchor, pickedHeading]);
  const writes = useWrites(onStored, onBack, onBusy);
  const { busy, stale, said, setSaid } = writes;

  const actions: EditorActions = {
    save: () => {
      if (check.problem === null && check.takenBy === null) void writes.write('save', () => saveFields(anchor, fields, check.line));
    },
    delete: () => {
      if (anchor !== null) void writes.write('delete', () => deleteLine(anchor));
    },
    move: (direction) => {
      if (anchor !== null && moves !== null && moves[direction].kind !== 'immovable') void writes.write('move', () => moveLine(anchor, direction));
    },
    moveToSection: () => {
      if (anchor === null || pickedHeading === null || sectionState === null || sectionState.offer === null || sectionState.offer.kind === 'immovable') return;
      const heading = pickedHeading;
      void writes.write('move', () => moveLineToSection(anchor, heading, () => setPickedHeading(null)));
    },
    // Inside the click or key handler, which the clipboard needs (S14); it opens nothing and records no use.
    copyLink: () => {
      if (!writes.inFlight() && anchor !== null && copyLink !== undefined) copyDestination(anchor, copyLink.argument, setSaid);
    },
    // The field's value as it stands, typed or not, whatever its problem.
    copyField: (field) => {
      if (!writes.inFlight()) copyField(field, fields[field], setSaid);
    },
    openText: () => {
      if (writes.inFlight() || anchor === null || openInText === undefined) return;
      setSaid(null);
      openInText(textLine ?? anchor.line).catch((error: unknown) => setSaid({ text: `The Text view did not open. Chrome said: ${chromeMessage(error)}`, alert: true }));
    },
    cancel: () => {
      if (!writes.inFlight()) onBack();
    },
    editAgain: () => {
      if (writes.inFlight() || stale === null) return;
      setAnchor(stale.became.kind === 'changed' ? stale.became.now : null);
      setPickedHeading(null);
      writes.clearStale();
      // Its button goes with the message: the focus goes to where the editor starts.
      start.current?.focus();
    },
    editInstead: () => {
      const other = check.takenBy === null ? undefined : anchorAt(stored, check.takenBy.line);
      if (!writes.inFlight() && other !== undefined) onEditInstead(other);
    },
  };
  const edit = (field: keyof MappingFields) => (value: string) => {
    setSaid(null);
    setFields((was) => ({ ...was, [field]: value }));
  };

  useEscape(() => {
    if (writes.inFlight()) return true;
    actions.cancel();
    return true;
  });

  useStartFocus(start, check.takenBy?.line, stale, sectionState !== null);
  const enterSays = whatEnterDoes(focused, { busy, stale, anchor, check, textLine, fields, moves, sectionState });
  useEffect(() => sayWhatEnterDoes(enterSays), [enterSays, sayWhatEnterDoes]);

  const sectionMoveOff =
    busy !== null || stale !== null || sectionState === null || sectionState.offer === null || sectionState.offer.kind === 'immovable';

  return (
    <form
      className="row-editor"
      noValidate
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
      }}
      onSubmit={(event) => {
        // Enter in a field saves, as *Save* does; nothing in the editor opens a URL (R4).
        event.preventDefault();
        actions.save();
      }}
      onFocus={(event) => setFocused(controlOf(event.target))}
      onBlur={() => setFocused(null)}
    >
      {anchor === null && (
        <p className="row-editor-note">
          "{mappingOfLine(loaded.text)?.name ?? ''}" is no longer in the document: Save adds your values as a new line, line {check.line}.
        </p>
      )}
      <MappingFieldsGroup
        values={fields}
        invalid={{
          name: check.takenBy !== null || check.problem?.field === 'name',
          url: check.problem?.field === 'url',
          note: check.problem?.field === 'note',
        }}
        describedBy={{
          name: [check.problem?.field === 'name' ? problemId : null, check.takenBy !== null ? takenId : null].filter(Boolean).join(' ') || undefined,
          url: check.problem?.field === 'url' ? problemId : undefined,
          note: check.problem?.field === 'note' ? problemId : undefined,
        }}
        readOnly={busy !== null}
        waiting={busy !== null}
        nameInput={start}
        onChange={(field, value) => edit(field)(value)}
        onCopy={actions.copyField}
      />
      <p id={problemId} className="form-problem" aria-live="polite">
        {check.problem === null ? '' : fieldProblemText(check.problem, check.line, fields.url)}
      </p>
      <EditorMessages check={check} takenId={takenId} stale={stale} said={said} loaded={loaded} busy={busy !== null} actions={actions} />
      <EditorButtons
        anchor={anchor}
        offersCopy={copyLink !== undefined}
        offersOpen={openInText !== undefined}
        moves={moves}
        saveOff={busy !== null || stale !== null || check.problem !== null || check.takenBy !== null}
        busy={busy !== null}
        stale={stale !== null}
        actions={actions}
      />
      {sectionState !== null && (
        <SectionMove
          options={sectionState.options}
          chosen={sectionState.chosenIndex}
          moveOff={sectionMoveOff}
          busy={busy !== null}
          onChoose={(index) => {
            setSaid(null);
            setPickedHeading(sectionState.sections[index]!.identity);
          }}
          onMove={actions.moveToSection}
        />
      )}
    </form>
  );
}

/**
 * The line the editor changes: the one it was opened on, until *Edit again* moves it to the line as it now
 * stands, or to none, a new line at the end; or until the host gives it anew, the line where a move left it.
 */
function useAnchor(loaded: Anchor, onReset: () => void) {
  const [anchor, setAnchor] = useState<Anchor | null>(loaded);
  const [given, setGiven] = useState(loaded);
  if (given.line !== loaded.line || given.text !== loaded.text) {
    setGiven(loaded);
    setAnchor(loaded);
    onReset();
  }
  return [anchor, setAnchor] as const;
}

/**
 * The editor's writes (G13, G21): one change at a time, its outcome handed to the host; a stale reply kept as
 * what became of the line until *Edit again*; and what the last action came to when it stored nothing.
 */
function useWrites(onStored: (outcome: Outcome) => void, onBack: () => void, onBusy: ((busy: boolean) => void) | undefined) {
  const [busy, setBusy] = useState<Change | null>(null);
  const inFlight = useRef(false);
  const [stale, setStale] = useState<Stale | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const write = async (by: Change, request: () => Promise<Written>) => {
    if (inFlight.current || stale !== null) return;
    inFlight.current = true;
    setBusy(by);
    setSaid(null);
    onBusy?.(true);
    const written = await request();
    onBusy?.(false);
    if ('unchanged' in written) {
      onBack();
      return;
    }
    if ('outcome' in written) onStored(written.outcome);
    // Every stored change but a move closes the editor; after a move the host keeps it open, and it is ready again.
    if ('outcome' in written && written.outcome.kind !== 'moved') return;
    inFlight.current = false;
    setBusy(null);
    if ('became' in written) setStale({ by, became: written.became });
    else if ('refusal' in written) setSaid({ text: written.refusal, alert: true });
  };
  const clearStale = () => {
    setStale(null);
    setSaid(null);
  };
  return { busy, stale, said, setSaid, write, clearStale, inFlight: () => inFlight.current };
}

/** What a write came to: stored, with its outcome; unchanged (nothing written); refused as stale, with what became of the line; or refused for this reason. */
type Written = { outcome: Outcome } | { unchanged: true } | { became: Became } | { refusal: string };

/** Save of `fields` over the line `anchor` names, or, with none, as a new line at the end of the document, `line` the line it would be. */
async function saveFields(anchor: Anchor | null, fields: MappingFields, line: number): Promise<Written> {
  const { name, url, note } = fields;
  if (anchor === null) {
    const reply = await send({ kind: 'insert', name, url, note, heading: null });
    return reply.kind === 'applied' ? { outcome: insertedOutcome(reply) } : { refusal: notSaved(reply, line, url) };
  }
  const reply = await send({ kind: 'rewrite', line: anchor.line, text: anchor.text, name, url, note });
  if (reply.kind === 'applied') return { outcome: rewrittenOutcome(reply, anchor.text) };
  if (reply.kind === 'unchanged') return { unchanged: true };
  return reply.kind === 'stale' ? { became: whatBecameOf(reply.document, anchor) } : { refusal: notSaved(reply, line, url) };
}

/** Delete of the line `anchor` names, at once. */
async function deleteLine(anchor: Anchor): Promise<Written> {
  const reply = await send({ kind: 'remove', line: anchor.line, text: anchor.text });
  if (reply.kind === 'applied') return { outcome: removedOutcome(reply) };
  return reply.kind === 'stale' ? { became: whatBecameOf(reply.document, anchor) } : { refusal: `Not deleted: nothing was stored. Chrome said: ${reply.message}` };
}

/** A move of the line `anchor` names one mapping line up or down, at once (G12). */
async function moveLine(anchor: Anchor, direction: MoveDirection): Promise<Written> {
  const reply = await send({ kind: 'move', line: anchor.line, text: anchor.text, direction });
  if (reply.kind === 'applied') return { outcome: movedOutcome(reply) };
  if (reply.kind === 'stale') return { became: whatBecameOf(reply.document, anchor) };
  return { refusal: reply.kind === 'immovable' ? notMovedText(reply.document, anchor, direction) : `Not moved: nothing was stored. Chrome said: ${reply.message}` };
}

/** A move of the line `anchor` names to `heading`'s section, in one atomic write (G12, G13). */
async function moveLineToSection(anchor: Anchor, heading: HeadingIdentity, clearPicked: () => void): Promise<Written> {
  const reply = await send({ kind: 'move', line: anchor.line, text: anchor.text, section: heading });
  if (reply.kind === 'applied') return { outcome: movedOutcome(reply) };
  if (reply.kind === 'stale') {
    // Distinguish a vanished target heading (the line itself still stands) from a changed or removed line.
    if (findAnchor(readDocument(reply.document).lines, anchor.line, anchor.text) !== undefined) {
      clearPicked();
      return { refusal: 'Not moved: the section you chose is no longer in the document, and nothing was stored.' };
    }
    return { became: whatBecameOf(reply.document, anchor) };
  }
  return { refusal: reply.kind === 'immovable' ? notMovedToSectionText(reply.document, anchor, heading) : `Not moved: nothing was stored. Chrome said: ${reply.message}` };
}

/** Puts the destination of the line `anchor` names on the clipboard (G31), saying what came of it. */
function copyDestination(anchor: Anchor, argument: string | null, say: (said: Said | null) => void) {
  const link = destination(anchor.text, argument);
  if (link === undefined) {
    say({ text: 'Not copied: the link is longer than Chrome opens.', alert: true });
    return;
  }
  copyText(link, 'Copied the link', say);
}

/**
 * The name field has the focus as the editor appears, with the caret after the name. A part that held the
 * focus can go with what showed it (*Edit instead* once the name is free, *Edit again* with its message, or
 * *Section* once the last heading is removed): the focus then goes to the name field, never to nothing (G32).
 */
function useStartFocus(start: RefObject<HTMLInputElement | null>, takenLine: number | undefined, stale: Stale | null, hasSections: boolean) {
  useLayoutEffect(() => {
    const field = start.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [start]);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) start.current?.focus();
  }, [takenLine, stale, hasSections, start]);
}

function controlOf(target: EventTarget): Control {
  return target instanceof HTMLElement && target.dataset.control ? (target.dataset.control as Control) : 'field';
}

/** What a refusal of Save, a rewrite's or an insert's, says: the rule or the name the worker found, or Chrome's message (G21). */
function notSaved(reply: Exclude<InsertReply, { kind: 'applied' }>, line: number, url: string): string {
  return reply.kind === 'storage-failed' ? `Not saved: nothing was stored. Chrome said: ${reply.message}` : refusedValuesText(reply, line, url);
}

interface EditorState {
  busy: Change | null;
  stale: Stale | null;
  anchor: Anchor | null;
  check: SaveCheck;
  /** The line *Open in text* names; undefined with no anchor, where it is not offered. */
  textLine: number | undefined;
  fields: MappingFields;
  moves: Record<MoveDirection, MoveOffer> | null;
  sectionState: { offer: MoveOffer | null; headingMissing: boolean } | null;
}

/** What Enter does with the focus on `focused` (L2); like every footer it holds no name or URL, which can be as long as the document. */
function whatEnterDoes(focused: Control | null, { busy, stale, anchor, check, textLine, fields, moves, sectionState }: EditorState): string {
  if (busy === 'save') return 'Saving · Enter does nothing until it is stored';
  if (busy === 'delete') return 'Deleting · Enter does nothing until it is stored';
  if (busy === 'move') return 'Moving · Enter does nothing until it is stored';
  switch (focused) {
    case null:
      return 'Enter does nothing';
    case 'cancel':
      return 'Enter closes the editor, storing nothing';
    case 'copy':
      return 'Enter copies the link';
    case 'copy-name':
    case 'copy-url':
    case 'copy-note':
      return copySays(focused.slice('copy-'.length) as FieldName);
    case 'open':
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
