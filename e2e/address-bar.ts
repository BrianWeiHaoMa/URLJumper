// Chrome's address bar, which headless Chrome cannot show: what a check needs to type after the keyword `uj`
// and press Enter there, re-exported by e2e/extension.ts. `addressBar` dispatches Chrome's omnibox events to the
// worker's own listeners with the arguments Chrome passes; what the worker hands Chrome is recorded on the
// way and still reaches it. `chromeShows` has Chrome's own autocomplete call the worker and reads the rows it shows.
// `makeDefaultSearchEngine` points Chrome's configured default engine at a local URL, for the search an
// unmatched Enter makes.
import { expect, type BrowserContext, type Worker } from '@playwright/test';
import type { Request } from '../src/requests.ts';

export type Disposition = `${chrome.omnibox.OnInputEnteredDisposition}`;

/** What the worker did for one input. */
export interface AddressBarInput {
  /** The description it set as the default suggestion, or undefined when it set none. */
  defaultDescription: string | undefined;
  /** What it passed to `suggest`. */
  suggestions: chrome.omnibox.SuggestResult[];
}

export interface AddressBar {
  /** Starts an address-bar keyword session (Chrome's `onInputStarted`) and waits for the worker queue to drain. */
  start(): Promise<void>;
  /**
   * Types `text` after the keyword: Chrome's `onInputChanged`, with a `suggest` that records what it is
   * given. Resolves once the worker called it, and fails unless its write of `omnibox` and its default
   * suggestion had both settled by then, since later Chrome ignores a default set after `suggest` (S7).
   */
  type(text: string): Promise<AddressBarInput>;
  /** Cancels the address-bar session (Chrome's `onInputCancelled`) and waits for the worker queue to drain. */
  cancel(): Promise<void>;
  /** Presses Enter on `text` (Chrome's `onInputEntered`) and resolves once the worker has done all it does for it. */
  enter(text: string, disposition: Disposition): Promise<void>;
}

/** `requests` is a page of the extension, opened before any tab a check brings to the front. */
export function addressBar(worker: Worker, requests: { send(request: Request): Promise<unknown> }): AddressBar {
  const flush = () => requests.send({ kind: 'remove-intent', windowId: -1, time: 0 });
  return {
    start: async () => {
      await worker.evaluate(() => (chrome.omnibox.onInputStarted as unknown as Dispatchable).dispatch());
      await flush();
    },
    type: async (text) => {
      const { steps, ...input } = await worker.evaluate(typeInWorker, text);
      if (steps.at(-1) !== 'suggest' || !steps.includes('omnibox stored') || !steps.includes('default set')) {
        throw new Error(`the worker called suggest before its record and default suggestion settled: ${JSON.stringify(steps)}`);
      }
      return input;
    },
    cancel: async () => {
      await worker.evaluate(() => (chrome.omnibox.onInputCancelled as unknown as Dispatchable).dispatch());
      await flush();
    },
    enter: async (text, disposition) => {
      await worker.evaluate(([text, disposition]) => (chrome.omnibox.onInputEntered as unknown as Dispatchable).dispatch(text, disposition), [text, disposition] as const);
      // A request that writes nothing: the worker runs it on its one queue after everything queued before it.
      await flush();
    },
  };
}

/** A search engine configured as Chrome's default, and the address a search for a text navigates to. */
export interface TestSearchEngine {
  /** The name Chrome's settings shows for it. */
  name: string;
  /** The address Chrome navigates to for a search for `text`. */
  urlFor(text: string): string;
}

/**
 * Adds a site search to Chrome's settings and makes it the default, as a user does: `url` is its URL template,
 * `%s` where Chrome puts the query. Using Chrome's settings page gives the search API a real configured
 * default provider. Spaces in the query become `+`, as Chrome's search URL escaping does.
 */
export async function makeDefaultSearchEngine(
  context: BrowserContext,
  { name, url }: { name: string; url: string },
): Promise<TestSearchEngine> {
  if (!url.includes('%s')) throw new Error(`a search engine URL template needs %s: ${url}`);
  const keyword = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (keyword === '') throw new Error(`a search engine needs a name with a letter or digit: ${name}`);
  const page = await context.newPage();
  try {
    await page.goto('chrome://settings/searchEngines');
    await page.getByRole('button', { name: 'Click to open Add Site Search dialog' }).click();
    const dialog = page.locator('cr-dialog');
    await dialog.locator('cr-input#searchEngine input').fill(name);
    await dialog.locator('cr-input#keyword input').fill(keyword);
    await dialog.locator('cr-input#queryUrl input').fill(url);
    await dialog.locator('cr-button#actionButton').click();
    const entry = page.locator('settings-search-engine-entry', { has: page.getByRole('button', { name: `More actions for ${name}` }) });
    await entry.getByRole('button', { name: `More actions for ${name}` }).click();
    await entry.getByRole('menuitem', { name: 'Make default' }).click();
    // Chrome marks the default entry; waiting for it means a later Enter already sees this engine.
    await expect(entry).toHaveAttribute('is-default', '');
  } finally {
    await page.close();
  }
  return {
    name,
    // Chrome canonicalizes the filled URL too, escaping apostrophes in an HTTP query as %27.
    urlFor: (text) => new URL(url.replaceAll('%s', encodeURIComponent(text).replaceAll('%20', '+'))).href,
  };
}

