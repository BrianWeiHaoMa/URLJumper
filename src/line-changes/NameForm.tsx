// The Name form (In use, "Name this page", "Name a link", "Edit the list"; G8, G9, G10, G11, N6, E5): what the
// page is, or for a link the page it is on, the URL prefilled and editable, or, opened by *Add mapping*, no page
// and an empty URL field; the name, a note, empty to start, written as the line's trailing comment, each field
// with its copy button (G31), the Section choice when the document has headings, and a preview of the exact line
// and where it goes. Every check and the preview come from the document module against the document as last
// read, so they follow every storage change and agree with what the worker writes. Save sends one insert; its
// outcome, which the confirmation shows, is built from the worker's reply alone. A taken name is named, with the
// offer to edit that line instead, beside any other problem (G8); that offer and *This page is*'s pencil (G10)
// leave the form for the editor of that line, the form's values stored nowhere. They, Cancel, and the copy
// buttons wait while Save awaits its reply, so the reply never lands on an editor opened meanwhile or on a form
// gone, where a failure could not be said (G21). It never reads storage or draws its host's frame: the host
// gives it the document as last read and the name field's ref, where the notice of what is new leads (G25), is
// told while Save awaits its reply, and shows what it says Enter does in its footer (L2).
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { readDocument, type Mapping } from '../document/grammar';
import { insertionPoint, insertMapping, type InsertResult } from '../document/insertion';
import { pageMatch } from '../document/page-mapping';
import { findSection, namedSections, type HeadingIdentity } from '../document/sections';
import { checkMapping, fieldProblems, type FieldProblem } from '../document/validation';
import { useEscape } from '../escape';
import { storageFailureText } from '../error-messages';
import { send, type InsertReply } from '../requests';
import { copiedFieldOf, useCopyFeedback, type CopyFeedback } from './copy-feedback';
import { useTextLine } from './field-line';
import { editInsteadText, fieldProblemText, refusedValuesText, takenNameText, urlWarning } from './field-problems';
import { copySays, fieldCopyId, MappingFieldsGroup, type FieldName } from './MappingField';
import { insertedOutcome, type Outcome } from './outcomes';
import { SectionChoice, sectionOptionLabels, type SectionOption } from './SectionChoice';
import { ThisPage } from './ThisPage';
import './line-form.css';
import './name-form.css';

/**
 * What the form names: the page the popup was opened on, with its address and title when Chrome granted them
 * (E5); or a link, with its address and the address and title of the page it is on as Chrome gave them (G11);
 * or nothing: the form *Add mapping* opens has no page, so no address to start the URL with and no *This page is* (G11).
 */
export type NameSubject =
  | { kind: 'page'; url: string | undefined; title: string | undefined }
  | { kind: 'link'; url: string; pageUrl: string | undefined; pageTitle: string | undefined }
  | { kind: 'none' };

/** Snapshot of an in-progress Name form so Cancel from a row editor opened via *Edit instead* or *This page/link is* restores it. */
export interface NameFormDraft {
  name: string;
  url: string;
  note: string;
  heading: HeadingIdentity | null;
  touched: { name: boolean; url: boolean };
  dirty: boolean;
}

export interface NameFormProps {
  /** The stored document as last read. */
  document: string;
  /** The name to start with: empty, the Name row's typed text, or what was typed before a form a command or menu item asked for showed. */
  name: string;
  subject: NameSubject;
  /** Previously captured form state when returning from a cancelled row editor opened via *Edit instead* or *This page/link is*. */
  initialDraft?: NameFormDraft;
  /** Host-shared copy feedback coordinator so Copy buttons in the active view share one transient "Copied" state. */
  copyFeedback?: CopyFeedback;
  /** The name field, where the form starts, which a host gives the focus as the notice of what is new does. */
  start: RefObject<HTMLInputElement | null>;
  /** Called with the stored insert's outcome, which the host confirms. */
  onSaved(outcome: Outcome): void;
  /** Opens the editor of line N as the document the form last rendered holds it, passing a snapshot of this form. */
  onEdit(line: number, draft: NameFormDraft): void;
  /** Leaves the form, storing nothing; never while Save awaits its reply. */
  onCancel(): void;
  /** What Enter does on Cancel, which leaves for the host's view: `Enter returns to search` in the popup (L2). */
  cancelSays: string;
  /** Called with true as Save is sent and with false as its reply lands, whatever it is, before `onSaved`. */
  onBusy?(busy: boolean): void;
  /** Whether an untouched form lets Escape pass through to close the popup (command/menu opens; In use, "Jump"). */
  closesOnUntouchedEscape?: boolean;
  /** Whether the user already typed before the form mounted (marks a command/menu form as touched). */
  initiallyTouched?: boolean;
  /** Called with what Enter does where the focus is in the form, as it appears and whenever that changes (L2). */
  sayWhatEnterDoes(text: string): void;
}

