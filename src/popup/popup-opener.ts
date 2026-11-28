// Popup storage reader and opener-tab intent resolver (G5, G11, G29; Composition, "Popup"):
// reads the six local storage keys and resolves the active tab and honored `openIntent` record once at popup mount.
import type { NameSubject } from '../line-changes/NameForm';
import { intentFor, startMode, type OpenIntent } from '../open-intent';
import { readPopupSettingsView, readSearchOrder, readTheme } from '../preferences';
import { send } from '../requests';
import { readMappings, readUsage } from '../stored-document';
import type { Opener, Stored } from './popup-state';

export const STORED_KEYS = ['mappings', 'usage', 'searchOrder', 'themePref', 'popupSettingsView', 'upgradeNotice'];

export function readStored(items: Record<string, unknown>): Stored {
  const { mappings, usage, searchOrder, themePref, popupSettingsView, upgradeNotice } = items;
  return {
    document: readMappings(mappings),
    order: readSearchOrder(searchOrder),
    usage: readUsage(usage),
    theme: readTheme(themePref),
    popupSettingsView: readPopupSettingsView(popupSettingsView),
    upgradeNotice: upgradeNotice === 'pending',
  };
}

/**
 * The tab the popup was opened on, its start mode, and the Name form its opening asked for: from `openIntent`
 * when it names this window and is fresh, which the popup then removes; a record for another window stays
 * for that window (G5).
 */
export async function findOpener(): Promise<Opener> {
  try {
    const [[tab], { openIntent }] = await Promise.all([chrome.tabs.query({ active: true, currentWindow: true }), chrome.storage.local.get('openIntent')]);
    const intent = intentFor(openIntent, tab?.windowId, Date.now());
    // Through the worker, never with a page's own read and removal: a record written between those two calls,
    // for another window, would go too. Awaited, so the popup shows the mode it honored only once no later
    // popup in this window, the toolbar's included, can honor the record again.
    if (intent !== undefined) await send({ kind: 'remove-intent', windowId: intent.windowId, time: intent.time });
    const url = tab?.url || undefined;
    return { tabId: tab?.id, windowId: tab?.windowId, url, title: tab?.title, mode: startMode(intent), asks: askedSubject(intent, url, tab?.title) };
  } catch {
    return { tabId: undefined, windowId: undefined, url: undefined, title: undefined, mode: startMode(undefined), asks: undefined };
  }
}

/** What an honored record asks the Name form to name: the page (F5, G29), or a link on it (G11); nothing for search. */
function askedSubject(intent: OpenIntent | undefined, url: string | undefined, title: string | undefined): NameSubject | undefined {
  if (intent?.kind === 'name-page') return { kind: 'page', url, title };
  if (intent?.kind === 'name-link') return { kind: 'link', url: intent.linkUrl, pageUrl: intent.pageUrl, pageTitle: intent.pageTitle };
  return undefined;
}
