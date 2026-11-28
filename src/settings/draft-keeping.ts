// How a Text view keeps its unsaved text as the draft (G19; State `draft`): it asks the worker, the only writer
// of `draft` (R1), to keep what the text area holds as the user types, coalescing the changes of 300 ms and
// those made while its previous request awaits a reply, and to discard the draft once the stored document holds
// the text, as a read made since the text was made shows: a read made before can show a document another page
// has changed since, so the text stays kept and the view reads again. A view whose text another view's newer
// draft replaced keeps it again once that draft goes as saved, since the view's text is then the most recent
// unsaved edit. Every draft request of a page waits for the reply to the one before, since the order in which one
// page's messages reach the worker is not relied on: the worker gets them in the order the page made them, and a
// Text view opened again in the same page reads `draft` only once the requests the closed one made have their
// replies.
import { documentHolds, isNamed, type Draft, type DraftName } from '../draft';
import { storageFailureOf, type StorageFailure } from '../error-messages';
import { send, type DraftDiscardReply } from '../requests';

/** How long changes are gathered into one *draft set*: what G19 admits losing when the popup or Chrome closes. */
const COALESCE_MS = 300;

// The page's draft requests, one after another.
let turn: Promise<unknown> = Promise.resolve();

function inTurn<T>(request: () => Promise<T>): Promise<T> {
  const answered = turn.then(request);
  turn = answered.catch(() => undefined);
  return answered;
}

/** Resolves once every draft request this page has made, and any it makes meanwhile, has its reply. */
export async function draftRequestsAnswered(): Promise<void> {
  let seen: Promise<unknown>;
  do {
    seen = turn;
    await seen;
  } while (seen !== turn);
}

/** Removes the draft `name` names, once this page's earlier draft requests have their replies (Composition, *draft discard*). */
export function discardDraft(name: DraftName): Promise<DraftDiscardReply> {
  return inTurn(() => send({ kind: 'draft-discard', ...name }));
}

/** Outcome of discarding this keeper's own draft across every held `{ view, number }` name. */
export type DiscardOwnResult = { kind: 'discarded' } | { kind: 'stale' } | ({ kind: 'storage-failed' } & StorageFailure);

export interface DraftKeeping {
  /**
   * The user made the text area hold `text`, typed against `base`, at `madeAt`, now unless given: kept as the
   * draft within 300 ms, or once the previous request has its reply. When the stored document as last read,
   * `stored`, holds the text, that read was made before the text, so the view reads again (`readAgain`).
   */
  edited(text: string, base: string, stored: string, madeAt?: number): void;
  /** A read of the stored document is made now: what `storedRead` is given with its answer. */
  reading(): number;
  /**
   * The stored document was read as `stored`, by the read `reading` gave `read` for. Holding the text the view
   * holds, by a read made since the text was, it shows the text no unsaved edit: the draft goes, and nothing of
   * it is kept again. By a read made before, it leaves that in doubt, and the view reads again, unless a later
   * read was made since this one (`latest` false), whose answer then says.
   */
  storedRead(stored: string, read: number, latest: boolean): void;
  /** The view took over `draft`, resumed or replaced by Import, and has sent none of its own since: the draft a discard names. */
  holds(draft: Draft): void;
  /**
   * Whether the view holds an unsaved change (G19): a text it kept, or is about to keep, as the draft, its own
   * edit or a draft it took over, that the stored document as last read, `stored`, does not hold. A text the
   * view loaded, CRLF document and all, is none until it is edited, and one typed back to a CRLF document's
   * text is one, since the text area holds it with LF endings (S14).
   */
  unsaved(stored: string): boolean;
  /** The unsaved change `unsaved` speaks of, with its base and when it was made; undefined when there is none. */
  unsavedEdit(stored: string): Edit | undefined;
  /** The `{ view, number }` of the view's currently kept or held draft, or undefined when none is held. */
  keptName(): DraftName | undefined;
  /**
   * The text area holds the stored document, which the view's Save just stored or a read just loaded over a text
   * with no change since the last load: nothing is unsaved, and each draft the view holds goes.
   */
  settled(): void;
  /** Sends the change not yet sent, if any, and resolves once the page's draft requests have their replies. */
  flush(): Promise<void>;
  /**
   * Keeps the text the view holds, with its base, as an edit made now, in the page's turn: the newest draft,
   * whatever another view kept since (Composition, *draft set*), as *Keep the draft and switch* asks. Resolves
   * false when the worker did not store it, whose message `notKept` is told, the text staying unsaved to go
   * again with the next change or before Save (State `draft`); true once it did, or when the view holds nothing
   * to keep.
   */
  keepNow(): Promise<boolean>;
  /**
   * Discards this view's own unsaved draft: pins the current edit, cancels pending coalesced sends, awaits
   * conditional `draft-discard` across every `{ view, number }` name this keeper holds (leaving any foreign
   * draft untouched), and reports `storage-failed` if Chrome refuses or `stale` if a newer edit arrived while
   * discarding.
   */
  discardOwnDraft(): Promise<DiscardOwnResult>;
  /**
   * `draft` was removed while it held `removed`, just after the stored document was written as `written` (the
   * worker removes a draft whose text it has just stored in the same operation), or undefined when this view
   * saw no such write. Removed because the document holds its text, as after another view's Save, the draft
   * leaves this view's text, sent and still unsaved, kept nowhere: it is kept again with its own base and time,
   * and the worker keeps it only if no newer edit is kept by then, so the draft is the most recent unsaved edit
   * whichever view holds it (G19; Composition, *draft set*). A draft a discard removed stays gone, and so does
   * this view's own once removed, until the view keeps another (G19, "or the user discards it").
   */
  draftRemoved(removed: Draft, written: string | undefined): void;
}

