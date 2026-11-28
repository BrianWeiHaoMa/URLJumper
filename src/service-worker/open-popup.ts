// Opening the popup for a command or a menu item (G5, G29): the intent record first, so the popup knows why
// it opened, then Chrome's openPopup. Refused for an inactive window with no popup already open, the record
// is marked `pendingRetry` and opens when that window next takes focus while fresh; refused for any other
// reason (including an already-open popup), the record goes and nothing opens.
import { isFresh, isOpenIntent, sameIntent, type IntentSubject, type OpenIntent } from '../open-intent';
import { chromeMessage, type RemoveIntentReply, type RemoveIntentRequest } from '../requests';
import { enqueue } from './queue';

// Chrome's kOpenPopupInactiveWindow, the same from Chrome 127 on.
const INACTIVE_WINDOW = 'Cannot show popup for an inactive window.';

// Windows with an `openPopup` call currently in flight, and windows that received focus while in flight.
const inFlight = new Set<number>();
const focusWhileInFlight = new Set<number>();

export async function openPopupFor(subject: IntentSubject, windowId: number): Promise<void> {
  let intent: OpenIntent | undefined;
  try {
    // Stamped as it is written: a record that waited on the queue behind a slow request is not old on arrival.
    intent = await enqueue(async () => {
      if (inFlight.has(windowId)) return undefined;
      const written: OpenIntent = { ...subject, windowId, time: Date.now() };
      await chrome.storage.local.set({ openIntent: written });
      inFlight.add(windowId);
      return written;
    });
  } catch {
    // Without its record the popup would open in search in New tab mode, wrong for This tab and for the Name
    // form: open nothing.
    return;
  }
  if (intent !== undefined) await showPopup(intent);
}

/** The window a command was pressed or a menu item clicked in: its tab's, or the focused one when Chrome passes no tab. */
export async function windowOf(tab: chrome.tabs.Tab | undefined): Promise<number | undefined> {
  return tab?.windowId ?? (await chrome.windows.getLastFocused().catch(() => undefined))?.id;
}

/**
 * Opens the popup a retryable fresh record still waits on, when its window takes focus. Decision and claim
 * run on the worker queue so focus cannot race an in-flight open or a queued `remove-intent`, and the record
 * is read from storage so retries survive a service-worker restart (S2).
 */
export async function reopenPopupOnFocus(windowId: number): Promise<void> {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  if (inFlight.has(windowId)) {
    focusWhileInFlight.add(windowId);
    return;
  }
  // Pre-check off the queue so focus events with no pending retry never stall queued commands or saves;
  // the actual claim re-reads and clears `pendingRetry` on `queue.ts` so it cannot race `remove-intent`.
  const peeked = await chrome.storage.local.get('openIntent').catch(() => ({ openIntent: undefined }));
  if (!isRetryableFor(peeked.openIntent, windowId, Date.now())) return;
  if (inFlight.has(windowId)) {
    focusWhileInFlight.add(windowId);
    return;
  }
  const claimed = await enqueue(async () => {
    if (inFlight.has(windowId)) {
      focusWhileInFlight.add(windowId);
      return undefined;
    }
    const { openIntent } = await chrome.storage.local.get('openIntent');
    if (!isRetryableFor(openIntent, windowId, Date.now())) return undefined;
    const { pendingRetry: _cleared, ...next } = openIntent;
    await chrome.storage.local.set({ openIntent: next });
    inFlight.add(windowId);
    return next;
  }).catch(() => undefined);
  if (claimed === undefined) return;
  if (!isFresh(claimed, Date.now())) {
    try {
      await enqueue(() => removeIntent(claimed)).catch(() => undefined);
    } finally {
      inFlight.delete(windowId);
      focusWhileInFlight.delete(windowId);
    }
    return;
  }
  await showPopup(claimed);
}

function isRetryableFor(value: unknown, windowId: number, now: number): value is OpenIntent {
  return isOpenIntent(value) && value.windowId === windowId && value.pendingRetry === true && isFresh(value, now);
}

async function showPopup(intent: OpenIntent): Promise<void> {
  let armedRetry = false;
  try {
    // Snapshot open-popup state before `openPopup` so Escape closing the popup right after a duplicate-shortcut
    // rejection cannot make the post-error check miss the popup that caused the rejection.
    const popupWasOpen = await hasOpenPopup(intent.windowId);
    try {
      await chrome.action.openPopup({ windowId: intent.windowId });
    } catch (error) {
      if (chromeMessage(error).startsWith(INACTIVE_WINDOW) && !popupWasOpen && !(await hasOpenPopup(intent.windowId))) {
        armedRetry = await enqueue(() => armRetry(intent)).catch(() => false);
      } else {
        await enqueue(() => removeIntent(intent)).catch(() => undefined);
      }
    }
  } finally {
    inFlight.delete(intent.windowId);
  }
  const focusedMeanwhile = focusWhileInFlight.delete(intent.windowId);
  if (armedRetry && focusedMeanwhile) await reopenPopupOnFocus(intent.windowId);
}

async function hasOpenPopup(windowId: number): Promise<boolean> {
  // Chrome reports `windowId: -1` (WINDOW_ID_NONE) on POPUP contexts, so filtering by `windowIds` returns [].
  // When a popup has `windowId: -1`, `getLastFocused()` identifies the window that owns it.
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['POPUP'] }).catch(() => []);
  if (contexts.length === 0) return false;
  if (contexts.some((context) => context.windowId === windowId)) return true;
  if (!contexts.some((context) => context.windowId === chrome.windows.WINDOW_ID_NONE)) return false;
  const lastFocused = await chrome.windows.getLastFocused().catch(() => undefined);
  return lastFocused?.id === undefined || lastFocused.id === windowId;
}

async function armRetry(intent: Pick<OpenIntent, 'windowId' | 'time'>): Promise<boolean> {
  const { openIntent } = await chrome.storage.local.get('openIntent');
  if (!isOpenIntent(openIntent) || !sameIntent(intent, openIntent) || !isFresh(openIntent, Date.now())) return false;
  await chrome.storage.local.set({ openIntent: { ...openIntent, pendingRetry: true } });
  return true;
}

/** The popup's removal of the record it honored, run on the worker's queue (`perform`). */
export async function removeHonoredIntent(request: RemoveIntentRequest): Promise<RemoveIntentReply> {
  await removeIntent(request);
  return { kind: 'done' };
}

// Removes the record only while it is still this one. The record's write and every read-then-remove run on
// the worker's queue, so a later command's record cannot land between them; the opening itself stays off the
// queue, so no jump waits on Chrome's popup.
async function removeIntent(intent: Pick<OpenIntent, 'windowId' | 'time'>): Promise<void> {
  const { openIntent } = await chrome.storage.local.get('openIntent');
  if (isOpenIntent(openIntent) && sameIntent(intent, openIntent)) {
    await chrome.storage.local.remove('openIntent');
  }
}
