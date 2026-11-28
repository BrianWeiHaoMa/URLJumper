// Settings tab reuse, draft flush before Save/Open in tab/Escape, and OptionsPage hash/live-line
// navigation (G17, G19, G31, G32, R8, S14; Composition, "Settings views").
import type { Page } from '@playwright/test';
import {
  caret,
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  closingPopup,
  editSelectedRow,
  expect,
  importFile,
  listView,
  popupOnNewPage,
  storedDraft,
  test,
  textView,
  textViewInPopup,
  typeAtEnd,
  watchRequests,
} from './extension.ts';

const DOC = [
  'mail  https://mail.example.com/',
  'cal  https://cal.example.com/',
  'docs  https://docs.example.com/',
  'stack  https://stackoverflow.com/',
  'wiki  https://en.wikipedia.org/',
  '',
].join('\n');

const navButton = (page: Page, name: 'Preferences' | 'List' | 'Text') =>
  page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name, exact: true });

test('sub-300ms edits flush on local-error Save without sending replace, and survive popup-closing Escape while Escape cancels SwitchQuestion', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const replaces = await watchRequests(extension.worker, 'replace');
  const { popup } = await popupOnNewPage(extension, site);
  const view = await textViewInPopup(popup);

  // Type an invalid line and immediately Save within the 300ms coalescing window.
  await typeAtEnd(view, 'badline');
  await view.save.click();
  await expect(view.status).toHaveText('Not saved: 1 error');
  await expect(view.errors).toHaveCount(1);
  // Draft must already be flushed to storage, and no invalid `replace` was sent.
  expect((await storedDraft(extension.worker))?.text).toBe(`${DOC}badline`);
  expect(await replaces()).toEqual([]);
  expect((await extension.readStorage()).mappings).toBe(DOC);
  await checkFitAndAccessibility(popup);

  // Open SwitchQuestion (List over unsaved text): Escape cancels it without closing the popup.
  await navButton(popup, 'List').click();
  await expect(view.switchQuestion).toBeVisible();
  await popup.keyboard.press('Escape');
  await expect(view.switchQuestion).toHaveCount(0);
  expect(popup.isClosed()).toBe(false);

  // Type more and press Escape immediately within 300ms: popup waits for draft flush before closing.
  await typeAtEnd(view, '-more');
  await closingPopup(popup, () => popup.keyboard.press('Escape'));
  expect((await storedDraft(extension.worker))?.text).toBe(`${DOC}badline-more`);
});

test('Open in tab flushes sub-300ms edits, carries TextView active line (including lone-CR clean documents), and preserves DraftOffer + line on arrival', async ({ extension, site }) => {
  // Clean document with a lone CR inside stored line 1 (S14): line 2 in stored coordinates is `cal`.
  const loneCrDoc = 'mail  https://mail.example.com/ \\ note\rcontinued\ncal  https://cal.example.com/\ndocs  https://docs.example.com/\n';
  await extension.seedStorage({ mappings: loneCrDoc });
  const { popup } = await popupOnNewPage(extension, site);
  const view = await textViewInPopup(popup);
  // Put caret on `cal` (textarea line 3, stored line 2).
  await view.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('cal');
    area.focus();
    area.setSelectionRange(pos, pos);
  });
  const opened = extension.context.waitForEvent('page', { predicate: (page) => page.url().startsWith(extension.url('options.html')) });
  await closingPopup(popup, () => popup.getByRole('button', { name: 'Open in tab' }).click());
  const options = await opened;
  await expect(options).toHaveURL(extension.url('options.html#view=text&line=2'));
  const tabView = textView(options);
  await expect(tabView.area).toBeEditable();
  await expect.poll(() => caret(tabView.area)).toMatchObject({ focused: true, line: 3, wholeLine: true });
  await options.close();

  // Dirty sub-300ms edit on line 3: Open in tab flushes draft before handing off with line=3,
  // and OptionsPage resumes directly with "Unsaved draft restored" and line 3 selected.
  await extension.seedStorage({ mappings: DOC });
  const { popup: dirtyPopup } = await popupOnNewPage(extension, site);
  const dirtyView = await textViewInPopup(dirtyPopup);
  await dirtyView.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('docs');
    area.focus();
    area.setSelectionRange(pos, pos);
  });
  await dirtyPopup.keyboard.type('my-');
  const openedDirty = extension.context.waitForEvent('page', { predicate: (page) => page.url().startsWith(extension.url('options.html')) });
  await closingPopup(dirtyPopup, () => dirtyPopup.getByRole('button', { name: 'Open in tab' }).click());
  const dirtyOptions = await openedDirty;
  await expect(dirtyOptions).toHaveURL(extension.url('options.html#view=text&line=3'));
  const restoredView = textView(dirtyOptions);
  await expect(restoredView.area).toBeEditable();
  await expect(restoredView.keptOffer).toHaveCount(0);
  await expect(restoredView.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect(restoredView.discard).toBeVisible();
  expect((await storedDraft(extension.worker))?.text).toContain('my-docs');
  await expect.poll(() => caret(restoredView.area)).toMatchObject({ focused: true, line: 3, wholeLine: true });
  await checkAccessibilityInBothSchemes(dirtyOptions);
});