/** The controls whose focus changes what Enter does. */
type FormControl = 'field' | 'save' | 'section' | 'preview' | 'cancel' | 'this-page' | 'edit-instead';

export function NameForm({
  document: stored,
  name: startName,
  subject,
  initialDraft,
  copyFeedback,
  start,
  onSaved,
  onEdit,
  onCancel,
  cancelSays,
  onBusy,
  closesOnUntouchedEscape = false,
  initiallyTouched = false,
  sayWhatEnterDoes,
}: NameFormProps) {
  const [name, setName] = useState(initialDraft?.name ?? startName);
  const [url, setUrl] = useState(initialDraft?.url ?? (subject.kind === 'none' ? '' : (subject.url ?? '')));
  const [note, setNote] = useState(initialDraft?.note ?? '');
  const [touched, setTouched] = useState(initialDraft?.touched ?? { name: false, url: false });
  const dirtyRef = useRef(initialDraft?.dirty ?? initiallyTouched);
  const [attempted, setAttempted] = useState(false);
  // The heading as named when chosen, found again by that identity at every read, never by its position (G9).
  const [heading, setHeading] = useState<HeadingIdentity | null>(initialDraft?.heading ?? null);
  // Why the last save stored nothing, until a value changes.
  const [refusal, setRefusal] = useState<{ text: string; field?: FieldName } | null>(null);
  const problemBaseId = useId();
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const previewLineRef = useRef<HTMLPreElement>(null);
  const localFeedback = useCopyFeedback();
  const feedback = copyFeedback ?? localFeedback;
  const [focusedOn, setFocusedOn] = useState<FormControl | null>('field');
  const [copyFocused, setCopyFocused] = useState<FieldName | null>(null);
  const focusOn = (control: FormControl) => (focused: boolean) =>
    setFocusedOn((current) => (focused ? control : current === control ? null : current));

  const read = useMemo(() => readDocument(stored), [stored]);
  const sections = useMemo(() => namedSections(read.lines), [read]);
  const result = useMemo(() => insertMapping(stored, { name, url, note }, heading), [stored, name, url, note, heading]);
  // The line that has the name, whatever else the values break (G8); `insertMapping` names only the first problem.
  const takenBy = useMemo(() => checkMapping({ name, url, note: '' }, read.mappings).takenBy, [name, url, read]);
  // Each field's own problem, so an untouched empty name never hides an invalid URL.
  const problems = useMemo(() => fieldProblems({ name, url, note }), [name, url, note]);
  const point = insertionPoint(read.lines, heading);
  const matchedUrl = subject.kind === 'none' ? undefined : subject.url;
  const matched = matchedUrl === undefined ? undefined : pageMatch(read.mappings, matchedUrl);
  const thisPage = matched?.mapping;
  const optionLabels = useMemo(() => sectionOptionLabels(read.lines, sections), [read.lines, sections]);
  const chosen = heading === null ? undefined : findSection(read.lines, heading);
  const chosenSectionIndex = chosen === undefined ? -1 : sections.findIndex((section) => section.heading.first === chosen.heading.first);
  const options: SectionOption[] = [{ key: 'end', label: 'End of document' }, ...sections.map((section, index) => ({ key: `${section.heading.first}`, label: optionLabels[index]! }))];
  const chosenIndex = heading === null ? 0 : chosenSectionIndex === -1 ? null : 1 + chosenSectionIndex;
  // Pristine empty required fields stay neutral until edited or Save is attempted; Save remains aria-disabled,
  // and each field is judged on its own value so an untouched empty Name never hides an invalid URL or taken name (G8).
  const namePristineEmpty = !attempted && !touched.name && name === '';
  const urlPristineEmpty = !attempted && !touched.url && url === '';
  const nameProblemVisible = problems.name !== null && !namePristineEmpty ? problems.name : null;
  const urlProblemVisible = problems.url !== null && !urlPristineEmpty ? problems.url : null;
  const warning = urlProblemVisible === null ? urlWarning(url) : null;
  const visibleProblems = [nameProblemVisible, urlProblemVisible, problems.note].filter((problem): problem is FieldProblem => problem !== null);
  const nextLine = point.after + 1;
  const problemParts = useMemo(
    () =>
      result.kind === 'applied'
        ? []
        : problemPartsFor(problemBaseId, { name: nameProblemVisible, url: urlProblemVisible, note: problems.note }, nextLine, url, takenBy, result.kind === 'name-taken' ? result.line : null),
    [result, problemBaseId, nameProblemVisible, urlProblemVisible, problems.note, nextLine, url, takenBy],
  );
  const refusalId = `${problemBaseId}-refusal`;
  const describedBy: Partial<Record<FieldName, string>> =
    refusal !== null
      ? refusal.field !== undefined
        ? { [refusal.field]: refusalId }
        : {}
      : {
          name: problemParts.filter((part) => part.field === 'name').map((part) => part.id).join(' ') || undefined,
          url: problemParts.find((part) => part.field === 'url')?.id,
          note: problemParts.find((part) => part.field === 'note')?.id,
        };

  const save = async () => {
    if (inFlight.current) return;
    if (result.kind !== 'applied') {
      setAttempted(true);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    onBusy?.(true);
    setRefusal(null);
    feedback.clear();
    const reply = await send({ kind: 'insert', name, url, note, heading });
    onBusy?.(false);
    if (reply.kind === 'applied') {
      onSaved(insertedOutcome(reply));
      return;
    }
    inFlight.current = false;
    setSaving(false);
    setRefusal({
      text: refusalText(reply, point.after + 1, url),
      field: reply.kind === 'name-taken' ? 'name' : reply.kind === 'invalid' ? reply.field : undefined,
    });
  };
  // Leaving for the editor waits for Save's reply, which would otherwise close the editor opened meanwhile;
  // leaving the form waits for it too, so a refusal is said where the values still are (G21).
  const edit = (line: number) => {
    if (!inFlight.current) onEdit(line, { name, url, note, heading, touched, dirty: dirtyRef.current });
  };
  const cancel = () => {
    if (!inFlight.current) onCancel();
  };
  useEscape(() => {
    if (inFlight.current) return true;
    if (closesOnUntouchedEscape && !dirtyRef.current) return false;
    cancel();
    return true;
  });
  // Inside the click or key handler, which the clipboard needs (S14); refuses empty fields (G31) and waits for Save's reply.
  const copy = (field: FieldName) => {
    const value = { name, url, note }[field];
    if (!inFlight.current && value !== '') feedback.copy(fieldCopyId(field), value);
  };
  const change = (field: FieldName, set: (value: string) => void) => (value: string) => {
    dirtyRef.current = true;
    if (field === 'name' || field === 'url') setTouched((current) => (current[field] ? current : { ...current, [field]: true }));
    setRefusal(null);
    feedback.clear();
    set(value);
  };

  // The name field has the focus when the form appears, with the caret after a prefilled name.
  useLayoutEffect(() => {
    const field = start.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);

  // Another view's write can remove the last heading and the Section choice with it, free the taken name and
  // the offer to edit its line, or change what this page is called and the pencil beside it: a focus that fell
  // to the page body with one goes to the name field, where the form starts, never to nothing (G32).
  const hasSections = sections.length > 0;
  useLayoutEffect(() => {
    if (document.activeElement !== document.body) return;
    start.current?.focus();
    setFocusedOn('field');
  }, [hasSections, takenBy?.line, thisPage?.key]);

  const previewText = result.kind === 'applied' ? result.text : null;
  useTextLine(previewLineRef, previewText);
  useOverflowTabIndex(previewLineRef, previewText);

  const where = describeWhere(result, point, chosenSectionIndex === -1 ? undefined : optionLabels[chosenSectionIndex]);
  // The host's footer is fixed, so this holds no typed or stored text, which can be as long as the document.
  const editsInstead = focusedOn === 'this-page' ? thisPage?.line : focusedOn === 'edit-instead' ? takenBy?.line : undefined;
  const values = { name, url, note };
  const copiedField = copiedFieldOf(feedback.copiedId);
  const copyError = feedback.error !== null && feedback.error.id.startsWith('field-') ? feedback.error.text : null;
  const enterSays = saving
    ? 'Saving · Enter does nothing until it is stored'
    : copyFocused !== null
      ? copySays(copyFocused, values[copyFocused] === '')
      : focusedOn === 'cancel'
        ? cancelSays
        : editsInstead !== undefined
          ? `Enter edits line ${editsInstead} instead`
          : focusedOn === 'section'
            ? chosenIndex === null
              ? 'Enter chooses End of document and moves to Save'
              : 'Enter chooses this section and moves to Save'
            : focusedOn === 'preview' || focusedOn === null
              ? 'Enter does nothing'
              : result.kind === 'applied'
                ? `Enter saves it as line ${result.line}`
                : `Enter does nothing · ${result.kind === 'name-taken' ? `Line ${result.line} already has this name.` : fieldProblemText(visibleProblems[0] ?? result, point.after + 1, url)}`;
  // Before the browser paints, so the host's footer never shows its own default in place of the form's.
  useLayoutEffect(() => sayWhatEnterDoes(enterSays), [enterSays, sayWhatEnterDoes]);

  return (
    <form
      className="name-form"
      noValidate
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onFocus={(event) => {
        if (event.target instanceof HTMLInputElement) setFocusedOn('field');
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocusedOn(null);
          setCopyFocused(null);
        }
      }}
    >
      {subject.kind !== 'none' && (
        <div className="subject">
          {subject.kind === 'link' ? (
            <p className="subject-page">{linkPage(subject)}</p>
          ) : subject.url === undefined ? (
            <p className="subject-missing">Chrome gave no address for this tab: type or paste the URL.</p>
          ) : (
            <>
              {subject.title ? <p className="subject-title">{subject.title}</p> : null}
              {hostOf(subject.url) ? <p className="subject-host">{hostOf(subject.url)}</p> : null}
            </>
          )}
          {matched && (
            <ThisPage
              key={matched.mapping.key}
              mapping={matched.mapping}
              more={matched.more}
              subject={subject.kind === 'link' ? 'link' : 'page'}
              waiting={saving}
              onEdit={edit}
              onFocusChange={focusOn('this-page')}
            />
          )}
        </div>
      )}
      <MappingFieldsGroup
        values={values}
        invalid={{
          name: takenBy !== null || result.kind === 'name-taken' || nameProblemVisible !== null || refusal?.field === 'name',
          url: urlProblemVisible !== null || refusal?.field === 'url',
          note: problems.note !== null || refusal?.field === 'note',
        }}
        describedBy={describedBy}
        // Read-only, not disabled, while Save awaits its reply: the line stored is the line previewed, and the field
        // keeps its name and the focus (G9, G32).
        readOnly={saving}
        waiting={saving}
        copiedField={copiedField}
        nameInput={start}
        onChange={(field, value) => change(field, field === 'name' ? setName : field === 'url' ? setUrl : setNote)(value)}
        onCopy={copy}
        onCopyFocus={setCopyFocused}
      />
      {sections.length > 0 && (
        <SectionChoice
          options={options}
          chosen={chosenIndex}
          waiting={saving}
          onChoose={(index) => {
            if (index !== chosenIndex) dirtyRef.current = true;
            setRefusal(null);
            feedback.clear();
            setHeading(index === 0 ? null : sections[index - 1]!.identity);
          }}
          onConfirm={() => saveButton.current?.focus()}
          onFocusChange={focusOn('section')}
        />
      )}
      <div className="preview">
        <p className="preview-where">{where}</p>
        {previewText !== null && (
          <pre
            ref={previewLineRef}
            className="preview-line"
            role="region"
            aria-label="Line preview"
            onFocus={() => setFocusedOn('preview')}
            onBlur={() => setFocusedOn((current) => (current === 'preview' ? null : current))}
          >
            <code className="preview-line-text">{previewText}</code>
          </pre>
        )}
      </div>
      {warning !== null && (
        <p className="form-warning" role="status">
          {warning}
        </p>
      )}
      <p id="name-form-problem" className="form-problem" aria-live="polite">
        {refusal !== null ? (
          <span id={refusalId}>{refusal.text}</span>
        ) : (
          problemParts.map((part, index) => (
            <Fragment key={part.id}>
              {index > 0 ? ' ' : null}
              <span id={part.id}>{part.text}</span>
            </Fragment>
          ))
        )}
      </p>
      {takenBy !== null && (
        <button type="button" className="form-button edit-instead" aria-disabled={saving} onClick={() => edit(takenBy.line)} onFocus={() => setFocusedOn('edit-instead')} onBlur={() => setFocusedOn((current) => (current === 'edit-instead' ? null : current))}>
          {editInsteadText(takenBy)}
        </button>
      )}
      {copyError !== null && (
        <p className="form-said refused" role="alert">
          {copyError}
        </p>
      )}
      <div className="form-actions">
        <button
          ref={saveButton}
          type="submit"
          className="form-button save"
          aria-disabled={result.kind !== 'applied' || saving}
          onFocus={() => setFocusedOn('save')}
          onBlur={() => setFocusedOn((current) => (current === 'save' ? null : current))}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="form-button" aria-disabled={saving} onClick={cancel} onFocus={() => setFocusedOn('cancel')} onBlur={() => setFocusedOn((current) => (current === 'cancel' ? null : current))}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The page a link is on (G11): its title, else its address. */
function linkPage(subject: Extract<NameSubject, { kind: 'link' }>): string {
  if (subject.pageTitle) return `A link on the page "${subject.pageTitle}"`;
  if (subject.pageUrl) return `A link on ${subject.pageUrl}`;
  return 'Chrome did not say which page this link is on.';
}

/** The tab's host, shown with its title; none for an address without one. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host || undefined;
  } catch {
    return undefined;
  }
}

/** Where the line goes (G9): its number and the end of the document or of the chosen section. */
function describeWhere(result: InsertResult, point: { after: number; headingMissing: boolean }, sectionLabel: string | undefined): string {
  const line = result.kind === 'applied' ? result.line : point.after + 1;
  if (point.headingMissing) return `Line ${line}, at the end of the document: the heading you chose is no longer there`;
  if (sectionLabel !== undefined) return `Line ${line}, at the end of the section "${sectionLabel}"`;
  return `Line ${line}, at the end of the document`;
}

/**
 * Why Save is blocked (L2, G8, G32): per-field problem spans with distinct IDs so each invalid field's
 * `aria-describedby` names only its own active error(s) while `#name-form-problem` renders them together.
 */
function problemPartsFor(
  baseId: string,
  problems: Record<FieldName, FieldProblem | null>,
  line: number,
  url: string,
  takenBy: Mapping | null,
  takenLine: number | null,
): { id: string; field: FieldName; text: string }[] {
  const parts: { id: string; field: FieldName; text: string }[] = [];
  if (problems.name !== null) parts.push({ id: `${baseId}-name`, field: 'name', text: fieldProblemText(problems.name, line, url) });
  if (problems.url !== null) parts.push({ id: `${baseId}-url`, field: 'url', text: fieldProblemText(problems.url, line, url) });
  if (problems.note !== null) parts.push({ id: `${baseId}-note`, field: 'note', text: fieldProblemText(problems.note, line, url) });
  const taken = takenBy !== null ? takenNameText(takenBy) : takenLine !== null ? `Line ${takenLine} already has this name.` : '';
  if (taken !== '') parts.push({ id: `${baseId}-taken`, field: 'name', text: taken });
  return parts;
}

/** Keeps an overflowing one-line preview keyboard-focusable so Chrome 127+ users can scroll it by keyboard (G7, G32). */
function useOverflowTabIndex(ref: RefObject<HTMLElement | null>, content: string | null) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const sync = () => {
      element.tabIndex = element.scrollWidth > element.clientWidth ? 0 : -1;
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, content]);
}

function refusalText(reply: Exclude<InsertReply, { kind: 'applied' }>, line: number, url: string): string {
  return reply.kind === 'storage-failed'
    ? storageFailureText(reply, 'Not saved.', 'URLJumper did not get a reply, so it cannot tell whether this mapping was saved.')
    : refusedValuesText(reply, line, url);
}
