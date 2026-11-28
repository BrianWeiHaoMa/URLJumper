// Address-bar `omnibox` snapshot lifecycle and blank-Enter guard (G28, G33, S7): the `omnibox` record is
// removed on session start, cancel, rejected `setDefaultSuggestion`, and every Enter path, so a later Enter
// without `onInputChanged` resolves against fresh `mappings`, and blank/whitespace Enter opens nothing even
// after a prior U+0085 no-match record.
import { addressBar, expect, makeDefaultSearchEngine, test, type LoadedExtension } from './extension.ts';

const tabsAt = async (extension: LoadedExtension, url: string) => (await extension.tabUrls()).filter((tabUrl) => tabUrl === url).length;
const hasOmniboxRecord = async (extension: LoadedExtension) => 'omnibox' in (await extension.readStorage());

test('omnibox record is cleared on session start, cancel, rejected setDefaultSuggestion, and every Enter path', async ({ extension, site }) => {
  const engine = await makeDefaultSearchEngine(extension.context, {
    name: 'Local engine for omnibox lifecycle',
    url: `${site.pageUrl('Local engine for omnibox lifecycle')}?q=%s`,
  });
  await extension.seedStorage({ mappings: 'maps https://maps.example/\nbad javascript:void(0)\n' });
  const requests = await extension.openRequestPage();
  const bar = addressBar(extension.worker, requests);
  const front = await extension.context.newPage();
  await front.goto(site.pageUrl('In front'));
  await extension.frontTab(front);

  // 1. Cleared on onInputStarted.
  await bar.type('maps');
  expect(await hasOmniboxRecord(extension)).toBe(true);
  await bar.start();
  expect(await hasOmniboxRecord(extension)).toBe(false);

  // 2. Cleared on onInputCancelled.
  await bar.type('maps');
  expect(await hasOmniboxRecord(extension)).toBe(true);
  await bar.cancel();
  expect(await hasOmniboxRecord(extension)).toBe(false);

  // 3. Cleared when setDefaultSuggestion rejects.
  await extension.worker.evaluate(() => {
    const omnibox = chrome.omnibox as unknown as Record<string, unknown>;
    const original = (omnibox.setDefaultSuggestion as (arg: unknown) => Promise<void>).bind(chrome.omnibox);
    omnibox.setDefaultSuggestion = async () => {
      omnibox.setDefaultSuggestion = original;
      throw new Error('Synthetic setDefaultSuggestion failure');
    };
    (chrome.omnibox.onInputChanged as unknown as { dispatch(...args: unknown[]): void }).dispatch('maps', () => {});
  });
  await requests.send({ kind: 'remove-intent', windowId: -1, time: 0 });
  expect(await hasOmniboxRecord(extension)).toBe(false);

  // 4. Cleared on mapping jump Enter.
  await bar.type('maps');
  expect(await hasOmniboxRecord(extension)).toBe(true);
  await bar.enter('maps', 'newBackgroundTab');
  await expect.poll(() => tabsAt(extension, 'https://maps.example/')).toBe(1);
  expect(await hasOmniboxRecord(extension)).toBe(false);

  // 5. Cleared on unmatched search Enter.
  await bar.type('unmatched query');
  expect(await hasOmniboxRecord(extension)).toBe(true);
  await bar.enter('unmatched query', 'newBackgroundTab');
  await expect.poll(() => tabsAt(extension, engine.urlFor('unmatched query'))).toBe(1);
  expect(await hasOmniboxRecord(extension)).toBe(false);

  // 6. Cleared on blank Enter early exit.
  await bar.type('maps');
  expect(await hasOmniboxRecord(extension)).toBe(true);
  await bar.enter('', 'newBackgroundTab');
  expect(await hasOmniboxRecord(extension)).toBe(false);

  // 7. Cleared on failed navigation Enter (javascript: URL rejected by Chrome).
  await bar.type('bad');
  expect(await hasOmniboxRecord(extension)).toBe(true);
  await bar.enter('bad', 'newBackgroundTab');
  expect(await hasOmniboxRecord(extension)).toBe(false);
});

test('after cancel or Enter, a later Enter without onInputChanged resolves fresh mappings instead of a stale record', async ({ extension, site }) => {
  const engine = await makeDefaultSearchEngine(extension.context, {
    name: 'Local engine for stale record check',
    url: `${site.pageUrl('Local engine for stale record check')}?q=%s`,
  });
  await extension.seedStorage({ mappings: 'maps https://old-maps.example/\n' });
  const bar = addressBar(extension.worker, await extension.openRequestPage());
  const front = await extension.context.newPage();
  await front.goto(site.pageUrl('In front'));
  await extension.frontTab(front);

  // Cancel clears a prior snapshot so updating `maps` and resubmitting opens the new URL.
  await bar.type('maps');
  await bar.cancel();
  await extension.worker.evaluate(() => chrome.storage.local.set({ mappings: 'maps https://new-maps.example/\n' }));
  await bar.enter('maps', 'newBackgroundTab');
  await expect.poll(() => tabsAt(extension, 'https://new-maps.example/')).toBe(1);
  expect(await tabsAt(extension, 'https://old-maps.example/')).toBe(0);

  // After a no-match Enter, adding a new mapping and resubmitting opens the mapping instead of searching externally.
  await bar.type('secretname');
  await bar.enter('secretname', 'newBackgroundTab');
  await expect.poll(() => tabsAt(extension, engine.urlFor('secretname'))).toBe(1);
  await extension.worker.evaluate(() => chrome.storage.local.set({ mappings: 'secretname https://secret.example/\n' }));
  await bar.enter('secretname', 'newBackgroundTab');
  await expect.poll(() => tabsAt(extension, 'https://secret.example/')).toBe(1);
  expect(await tabsAt(extension, engine.urlFor('secretname'))).toBe(1);
});

test('blank or whitespace Enter opens nothing even if a prior U+0085 no-match record sits in storage', async ({ extension, site }) => {
  const engine = await makeDefaultSearchEngine(extension.context, {
    name: 'Local engine for U+0085 blank guard',
    url: `${site.pageUrl('Local engine for U+0085 blank guard')}?q=%s`,
  });
  await extension.seedStorage({
    mappings: 'mail https://mail.example/\n',
    omnibox: { typed: '\u0085', rows: [], argumentRow: null },
  });
  const bar = addressBar(extension.worker, await extension.openRequestPage());
  const front = await extension.context.newPage();
  await front.goto(site.pageUrl('In front'));
  await extension.frontTab(front);
  const tabsBefore = await extension.tabUrls();

  await bar.enter('', 'newForegroundTab');
  await extension.seedStorage({
    mappings: 'mail https://mail.example/\n',
    omnibox: { typed: '\u0085', rows: [], argumentRow: null },
  });
  await bar.enter('   ', 'newBackgroundTab');

  expect(await extension.tabUrls()).toEqual(tabsBefore);
  expect(await tabsAt(extension, engine.urlFor('\u0085'))).toBe(0);
  expect(await hasOmniboxRecord(extension)).toBe(false);
});
