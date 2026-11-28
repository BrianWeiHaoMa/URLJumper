// Same-session draft auto-resume, *Open in tab* draft transfer with dirty-destination protection,
// foreign/other-session DraftOffer preservation, post-flush unkept-exit guards, and OptionsPage
// `beforeunload` guard (G7, G18, G19, G31, G32, E4, Foundations, R1).
import type { Page } from '@playwright/test';
import {
  caret,
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  closingPopup,
  draftLanded,
  expect,
  holdPageRequests,
  listView,
  popupOnNewPage,
  refuseWorkerStorage,
  storedDraft,
  test,
  textView,
  textViewInPopup,
  textViewOnOptionsPage,
  typeAtEnd,
} from './extension.ts';

const DOC = [
  'mail  https://mail.example.com/',
  'cal  https://cal.example.com/',
  'docs  https://docs.example.com/',
  'wiki  https://en.wikipedia.org/',
  '',
].join('\n');

const nav = (page: Page, name: 'Preferences' | 'List' | 'Text') =>
  page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name, exact: true });

async function refuseStorage(
  worker: { evaluate<T, A>(fn: (arg: A) => T, arg: A): Promise<T> },
  method: 'set' | 'remove',
  message: string,
): Promise<() => Promise<void>> {
  await worker.evaluate(
    ([m, msg]) => {
      const storage = chrome.storage.local as unknown as Record<string, unknown>;
      const saved = ((globalThis as unknown as Record<string, Record<string, unknown>>).__savedStorageMethods ??= {});
      if (!(m in saved)) saved[m] = storage[m];
      storage[m] = () => Promise.reject(new Error(msg));
    },
    [method, message] as const,
  );
  return async () => {
    await worker.evaluate((m) => {
      const storage = chrome.storage.local as unknown as Record<string, unknown>;
      const saved = (globalThis as unknown as Record<string, Record<string, unknown>>).__savedStorageMethods;
      if (saved && m in saved) storage[m] = saved[m];
    }, method);
  };
}

test('same-session Text -> Preferences -> Text, Text -> List -> Text, and popup Back -> Settings -> Text resume directly with draft.base intact and conditional Discard', async ({ extension, site }) => {
  const other = await extension.openRequestPage();
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  const view = await textViewInPopup(popup);
  await typeAtEnd(view, 'mine  https://mine.example/\n');
  await draftLanded(extension, `${DOC}mine  https://mine.example/\n`);

  // 1. Popup Text -> Preferences -> Text resumes directly with "Unsaved draft restored · Discard".
  await nav(popup, 'Preferences').click();
  await expect(popup.getByRole('listbox', { name: 'Search order' })).toBeVisible();
  await nav(popup, 'Text').click();
  await expect(view.area).toBeEditable();
  await expect(view.keptOffer).toHaveCount(0);
  await expect(view.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect(view.discard).toBeVisible();
  await expect(view.area).toHaveValue(`${DOC}mine  https://mine.example/\n`);
  await checkFitAndAccessibility(popup);

  // 2. Popup Text -> Back -> Settings -> Text resumes directly with original draft.base intact (G18):
  //    a concurrent insert BEFORE returning to Text still triggers MergeOffer on Save rather than silently overwriting.
  await popup.getByRole('button', { name: 'Back' }).click();
  await expect(popup.getByRole('combobox')).toBeVisible();
  expect(await other.send({ kind: 'insert', name: 'other', url: 'https://other.example/', note: '', heading: null })).toMatchObject({ kind: 'applied' });
  const again = await textViewInPopup(popup, 'editable');
  await expect(again.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect(again.area).toHaveValue(`${DOC}mine  https://mine.example/\n`);
  await again.save.click();
  await expect(again.offer).toBeVisible();

  // 4. OptionsPage Text -> List (Keep and switch) -> Text resumes directly, and Discard respects storage-failed then succeeds conditionally.
  const options = await textViewOnOptionsPage(extension, '#view=text', 'offering');
  await options.resume.click();
  await expect(options.area).toBeEditable();
  await nav(options.page, 'List').click();
  await options.keepAndSwitch.click();
  await expect(listView(options.page).list).toBeVisible();
  await nav(options.page, 'Text').click();
  await expect(options.area).toBeEditable();
  await expect(options.keptOffer).toHaveCount(0);
  await expect(options.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect(options.discard).toBeVisible();
  await checkAccessibilityInBothSchemes(options.page);

  const restoreRemove = await refuseStorage(extension.worker, 'remove', 'Cannot remove');
  await options.discard.click();
  await expect(options.page.getByRole('alert')).toContainText('Chrome said: Cannot remove');
  await expect(options.area).toHaveValue(`${DOC}mine  https://mine.example/\n`);
  await restoreRemove();
  await options.discard.click();
  const storedAfterInsert = (await extension.readStorage()).mappings as string;
  await expect(options.area).toHaveValue(storedAfterInsert);
  await expect(options.dirtyLabel).toHaveCount(0);
  await expect.poll(() => storedDraft(extension.worker)).toBeUndefined();
});

test.describe('popup restored-draft notice fit at 125% displayScale', () => {
  test.use({ displayScale: 1.25 });

  test('restored draft notice and unkept-exit prompt fit cleanly at 125% displayScale', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: DOC });
    const { popup } = await popupOnNewPage(extension, site);
    const view = await textViewInPopup(popup);
    await typeAtEnd(view, 'scale  https://scale.example/\n');
    await draftLanded(extension, `${DOC}scale  https://scale.example/\n`);

    await nav(popup, 'Preferences').click();
    await nav(popup, 'Text').click();
    await expect(view.dirtyLabel).toHaveText('Unsaved draft restored');
    await expect(view.discard).toBeVisible();
    await checkFitAndAccessibility(popup);

    // Trigger unkept-exit prompt at 125% scale and verify fit and accessibility.
    await refuseWorkerStorage(extension.worker, 'set', 'Quota exceeded');
    await typeAtEnd(view, 'extra\n');
    await nav(popup, 'Preferences').click();
    await expect(view.unkeptExit).toBeVisible();
    await checkFitAndAccessibility(popup);
  });
});