test('Open in tab and Open in text reuse an open same-window options tab (including active, multiple, repeated, post-Import, and foreign draft) while leaving another window untouched', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const optionsPage = await extension.context.newPage();
  await optionsPage.goto(extension.url('options.html#view=preferences'));
  const options = { page: optionsPage, ...textView(optionsPage) };
  await expect(options.page.getByRole('listbox', { name: 'Search order' })).toBeVisible();

  // 1. Open in text from popup row editor reuses the same-window options tab without creating a duplicate.
  const { popup: popup1 } = await popupOnNewPage(extension, site, 'Same window page');
  await popup1.keyboard.type('stack');
  const editor1 = await editSelectedRow(popup1);
  const beforeCount = (await extension.tabUrls()).filter((url) => url.startsWith(extension.url('options.html'))).length;
  expect(beforeCount).toBe(1);
  await closingPopup(popup1, () => editor1.openInText.click());
  await expect(options.page).toHaveURL(extension.url('options.html#view=text&line=4'));
  await expect(options.area).toBeEditable();
  await expect.poll(() => caret(options.area)).toMatchObject({ focused: true, line: 4, wholeLine: true });
  expect((await extension.tabUrls()).filter((url) => url.startsWith(extension.url('options.html')))).toHaveLength(1);

  // 2. Move caret to line 1 and repeat Open in text for line 4 while the options tab is already active:
  //    reuses the active tab, re-selects line 4, and closes the popup.
  await options.area.evaluate((area: HTMLTextAreaElement) => {
    area.focus();
    area.setSelectionRange(0, 0);
  });
  await expect.poll(() => caret(options.area)).toMatchObject({ line: 1 });
  const popupOnOptions = await extension.clickToolbarButton(options.page);
  await popupOnOptions.keyboard.type('stack');
  const editor2 = await editSelectedRow(popupOnOptions);
  await closingPopup(popupOnOptions, () => editor2.openInText.click());
  await expect(options.page).toHaveURL(extension.url('options.html#view=text&line=4'));
  await expect.poll(() => caret(options.area)).toMatchObject({ focused: true, line: 4, wholeLine: true });
  expect((await extension.tabUrls()).filter((url) => url.startsWith(extension.url('options.html')))).toHaveLength(1);

  // 3. Post-Import line jump on the already-mounted TextView selects the requested line.
  const importedDoc = 'one  https://one.example/\ntwo  https://two.example/\nthree  https://three.example/\nfour  https://four.example/\n';
  await importFile(options.page, 'imported.txt', Buffer.from(importedDoc, 'utf8'));
  await expect(options.area).toHaveValue(importedDoc);
  await expect.poll(() => caret(options.area)).toMatchObject({ line: 1 });
  const popupAfterImport = await extension.clickToolbarButton(options.page);
  await popupAfterImport.keyboard.type('wiki');
  const editor3 = await editSelectedRow(popupAfterImport);
  await closingPopup(popupAfterImport, () => editor3.openInText.click());
  await expect(options.page).toHaveURL(extension.url('options.html#view=text&line=5'));
  // Imported doc has 5 lines (line 5 is trailing empty line); line 5 is selected on the post-Import TextView.
  await expect.poll(() => caret(options.area)).toMatchObject({ focused: true, line: 5, wholeLine: true });

  // Clean up draft so next check starts clean.
  await options.discardChanges.click();
  await expect(options.area).toHaveValue(DOC);

  // 4. Multiple options.html tabs in the same window: Open in tab deterministically reuses one without adding a third.
  const secondOptions = await extension.context.newPage();
  await secondOptions.goto(extension.url('options.html#view=list'));
  await expect(listView(secondOptions).rows).toHaveCount(5);
  const { popup: popupMulti } = await popupOnNewPage(extension, site, 'Multi options page');
  await popupMulti.getByRole('button', { name: 'Settings' }).click();
  await navButton(popupMulti, 'List').click();
  await closingPopup(popupMulti, () => popupMulti.getByRole('button', { name: 'Open in tab' }).click());
  expect((await extension.tabUrls()).filter((url) => url.startsWith(extension.url('options.html')))).toHaveLength(2);
  await secondOptions.close();

  // 5. Foreign kept draft offered on OptionsPage when arriving at #view=text&line=2:
  //    DraftOffer stays visible and Discard selects line 2 on the stored document.
  await navButton(options.page, 'Preferences').click();
  await extension.seedStorage({
    mappings: DOC,
    draft: { text: `${DOC}foreign  https://foreign.example/\n`, base: DOC, time: Date.now(), view: 'foreign-view', number: 1 },
  });
  const { popup: popupForeign } = await popupOnNewPage(extension, site, 'Foreign draft page');
  await popupForeign.keyboard.type('cal');
  const editorForeign = await editSelectedRow(popupForeign);
  await closingPopup(popupForeign, () => editorForeign.openInText.click());
  await expect(options.page).toHaveURL(extension.url('options.html#view=text&line=2'));
  await expect(options.keptOffer).toBeVisible();
  await options.discard.click();
  await expect(options.area).toBeEditable();
  await expect.poll(() => caret(options.area)).toMatchObject({ focused: true, line: 2, wholeLine: true });

  // 5b. Dirty popup Open in tab into an already-open clean TextView resumes the flushed draft directly and selects line 3.
  await expect(options.area).toBeEditable();
  const { popup: popupCleanTab } = await popupOnNewPage(extension, site, 'Clean tab foreign draft');
  const popupText = await textViewInPopup(popupCleanTab);
  await popupText.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('docs');
    area.focus();
    area.setSelectionRange(pos, pos);
  });
  await popupCleanTab.keyboard.type('reused-');
  await closingPopup(popupCleanTab, () => popupCleanTab.getByRole('button', { name: 'Open in tab' }).click());
  await expect(options.page).toHaveURL(extension.url('options.html#view=text&line=3'));
  await expect(options.area).toBeEditable();
  await expect(options.keptOffer).toHaveCount(0);
  await expect(options.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect.poll(() => caret(options.area)).toMatchObject({ focused: true, line: 3, wholeLine: true });
  await options.discard.click();
  await expect(options.area).toHaveValue(DOC);

  // 6. Another browser window with options.html open is left untouched when the popup opens in its own window.
  const otherPageUrl = site.pageUrl('Other window page');
  const otherWindowId = await extension.worker.evaluate(async (url) => {
    const win = await chrome.windows.create({ url });
    return win?.id;
  }, otherPageUrl);
  expect(otherWindowId).toBeDefined();
  const otherPage = await expect
    .poll(() => extension.context.pages().find((p) => p.url() === otherPageUrl))
    .toBeTruthy()
    .then(() => extension.context.pages().find((p) => p.url() === otherPageUrl)!);
  const popupOtherWindow = await extension.clickToolbarButton(otherPage);
  await popupOtherWindow.getByRole('button', { name: 'Settings' }).click();
  const openedInOther = extension.context.waitForEvent('page', { predicate: (p) => p.url().startsWith(extension.url('options.html')) });
  await closingPopup(popupOtherWindow, () => popupOtherWindow.getByRole('button', { name: 'Open in tab' }).click());
  const otherOptions = await openedInOther;
  await expect(otherOptions).toHaveURL(extension.url('options.html#view=preferences'));
  // Original window's options tab is still untouched at #view=text&line=3.
  await expect(options.page).toHaveURL(extension.url('options.html#view=text&line=3'));
  const otherTabWindowId = await extension.worker.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({ url });
    return tabs.map((t) => t.windowId);
  }, extension.url('options.html'));
  expect(otherTabWindowId).toContain(otherWindowId);
  await otherOptions.close();
  await otherPage.close();
});

