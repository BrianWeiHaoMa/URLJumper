// Shared same-window options-page opener for the popup's *Open in tab* and *Open in text* (G31, R8;
// Composition, "Settings views"): focuses and updates an `options.html` tab already open in the invoking
// window instead of opening duplicates, leaving other windows' settings tabs untouched, using only
// `chrome.runtime.getContexts({ contextTypes: ['TAB'] })` (no extra permission).
import { chromeMessage } from '../requests';
import { draftInFragment } from './session-draft';
import { lineInFragment } from './settings-view';

/** Chrome's page for changing extensions' shortcuts (E6, F5); an extension link cannot navigate there directly. */
export const CHROME_SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/** Opens Chrome's shortcuts page in a new tab, rejecting with a user-facing message on Chrome failure. */
export async function openChromeShortcuts(): Promise<void> {
  try {
    await chrome.tabs.create({ url: CHROME_SHORTCUTS_URL });
  } catch (error: unknown) {
    throw new Error(`Chrome's shortcuts page did not open. Chrome said: ${chromeMessage(error)}`);
  }
}

let repeatedJump = 0;

/** Whether `documentUrl` is the extension's own `options.html` page (ignoring query and fragment). */
function isOptionsPageUrl(documentUrl: string | undefined, optionsBase: URL): boolean {
  if (documentUrl === undefined) return false;
  try {
    const parsed = new URL(documentUrl);
    return parsed.origin === optionsBase.origin && parsed.pathname === optionsBase.pathname;
  } catch {
    return false;
  }
}

/**
 * Picks the deterministic top-level `options.html` tab in `targetWindowId` to reuse: prefers `activeTabId`
 * when the popup was opened on one of them, else the matching tab with the lowest `tabId`.
 */
export function chooseOptionsTab(
  contexts: readonly chrome.runtime.ExtensionContext[],
  optionsUrl: string,
  targetWindowId: number,
  activeTabId?: number,
): chrome.runtime.ExtensionContext | undefined {
  const optionsBase = new URL(optionsUrl);
  const matches = contexts.filter(
    (ctx) =>
      ctx.contextType === 'TAB' &&
      ctx.frameId === 0 &&
      ctx.tabId >= 0 &&
      ctx.windowId === targetWindowId &&
      isOptionsPageUrl(ctx.documentUrl, optionsBase),
  );
  if (matches.length === 0) return undefined;
  if (activeTabId !== undefined) {
    const active = matches.find((ctx) => ctx.tabId === activeTabId);
    if (active !== undefined) return active;
  }
  return matches.reduce((best, ctx) => (ctx.tabId < best.tabId ? ctx : best));
}

/**
 * URL to pass to `chrome.tabs.update`: when reusing a tab whose current URL already equals `url` and carries
 * a `&line=N` target, appends a transient `jump` parameter so Chrome fires `hashchange` and `OptionsPage`
 * re-applies the line jump before canonicalizing `location.hash` back to `fragment`.
 */
export function tabUpdateUrl(existingUrl: string | undefined, url: string, fragment: string): string {
  if (existingUrl !== url || (lineInFragment(fragment) === undefined && draftInFragment(fragment) === undefined)) return url;
  repeatedJump += 1;
  return `${url}&jump=${repeatedJump}`;
}

export interface OpenOptionsTabOptions {
  /** Invoking browser window captured before any async flush. */
  windowId?: number;
  /** Active tab in the invoking window, preferred when multiple `options.html` tabs exist. */
  activeTabId?: number;
}

/**
 * Focuses and updates an already-open `options.html` tab in the invoking window to `fragment`, or creates
 * one in that window when none exists.
 */
export async function openOptionsTab(fragment: string, options: OpenOptionsTabOptions = {}): Promise<void> {
  let targetWindowId = options.windowId;
  let targetActiveTabId = options.activeTabId;
  if (targetWindowId === undefined) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    targetWindowId = active?.windowId;
    targetActiveTabId ??= active?.id;
  }
  const optionsUrl = chrome.runtime.getURL('options.html');
  const url = `${optionsUrl}${fragment}`;
  if (targetWindowId !== undefined) {
    // Never pass `windowIds` to `getContexts`: Chromium 156 returns `[]` for filtered `windowIds`.
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => []);
    const chosen = chooseOptionsTab(contexts, optionsUrl, targetWindowId, targetActiveTabId);
    const target =
      chosen !== undefined
        ? { tabId: chosen.tabId, url: chosen.documentUrl }
        : await findDiscardedOptionsTab(optionsUrl, targetWindowId, targetActiveTabId);
    if (target !== undefined) {
      try {
        await chrome.tabs.update(target.tabId, { url: tabUpdateUrl(target.url, url, fragment), active: true });
        return;
      } catch {
        // Tab closed between lookup and `tabs.update`: fall through to create one in that window.
      }
    }
  }
  await chrome.tabs.create(targetWindowId === undefined ? { url } : { url, windowId: targetWindowId });
}

/**
 * Fallback for Chrome-discarded background `options.html` tabs, which have no live runtime context yet
 * remain visible to same-window `chrome.tabs.query` for the extension's own URL without the `tabs` permission.
 */
async function findDiscardedOptionsTab(
  optionsUrl: string,
  targetWindowId: number,
  activeTabId?: number,
): Promise<{ tabId: number; url: string | undefined } | undefined> {
  const tabs = await chrome.tabs.query({ windowId: targetWindowId, url: `${optionsUrl}*` }).catch(() => []);
  const optionsBase = new URL(optionsUrl);
  const matches: { tabId: number; url: string | undefined }[] = [];
  for (const tab of tabs) {
    if (tab.id !== undefined && isOptionsPageUrl(tab.url, optionsBase)) matches.push({ tabId: tab.id, url: tab.url });
  }
  if (matches.length === 0) return undefined;
  const active = activeTabId === undefined ? undefined : matches.find((tab) => tab.tabId === activeTabId);
  return active ?? matches.reduce((best, tab) => (tab.tabId < best.tabId ? tab : best));
}
