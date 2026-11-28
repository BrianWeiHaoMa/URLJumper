import { afterEach, describe, expect, test, vi } from 'vitest';
import { chooseOptionsTab, openOptionsTab, tabUpdateUrl } from './open-options-tab';

const OPTIONS_URL = 'chrome-extension://ext-id/options.html';

function tabContext(overrides: Partial<chrome.runtime.ExtensionContext> = {}): chrome.runtime.ExtensionContext {
  return {
    contextId: 'ctx-1',
    contextType: 'TAB',
    documentUrl: `${OPTIONS_URL}#view=preferences`,
    frameId: 0,
    incognito: false,
    tabId: 10,
    windowId: 1,
    ...overrides,
  };
}

describe('chooseOptionsTab', () => {
  test('matches only top-level options.html TAB contexts in the invoking window', () => {
    const contexts = [
      tabContext({ tabId: 1, windowId: 2 }), // another window
      tabContext({ tabId: 2, windowId: 1, frameId: 5 }), // subframe
      tabContext({ tabId: 3, windowId: 1, documentUrl: 'chrome-extension://ext-id/whats-new.html' }),
      tabContext({ tabId: 4, windowId: 1, contextType: 'POPUP' }),
      tabContext({ windowId: 1, tabId: -1 }),
      tabContext({ tabId: 12, windowId: 1, documentUrl: `${OPTIONS_URL}#view=list` }),
    ];
    expect(chooseOptionsTab(contexts, OPTIONS_URL, 1)?.tabId).toBe(12);
    expect(chooseOptionsTab(contexts, OPTIONS_URL, 99)).toBeUndefined();
  });

  test('prefers the active tab when multiple options tabs exist in the same window, else lowest tabId deterministically', () => {
    const contexts = [
      tabContext({ tabId: 30, windowId: 1 }),
      tabContext({ tabId: 15, windowId: 1 }),
      tabContext({ tabId: 22, windowId: 1 }),
    ];
    expect(chooseOptionsTab(contexts, OPTIONS_URL, 1)?.tabId).toBe(15);
    expect(chooseOptionsTab(contexts, OPTIONS_URL, 1, 22)?.tabId).toBe(22);
    expect(chooseOptionsTab(contexts, OPTIONS_URL, 1, 999)?.tabId).toBe(15);
  });
});

describe('tabUpdateUrl', () => {
  test('appends a transient jump parameter only when repeating the exact same line-targeted URL', () => {
    const sameLine = `${OPTIONS_URL}#view=text&line=4`;
    const first = tabUpdateUrl(sameLine, sameLine, '#view=text&line=4');
    const second = tabUpdateUrl(sameLine, sameLine, '#view=text&line=4');
    expect(first).toMatch(/^chrome-extension:\/\/ext-id\/options\.html#view=text&line=4&jump=\d+$/);
    expect(second).not.toBe(first);
    expect(tabUpdateUrl(`${OPTIONS_URL}#view=text&line=2`, sameLine, '#view=text&line=4')).toBe(sameLine);
    expect(tabUpdateUrl(`${OPTIONS_URL}#view=preferences`, `${OPTIONS_URL}#view=preferences`, '#view=preferences')).toBe(`${OPTIONS_URL}#view=preferences`);
  });
});

describe('openOptionsTab', () => {
  const originalChrome = globalThis.chrome;
  afterEach(() => {
    globalThis.chrome = originalChrome;
  });

  function stubChrome(contexts: chrome.runtime.ExtensionContext[], activeTab?: { id: number; windowId: number }) {
    const getContexts = vi.fn(async (_filter: chrome.runtime.ContextFilter) => contexts);
    const update = vi.fn(async () => ({}));
    const create = vi.fn(async () => ({}));
    const query = vi.fn(async () => (activeTab ? [activeTab] : []));
    globalThis.chrome = {
      runtime: {
        getURL: (path: string) => `chrome-extension://ext-id/${path}`,
        getContexts,
      },
      tabs: { update, create, query },
    } as unknown as typeof chrome;
    return { getContexts, update, create, query };
  }

  test('focuses and updates an existing same-window options tab without passing windowIds to getContexts', async () => {
    const { getContexts, update, create } = stubChrome([
      tabContext({ tabId: 7, windowId: 2, documentUrl: `${OPTIONS_URL}#view=text` }),
      tabContext({ tabId: 11, windowId: 1, documentUrl: `${OPTIONS_URL}#view=preferences` }),
    ]);
    await openOptionsTab('#view=text&line=3', { windowId: 1 });
    expect(getContexts).toHaveBeenCalledWith({ contextTypes: ['TAB'] });
    expect(update).toHaveBeenCalledWith(11, { url: `${OPTIONS_URL}#view=text&line=3`, active: true });
    expect(create).not.toHaveBeenCalled();
  });

  test('creates a new tab in the invoking window when options.html is open only in another window', async () => {
    const { update, create } = stubChrome([tabContext({ tabId: 7, windowId: 2 })]);
    await openOptionsTab('#view=list', { windowId: 1 });
    expect(update).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({ url: `${OPTIONS_URL}#view=list`, windowId: 1 });
  });

  test('falls back to creating a tab in the invoking window when updating a stale tabId rejects', async () => {
    const { update, create } = stubChrome([tabContext({ tabId: 11, windowId: 1 })]);
    update.mockRejectedValueOnce(new Error('No tab with id: 11'));
    await openOptionsTab('#view=text&line=2', { windowId: 1 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ url: `${OPTIONS_URL}#view=text&line=2`, windowId: 1 });
  });

  test('queries the active tab when windowId is omitted', async () => {
    const { query, update } = stubChrome([tabContext({ tabId: 19, windowId: 4 })], { id: 19, windowId: 4 });
    await openOptionsTab('#view=preferences');
    expect(query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(update).toHaveBeenCalledWith(19, { url: `${OPTIONS_URL}#view=preferences`, active: true });
  });

  test('reuses a discarded same-window options tab via tabs.query fallback when getContexts finds none', async () => {
    const { query, update, create } = stubChrome([]);
    query.mockResolvedValueOnce([{ id: 27, windowId: 1, url: `${OPTIONS_URL}#view=list` } as unknown as { id: number; windowId: number }]);
    await openOptionsTab('#view=text&line=4', { windowId: 1 });
    expect(query).toHaveBeenCalledWith({ windowId: 1, url: `${OPTIONS_URL}*` });
    expect(update).toHaveBeenCalledWith(27, { url: `${OPTIONS_URL}#view=text&line=4`, active: true });
    expect(create).not.toHaveBeenCalled();
  });
});