test('dirty popup Open in tab resumes directly into new or clean OptionsPage with draft.base intact, and asks before replacing dirty reused OptionsPage', async ({ extension, site }) => {
  const other = await extension.openRequestPage();
  await extension.seedStorage({ mappings: DOC });

  // 1. Dirty popup -> new OptionsPage: direct resume with draft.base intact, line 3 selected, clean canonical hash, no Web Storage.
  const { popup } = await popupOnNewPage(extension, site);
  const popupView = await textViewInPopup(popup);
  await popupView.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('docs');
    area.focus();
    area.setSelectionRange(pos, pos);
  });
  await popup.keyboard.type('popup-');
  // Concurrent edit lands BEFORE Open in tab so stored.current !== draft.base when OptionsPage auto-resumes.
  expect(await other.send({ kind: 'insert', name: 'remote', url: 'https://remote.example/', note: '', heading: null })).toMatchObject({ kind: 'applied' });
  const opened = extension.context.waitForEvent('page', { predicate: (p) => p.url().startsWith(extension.url('options.html')) });
  await closingPopup(popup, () => popup.getByRole('button', { name: 'Open in tab' }).click());
  const optionsPage = await opened;
  await expect(optionsPage).toHaveURL(extension.url('options.html#view=text&line=3'));
  const tabView = textView(optionsPage);
  await expect(tabView.area).toBeEditable();
  await expect(tabView.keptOffer).toHaveCount(0);
  await expect(tabView.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect.poll(() => caret(tabView.area)).toMatchObject({ focused: true, line: 3, wholeLine: true });
  expect(await optionsPage.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });

  // Save must trigger MergeOffer because draft.base stayed DOC despite remote landing before auto-resume.
  await tabView.save.click();
  await expect(tabView.offer).toBeVisible();
  await optionsPage.close();

  // 2. Dirty popup -> dirty reused OptionsPage TextView: preserves destination text and asks before replacing.
  await extension.seedStorage({ mappings: DOC });
  const existing = await textViewOnOptionsPage(extension);
  await typeAtEnd(existing, 'tab-edit  https://tab.example/\n');
  await draftLanded(extension, `${DOC}tab-edit  https://tab.example/\n`);

  const { popup: popup2 } = await popupOnNewPage(extension, site, 'Dirty transfer page');
  const popupView2 = await textViewInPopup(popup2, 'offering');
  await popupView2.discard.click();
  await expect(popupView2.area).toBeEditable();
  await popupView2.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('cal');
    area.focus();
    area.setSelectionRange(pos, pos);
  });
  await popup2.keyboard.type('from-popup-');
  await closingPopup(popup2, () => popup2.getByRole('button', { name: 'Open in tab' }).click());

  await expect(existing.page).toHaveURL(extension.url('options.html#view=text&line=2'));
  await expect(existing.transferConflict).toBeVisible();
  await expect(existing.area).toHaveValue(`${DOC}tab-edit  https://tab.example/\n`);
  await checkAccessibilityInBothSchemes(existing.page);

  // Keep this tab's text preserves destination text.
  await existing.keepTabText.click();
  await expect(existing.transferConflict).toHaveCount(0);
  await expect(existing.area).toBeEditable();
  await expect(existing.area).toHaveValue(`${DOC}tab-edit  https://tab.example/\n`);

  // Repeat handoff and choose Replace with popup draft: adopts popup draft and selects line 2.
  const { popup: popup3 } = await popupOnNewPage(extension, site, 'Dirty transfer replace');
  const popupView3 = await textViewInPopup(popup3, 'offering');
  await popupView3.resume.click();
  await popupView3.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('from-popup-cal');
    area.focus();
    area.setSelectionRange(pos, pos);
  });
  await closingPopup(popup3, () => popup3.getByRole('button', { name: 'Open in tab' }).click());

  await expect(existing.transferConflict).toBeVisible();
  await existing.replaceWithPopupDraft.click();
  await expect(existing.transferConflict).toHaveCount(0);
  await expect(existing.area).toBeEditable();
  await expect(existing.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect(existing.area).toHaveValue(DOC.replace('cal', 'from-popup-cal'));
  await expect.poll(() => caret(existing.area)).toMatchObject({ focused: true, line: 2, wholeLine: true });
});