test('OptionsPage keeps location.hash in sync across view switches, accepted hashchange, and Stay/Escape-cancelled hashchange', async ({ extension }) => {
  await extension.seedStorage({ mappings: `${DOC}broken line\n` });
  const page = await extension.context.newPage();
  await page.goto(extension.url('options.html'));
  await expect(page.getByRole('listbox', { name: 'Search order' })).toBeVisible();

  // Switch to List -> hash updates -> Reload stays on List.
  await navButton(page, 'List').click();
  await expect(page).toHaveURL(extension.url('options.html#view=list'));
  await page.reload();
  await expect(listView(page).rows).toHaveCount(6);

  // Fix in text -> hash updates to #view=text&line=6 -> Reload stays on Text line 6.
  await page.getByRole('button', { name: 'Fix line 6 in text' }).click();
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=6'));
  const view = textView(page);
  await expect(view.area).toBeEditable();
  await expect.poll(() => caret(view.area)).toMatchObject({ focused: true, line: 6, wholeLine: true });

  // Live hashchange to another line on mounted TextView updates selection and hash.
  await page.evaluate(() => {
    location.hash = '#view=text&line=2';
  });
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=2'));
  await expect.poll(() => caret(view.area)).toMatchObject({ focused: true, line: 2, wholeLine: true });

  // Edit text, then trigger hashchange to #view=list -> Stay restores #view=text&line=2 -> Reload stays on Text!
  await typeAtEnd(view, 'extra  https://extra.example/\n');
  await page.evaluate(() => {
    location.hash = '#view=list';
  });
  await expect(view.switchQuestion).toBeVisible();
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=2'));
  await view.stay.click();
  await expect(view.switchQuestion).toHaveCount(0);
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=2'));

  // Trigger hashchange to #view=list again -> Escape restores #view=text&line=2 -> Reload stays on Text!
  await page.evaluate(() => {
    location.hash = '#view=list';
  });
  await expect(view.switchQuestion).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view.switchQuestion).toHaveCount(0);
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=2'));
  await page.reload();
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=2'));
  // Kept draft is offered on Text view after reload, confirming Reload stayed on Text.
  await expect(view.keptOffer).toBeVisible();
  await view.discard.click();
  await expect(view.area).toBeEditable();

  // Accepted hashchange to #view=preferences updates view and survives Reload.
  await page.evaluate(() => {
    location.hash = '#view=preferences';
  });
  await expect(page).toHaveURL(extension.url('options.html#view=preferences'));
  await expect(page.getByRole('listbox', { name: 'Search order' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('listbox', { name: 'Search order' })).toBeVisible();
  await checkAccessibilityInBothSchemes(page);
});