/** A text the view holds, the base it is typed against, and when it was made. */
export type Edit = { text: string; base: string; time: number };

/**
 * The keeping of one Text view opened, under an identifier of its own (Composition, *draft set*). `notKept` is
 * told Chrome's message when the worker did not store the view's draft, and null once it did, or once there
 * is nothing to keep; `readAgain` makes a read of the stored document, whose answer the view gives `storedRead`.
 */
export function keepDraft(
  notKept: (failure: StorageFailure | null) => void,
  readAgain: () => void,
  onKept?: (name: DraftName | null) => void,
): DraftKeeping {
  const view = crypto.randomUUID();
  let number = 0;
  // The change not yet sent, with the time it was made in the page: the edit's time, never the sending's.
  let unsent: Edit | null = null;
  // The text the view holds, as its last edit made it or the draft it took over, and how many edits came so far:
  // a read the view made when as many had come shows the stored document after this text was made.
  let current: Edit | undefined;
  let edits = 0;
  // Every draft of this view's that `draft` may hold: the last one stored, and any sent since whose reply has
  // not said it was, which a set Chrome refused or one that got no reply leaves in doubt.
  let held: DraftName[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A request is waiting for its turn; it sends `unsent` as its turn comes, so changes made meanwhile go with it.
  let waiting = false;
  // Raised by each letting go, which a reply to a set sent before it must not undo.
  let lettings = 0;
  // The name of the view's text as last sent, or of the draft it took over.
  let currentName: DraftName | undefined;
  // The view's text was removed as a draft, by a discard or as the document came to hold it, since its last set:
  // it is not kept again for another view's draft going.
  let ownRemoved = false;

  // Sends `change` under the view's next number, in the page's turn: true once the worker stored it, false when
  // it did not, undefined when the view let go meanwhile.
  const sendSet = async (change: Edit): Promise<boolean | undefined> => {
    const name = { view, number: ++number };
    held.push(name);
    currentName = name;
    ownRemoved = false;
    const since = lettings;
    const reply = await send({ kind: 'draft-set', ...change, ...name });
    if (since !== lettings) return undefined;
    if (reply.kind === 'done') {
      held = [name];
      notKept(null);
      onKept?.({ ...name });
      return true;
    }
    // Sent again with the next change or before Save, never in a loop while Chrome refuses it.
    unsent ??= change;
    notKept(storageFailureOf(reply));
    return false;
  };

  const sendUnsent = () => {
    clearTimeout(timer);
    timer = undefined;
    if (waiting) return;
    waiting = true;
    void inTurn(async () => {
      waiting = false;
      if (unsent === null) return;
      const change = unsent;
      unsent = null;
      await sendSet(change);
    });
  };

  // The view's last edit, or the draft it took over, while it is kept or about to be.
  const kept = () => (unsent === null && held.length === 0 ? undefined : current);

  const unsavedEdit = (stored: string) => {
    const edit = kept();
    return edit === undefined || documentHolds(stored, edit.text) ? undefined : edit;
  };

  const keep = (edit: Edit) => {
    unsent = edit;
    if (timer === undefined && !waiting) timer = setTimeout(sendUnsent, COALESCE_MS);
  };

  // The stored document held the text after it was made, so the text is no unsaved edit (G19, "as after its
  // Save"): the change not yet sent is dropped, and each draft the view holds is discarded by name once the
  // requests before have their replies; nothing of it is kept again, though the document changes since.
  const letGo = () => {
    clearTimeout(timer);
    timer = undefined;
    unsent = null;
    lettings++;
    const names = held;
    held = [];
    notKept(null);
    onKept?.(null);
    for (const name of names) void discardDraft(name);
  };

  return {
    edited(text, base, stored, madeAt = Date.now()) {
      current = { text, base, time: madeAt };
      edits++;
      keep({ text, base, time: madeAt });
      if (documentHolds(stored, text)) readAgain();
    },
    reading: () => edits,
    storedRead(stored, read, latest) {
      // Nothing kept: the text was let go, or none was typed.
      const text = kept()?.text;
      if (text === undefined || !documentHolds(stored, text)) return;
      if (read === edits) letGo();
      else if (latest) readAgain();
    },
    holds(draft) {
      clearTimeout(timer);
      timer = undefined;
      unsent = null;
      lettings++;
      const name = { view: draft.view, number: draft.number };
      held = [name];
      currentName = name;
      current = { text: draft.text, base: draft.base, time: draft.time };
      edits++;
      notKept(null);
      onKept?.(name);
    },
    unsaved: (stored) => unsavedEdit(stored) !== undefined,
    unsavedEdit,
    keptName: () =>
      currentName !== undefined && held.some((item) => item.view === currentName!.view && item.number === currentName!.number)
        ? { ...currentName }
        : undefined,
    settled() {
      letGo();
    },
    flush() {
      if (unsent !== null) sendUnsent();
      return draftRequestsAnswered();
    },
    keepNow() {
      // Timed at the act, not when its turn comes: an edit another view makes meanwhile is the newer one.
      const act = Date.now();
      return inTurn(async () => {
        const edit = kept();
        if (edit === undefined) return true;
        // The change not yet sent, if any, is this text: it goes as the keep.
        clearTimeout(timer);
        timer = undefined;
        unsent = null;
        current = { ...edit, time: Math.max(act, edit.time) };
        return (await sendSet(current)) !== false;
      });
    },
    discardOwnDraft() {
      const pinnedEdits = edits;
      clearTimeout(timer);
      timer = undefined;
      const droppedUnsent = unsent;
      unsent = null;
      return inTurn(async (): Promise<DiscardOwnResult> => {
        if (edits !== pinnedEdits) return { kind: 'stale' };
        const names = held.slice();
        for (const name of names) {
          const reply = await send({ kind: 'draft-discard', ...name });
          if (reply.kind === 'storage-failed') {
            if (edits !== pinnedEdits) return { kind: 'stale' };
            if (droppedUnsent !== null && unsent === null) keep(droppedUnsent);
            return { kind: 'storage-failed', ...storageFailureOf(reply) };
          }
          held = held.filter((item) => !(item.view === name.view && item.number === name.number));
          if (edits !== pinnedEdits) return { kind: 'stale' };
        }
        clearTimeout(timer);
        timer = undefined;
        unsent = null;
        lettings++;
        held = [];
        current = undefined;
        currentName = undefined;
        ownRemoved = true;
        notKept(null);
        onKept?.(null);
        return { kind: 'discarded' };
      });
    },
    draftRemoved(removed, written) {
      // The view's text itself went: by its last name, or by another view's name for the same text, as a draft
      // two views resumed has. An older name of the view's, for a text it has changed since, is not its text.
      if ((currentName !== undefined && isNamed(removed, currentName)) || removed.text === current?.text) {
        ownRemoved = true;
        return;
      }
      // Removed by a discard; or this view's own text was let go, or has a change still to go, which keeps it.
      if (written === undefined || !documentHolds(written, removed.text) || ownRemoved || unsent !== null) return;
      const edit = unsavedEdit(written);
      if (edit !== undefined) keep({ ...edit });
    },
  };
}