test('foreign, unresumed-offer Open in tab, superseded, reopened popup, reloaded tab, and second tab all show DraftOffer', async ({ extension, site }) => {
  const foreignDraft = { text: `${DOC}foreign  https://foreign.example/\n`, base: DOC, time: Date.now(), view: 'other-view', number: 1 };
  await extension.seedStorage({ mappings: DOC, draft: foreignDraft });

  // 1. Popup displaying an unresumed foreign DraftOffer -> Open in tab still shows DraftOffer.
  const { popup } = await popupOnNewPage(extension, site);
  await textViewInPopup(popup, 'offering');
  const opened = extension.context.waitForEvent('page', { predicate: (p) => p.url().startsWith(extension.url('options.html')) });
  await closingPopup(popup, () => popup.getByRole('button', { name: 'Open in tab' }).click());
  const optionsPage = await opened;
  const tabView = textView(optionsPage);
  await expect(tabView.keptOffer).toBeVisible();

  // 2. Resume in tab 1, then a second tab and a reload of tab 1 both show DraftOffer.
  await tabView.resume.click();
  await expect(tabView.area).toBeEditable();
  const secondTab = await textViewOnOptionsPage(extension, '#view=text', 'offering');
  await expect(secondTab.keptOffer).toBeVisible();
  await secondTab.page.close();

  await optionsPage.reload();
  await expect(tabView.keptOffer).toBeVisible();

  // 3. Closed and reopened popup shows DraftOffer.
  const { popup: reopened } = await popupOnNewPage(extension, site, 'Reopen page');
  const reopenedView = await textViewInPopup(reopened, 'offering');
  await expect(reopenedView.keptOffer).toBeVisible();
  await reopened.close();

  // 4. Superseded { view, number } while away on Preferences falls back to DraftOffer on return to Text.
  await tabView.resume.click();
  await nav(optionsPage, 'Preferences').click();
  await extension.worker.evaluate(
    (draft) => chrome.storage.local.set({ draft }),
    { text: `${DOC}newer  https://newer.example/\n`, base: DOC, time: Date.now() + 5_000, view: 'third-view', number: 9 },
  );
  await nav(optionsPage, 'Text').click();
  await expect(tabView.keptOffer).toBeVisible();
  await expect(tabView.area).not.toBeEditable();
});