/** A row of the list Chrome's own autocomplete makes, as `chrome://omnibox` reports it. */
export interface ChromeRow {
  /** The description as Chrome shows it, its markup read. */
  contents: string;
  /** What the address bar holds with the row selected: the keyword, a space, and the content Chrome kept. */
  fillIntoEdit: string;
}

/**
 * The rows Chrome itself shows for `text` typed after the keyword, in its order. `chrome://omnibox` runs the
 * address bar's own providers on what is typed into it, so Chrome fires the worker's `onInputChanged` with its own
 * `suggest`, and its parsing, ranking, and merging of what the worker gives all apply. Resolves once Chrome's
 * autocomplete is done; Enter there opens nothing, so it says nothing about `onInputEntered`.
 */
export async function chromeShows(context: BrowserContext, text: string): Promise<ChromeRow[]> {
  const page = await context.newPage();
  try {
    await page.goto('chrome://chrome-urls');
    const toggle = page.getByRole('button', { name: /^(Enable|Disable) internal debugging pages$/ });
    if ((await toggle.textContent())?.trim().startsWith('Enable')) {
      await toggle.click();
      await page.getByRole('button', { name: 'Disable internal debugging pages', exact: true }).waitFor();
    }
    await page.goto('chrome://omnibox');
    const input = `uj ${text}`;
    await page.locator('#input-text').fill(input);
    // `responsesHistory` is the page's own record of each autocomplete pass for the latest input.
    await page.waitForFunction((input) => {
      const pass = (document.querySelector('omnibox-output') as unknown as OmniboxOutput | null)?.responsesHistory.at(-1)?.at(-1);
      return pass?.inputText === input && pass.done;
    }, input);
    return await page.locator('omnibox-output').evaluate((output) =>
      (output as unknown as OmniboxOutput).responsesHistory.at(-1)!.at(-1)!.combinedResults.map(({ contents, fillIntoEdit }) => ({ contents, fillIntoEdit })),
    );
  } finally {
    await page.close();
  }
}

interface OmniboxOutput {
  responsesHistory: { inputText: string; done: boolean; combinedResults: ChromeRow[] }[][];
}

// Runs in the worker. The recorders are added once per worker instance, so again after a restart.
async function typeInWorker(text: string) {
  const scope = globalThis as unknown as { addressBarSteps?: string[]; addressBarDefault?: string };
  if (scope.addressBarSteps === undefined) {
    const steps: string[] = [];
    scope.addressBarSteps = steps;
    const setDefault = chrome.omnibox.setDefaultSuggestion.bind(chrome.omnibox) as (suggestion: chrome.omnibox.DefaultSuggestResult) => Promise<void>;
    (chrome.omnibox as unknown as Record<string, unknown>).setDefaultSuggestion = (suggestion: chrome.omnibox.DefaultSuggestResult) => {
      scope.addressBarDefault = suggestion.description;
      return setDefault(suggestion).finally(() => steps.push('default set'));
    };
    const local = chrome.storage.local;
    const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
    (local as unknown as Record<string, unknown>).set = (items: Record<string, unknown>) =>
      'omnibox' in items ? set(items).finally(() => steps.push('omnibox stored')) : set(items);
  }
  const steps = scope.addressBarSteps;
  steps.length = 0;
  scope.addressBarDefault = undefined;
  const suggestions = await new Promise<chrome.omnibox.SuggestResult[]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the worker did not call suggest for ${JSON.stringify(text.slice(0, 100))}`)), 10_000);
    (chrome.omnibox.onInputChanged as unknown as Dispatchable).dispatch(text, (given: chrome.omnibox.SuggestResult[]) => {
      clearTimeout(timer);
      steps.push('suggest');
      resolve(given);
    });
  });
  return { steps: [...steps], defaultDescription: scope.addressBarDefault, suggestions };
}

// Chrome's events in the worker have a `dispatch` its typings leave out.
interface Dispatchable {
  dispatch(...args: unknown[]): void;
}