test('held-then-refused first draft-set on Back, Preferences, List, Open in tab, Escape, and hashchange asks and preserves textarea on Stay; superseded Open in tab asks too', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });

  // Test popup exits: Back, Preferences, List, Open in tab, closing Escape.
  for (const exit of ['Back', 'Preferences', 'List', 'Open in tab', 'Escape'] as const) {
    await extension.seedStorage({ mappings: DOC });
    const { page, popup } = await popupOnNewPage(extension, site, `Exit ${exit}`);
    const view = await textViewInPopup(popup);
    const held = await holdPageRequests(popup, 'draft-set');
    await typeAtEnd(view, 'unkept-line');
    const restoreSet = await refuseStorage(extension.worker, 'set', 'Quota exceeded');

    if (exit === 'Back') await popup.getByRole('button', { name: 'Back' }).click();
    else if (exit === 'Preferences') await nav(popup, 'Preferences').click();
    else if (exit === 'List') await nav(popup, 'List').click();
    else if (exit === 'Open in tab') await popup.getByRole('button', { name: 'Open in tab' }).click();
    else await popup.keyboard.press('Escape');

    await expect.poll(() => held.held()).toBe(1);
    await held.release();

    const prompt = exit === 'List' ? view.switchQuestion : view.unkeptExit;
    await expect(prompt, exit).toBeVisible();
    await expect(view.notKept, exit).toContainText('Quota exceeded');
    expect(popup.isClosed(), exit).toBe(false);

    // Stay preserves textarea text and keeps editor open.
    await view.stay.click();
    await expect(prompt, exit).toHaveCount(0);
    await expect(view.area, exit).toBeEditable();
    await expect(view.area, exit).toHaveValue(`${DOC}unkept-line`);

    await restoreSet();
    await popup.close();
    await page.close();
  }

  // Test OptionsPage hashchange to #view=preferences on held-then-refused first draft-set.
  await extension.seedStorage({ mappings: DOC });
  const opt = await textViewOnOptionsPage(extension, '#view=text');
  const heldOpt = await holdPageRequests(opt.page, 'draft-set');
  await typeAtEnd(opt, 'opt-unkept');
  const restoreOptSet = await refuseStorage(extension.worker, 'set', 'Quota exceeded');
  await opt.page.evaluate(() => {
    location.hash = '#view=preferences';
  });
  await expect.poll(() => heldOpt.held()).toBe(1);
  await heldOpt.release();
  await expect(opt.unkeptExit).toBeVisible();
  await expect(opt.page).toHaveURL(extension.url('options.html#view=text'));
  await opt.stay.click();
  await expect(opt.unkeptExit).toHaveCount(0);
  await expect(opt.area).toHaveValue(`${DOC}opt-unkept`);
  await expect(opt.page).toHaveURL(extension.url('options.html#view=text'));
  await restoreOptSet();
  await opt.page.close();

  // Test Open in tab when a newer third-view draft supersedes the popup's edit before flush lands.
  await extension.seedStorage({ mappings: DOC });
  const { popup: supPopup } = await popupOnNewPage(extension, site, 'Superseded popup');
  const supView = await textViewInPopup(supPopup);
  const heldSup = await holdPageRequests(supPopup, 'draft-set');
  await typeAtEnd(supView, 'popup-older');
  await extension.worker.evaluate(
    (draft) => chrome.storage.local.set({ draft }),
    { text: `${DOC}newer-window`, base: DOC, time: Date.now() + 60_000, view: 'newer-window-view', number: 1 },
  );
  await supPopup.getByRole('button', { name: 'Open in tab' }).click();
  await expect.poll(() => heldSup.held()).toBe(1);
  await heldSup.release();
  await expect(supView.unkeptExit).toBeVisible();
  expect(supPopup.isClosed()).toBe(false);
  await supView.stay.click();
  await expect(supView.area).toHaveValue(`${DOC}popup-older`);
});

test('OptionsPage enables native beforeunload only while Chrome failed to keep an edit', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const opt = await textViewOnOptionsPage(extension);
  const prevented = () =>
    opt.page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });

  // Clean editor: beforeunload is not prevented.
  expect(await prevented()).toBe(false);

  // Kept draft: beforeunload is not prevented.
  await typeAtEnd(opt, 'kept-edit');
  await draftLanded(extension, `${DOC}kept-edit`);
  expect(await prevented()).toBe(false);

  // Refused draft-set (notKept !== null): beforeunload IS prevented.
  const restoreSet = await refuseStorage(extension.worker, 'set', 'Quota exceeded');
  await typeAtEnd(opt, '-unkept');
  await expect(opt.notKept).toBeVisible();
  expect(await prevented()).toBe(true);

  // Once Chrome keeps a subsequent edit, beforeunload is no longer prevented.
  await restoreSet();
  await typeAtEnd(opt, '-ok');
  await draftLanded(extension, `${DOC}kept-edit-unkept-ok`);
  await expect(opt.notKept).toHaveCount(0);
  expect(await prevented()).toBe(false);
});
