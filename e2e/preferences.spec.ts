// Preferences, as the popup's settings and the options page both show them (In use, "Preferences"): the search
// order (G2, G27) with *Reset learned order* through the worker (R1), the theme (F3, F15), the view the popup's
// settings open on, the keyword (F6, N10), and the shortcuts as Chrome has assigned them (E6). Nothing is
// stored until the user chooses.
import type { Page } from '@playwright/test';
import {
  assignShortcut,
  checkFitAndAccessibility,
  closingPopup,
  expect,
  followTabFocus,
  popupOnNewPage,
  recordWorkerCalls,
  refuseWorkerStorage,
  shownTheme,
  slowWorkerReads,
  test,
  type LoadedExtension,
} from './extension.ts';

const DOC = 'a  https://a.example/\nb  https://b.example/\nc  https://c.example/\n';
const KEY = { a: 'a\nhttps://a.example/', b: 'b\nhttps://b.example/', c: 'c\nhttps://c.example/' };
const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';

const footer = (popup: Page) => popup.locator('footer');
const order = (page: Page) => page.getByRole('listbox', { name: 'Search order' });
const theme = (page: Page) => page.getByRole('listbox', { name: 'Theme' });
const opensOn = (page: Page) => page.getByRole('listbox', { name: 'Popup settings open on' });
const shownView = (page: Page) => page.getByRole('navigation', { name: 'Settings views' }).locator('[aria-current="page"]');
const chosen = (choice: ReturnType<typeof order>) => choice.getByRole('option', { selected: true });
const reset = (page: Page) => page.getByRole('button', { name: 'Reset learned order' });
const listed = (popup: Page) => popup.locator('[role=option] .row-name');

async function settingsInPopup(extension: LoadedExtension, site: Parameters<typeof popupOnNewPage>[1], title?: string) {
  const { page, popup } = await popupOnNewPage(extension, site, title);
  await popup.getByRole('button', { name: 'Settings' }).click();
  await expect(order(popup)).toBeFocused();
  return { page, popup };
}

async function optionsPage(extension: LoadedExtension) {
  const page = await extension.context.newPage();
  await page.goto(extension.url('options.html'));
  await expect(order(page)).toBeVisible();
  return page;
}

test('with no preference stored, both hosts show Document order, System, and Preferences, and opening either stores nothing', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  // The options page opens first, so it takes no focus from the popup.
  const changes = await extension.watchStorage();
  const options = await optionsPage(extension);
  const { popup } = await settingsInPopup(extension, site);
  for (const page of [popup, options]) {
    await expect(chosen(order(page))).toHaveText('Document order');
    await expect(chosen(theme(page))).toHaveText('System');
    await expect(chosen(opensOn(page))).toHaveText('Preferences');
  }
  await checkFitAndAccessibility(popup);
  await popup.waitForTimeout(500);
  expect(await changes()).toEqual([]);
  expect(await extension.readStorage()).toEqual({ mappings: DOC });
});

test('the order chosen in the popup is stored and the list back in search and the next popup follow it; one chosen on the options page shows in the next popup', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart', usage: { [KEY.c]: [Date.now() - 60_000] } });
  const options = await optionsPage(extension);
  const { page, popup } = await settingsInPopup(extension, site);
  await expect(chosen(order(popup))).toHaveText('Smart order');
  // The arrow keys choose; past either end nothing changes.
  await popup.keyboard.press('ArrowRight');
  await popup.keyboard.press('ArrowLeft');
  await expect(chosen(order(popup))).toHaveText('Document order');
  expect((await extension.readStorage()).searchOrder).toBe('document');
  await popup.keyboard.press('ArrowLeft');
  await expect(chosen(order(options))).toHaveText('Document order');
  expect((await extension.readStorage()).searchOrder).toBe('document');
  await checkFitAndAccessibility(popup);

  await popup.getByRole('button', { name: 'Back' }).click();
  await expect(listed(popup)).toHaveText(['a', 'b', 'c']);
  await popup.close();
  const reopened = await extension.clickToolbarButton(page);
  await expect(listed(reopened)).toHaveText(['a', 'b', 'c']);
  await reopened.close();

  await order(options).getByRole('option', { name: 'Smart order' }).click();
  expect((await extension.readStorage()).searchOrder).toBe('smart');
  const next = await extension.clickToolbarButton(page);
  await expect(listed(next)).toHaveText(['c', 'a', 'b']);
});

test('Reset learned order has the worker remove the usage: the view says so, the Smart-order list is in line order, and a jump then records its use alone', async ({ extension, site }) => {
  const now = Date.now();
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart', usage: { [KEY.b]: [now - 120_000], [KEY.c]: [now - 60_000] } });
  const { popup } = await settingsInPopup(extension, site);
  const calls = await recordWorkerCalls(extension.worker);
  await reset(popup).focus();
  await expect(footer(popup)).toHaveText('Enter asks to confirm resetting the learned order');
  await popup.keyboard.press('Enter');
  await expect(popup.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await popup.getByRole('button', { name: 'Confirm reset', exact: true }).focus();
  await expect(footer(popup)).toHaveText('Enter removes the learned order');
  await popup.keyboard.press('Enter');
  await expect(popup.getByRole('status')).toHaveText('Learned order removed.');
  expect(await extension.readStorage()).toEqual({ mappings: DOC, searchOrder: 'smart' });
  expect(await calls()).toEqual([['storage.remove', 'usage']]);
  await expect(chosen(order(popup))).toHaveText('Smart order');
  await checkFitAndAccessibility(popup);

  await popup.getByRole('button', { name: 'Back' }).click();
  await expect(listed(popup)).toHaveText(['a', 'b', 'c']);
  await popup.keyboard.press('ArrowDown');
  await closingPopup(popup, () => popup.keyboard.press('Enter'));
  await expect.poll(async () => Object.keys(((await extension.readStorage()).usage ?? {}) as object)).toEqual([KEY.a]);
});

test('a reset made while a jump awaits the worker runs after it, and no learned usage is left of either', async ({ extension, site }) => {
  const now = Date.now();
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart', usage: { [KEY.a]: [now - 120_000], [KEY.b]: [now - 60_000] } });
  // The other page opens first, so it takes no focus from the popup.
  const other = await extension.openRequestPage();
  const { popup } = await settingsInPopup(extension, site);
  const calls = await recordWorkerCalls(extension.worker);
  // The jump reads the usage first; held there, it keeps the worker's queue until it is answered.
  await slowWorkerReads(extension.worker, 'usage', 1_500);
  const jumped = other.send({ kind: 'jump', name: 'a', url: 'https://a.example/', argument: null, mode: 'new-tab', active: false });
  await popup.waitForTimeout(200);
  await reset(popup).click();
  await popup.getByRole('button', { name: 'Confirm reset', exact: true }).click();
  await expect(footer(popup)).toHaveText('Resetting · Enter does nothing until it is done');
  const resetting = popup.getByRole('button', { name: 'Resetting…', exact: true });
  await expect(resetting).toHaveAttribute('aria-disabled', 'true');
  await checkFitAndAccessibility(popup);
  expect(await jumped).toEqual({ kind: 'opened' });
  await expect(popup.getByRole('status')).toHaveText('Learned order removed.');
  await expect(footer(popup)).toHaveText('Enter does nothing · no learned order to reset');
  expect('usage' in (await extension.readStorage())).toBe(false);
  expect((await calls()).map(([call]) => call)).toEqual(['storage.set', 'storage.remove']);
});

test('a reset the worker cannot carry out says so with Chrome\'s message and leaves the usage', async ({ extension, site }) => {
  const usage = { [KEY.b]: [Date.now() - 60_000] };
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart', usage });
  const { popup } = await settingsInPopup(extension, site);
  await refuseWorkerStorage(extension.worker, 'remove', 'IO error: the disk is full.');
  await reset(popup).click();
  await popup.getByRole('button', { name: 'Confirm reset', exact: true }).click();
  await expect(popup.getByRole('alert')).toHaveText('The learned order was not reset. Chrome said: IO error: the disk is full.');
  await expect(popup.getByRole('status')).toHaveCount(0);
  expect((await extension.readStorage()).usage).toEqual(usage);
  await checkFitAndAccessibility(popup);
});

test('Light, Dark, and System chosen in the popup store light, dark, and no key, and the popup and an open options page show each at once', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await optionsPage(extension);
  const { popup } = await settingsInPopup(extension, site);
  const changes = await extension.watchStorage();
  const both = [popup, options];

  for (const [label, stored, shown] of [
    ['Dark', 'dark', 'dark'],
    ['Light', 'light', 'light'],
  ] as const) {
    await theme(popup).getByRole('option', { name: label }).click();
    for (const page of both) {
      await expect(chosen(theme(page))).toHaveText(label);
      await expect.poll(() => shownTheme(page)).toBe(shown);
    }
    expect((await extension.readStorage()).themePref).toBe(stored);
  }
  await checkFitAndAccessibility(popup);

  // System is no key, and follows the system's scheme.
  await theme(popup).getByRole('option', { name: 'System' }).click();
  for (const page of both) await expect(chosen(theme(page))).toHaveText('System');
  expect('themePref' in (await extension.readStorage())).toBe(false);
  for (const colorScheme of ['dark', 'light'] as const) {
    for (const page of both) {
      await page.emulateMedia({ colorScheme });
      await expect.poll(() => shownTheme(page)).toBe(colorScheme);
    }
  }
  for (const page of both) await page.emulateMedia({ colorScheme: null });
  expect((await changes()).map((change) => change.themePref)).toEqual([{ newValue: 'dark' }, { oldValue: 'dark', newValue: 'light' }, { oldValue: 'light' }]);

  // A theme chosen on the options page shows in the next popup.
  await closingPopup(popup, () => popup.keyboard.press('Escape'));
  await theme(options).getByRole('option', { name: 'Dark' }).click();
  await expect.poll(() => shownTheme(options)).toBe('dark');
  const next = await settingsInPopup(extension, site, 'After the theme changed');
  expect(await shownTheme(next.popup)).toBe('dark');
  await expect(chosen(theme(next.popup))).toHaveText('Dark');
});

test("List and Text chosen for the popup's settings store list and text, Preferences no key, and the next popup's settings open on each; the options page still opens on Preferences", async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await optionsPage(extension);
  const { page, popup } = await settingsInPopup(extension, site);
  const changes = await extension.watchStorage();

  await opensOn(popup).focus();
  await expect(footer(popup)).toHaveText('The arrow keys choose · Enter does nothing');
  await popup.keyboard.press('ArrowRight');
  for (const host of [popup, options]) await expect(chosen(opensOn(host))).toHaveText('List');
  expect((await extension.readStorage()).popupSettingsView).toBe('list');
  // The settings already open stay on the view shown.
  await expect(shownView(popup)).toHaveText('Preferences');
  await checkFitAndAccessibility(popup);

  await closingPopup(popup, () => popup.keyboard.press('Escape'));
  const onList = await extension.clickToolbarButton(page);
  await onList.getByRole('button', { name: 'Settings' }).click();
  await expect(shownView(onList)).toHaveText('List');
  await expect(onList.getByRole('region', { name: 'List' })).toBeVisible();
  await checkFitAndAccessibility(onList);
  await closingPopup(onList, () => onList.keyboard.press('Escape'));

  // Chosen on the options page, which opens on Preferences whatever the popup's settings open on.
  await opensOn(options).getByRole('option', { name: 'Text' }).click();
  expect((await extension.readStorage()).popupSettingsView).toBe('text');
  await options.reload();
  await expect(shownView(options)).toHaveText('Preferences');
  await expect(chosen(opensOn(options))).toHaveText('Text');
  const onText = await extension.clickToolbarButton(page);
  await onText.getByRole('button', { name: 'Settings' }).click();
  await expect(shownView(onText)).toHaveText('Text');
  await expect(onText.getByRole('region', { name: 'Text' })).toBeVisible();
  await checkFitAndAccessibility(onText);

  // Preferences is no key, and the next popup's settings open on it, on its first control.
  await onText.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'Preferences' }).click();
  await opensOn(onText).getByRole('option', { name: 'Preferences' }).click();
  for (const host of [onText, options]) await expect(chosen(opensOn(host))).toHaveText('Preferences');
  expect('popupSettingsView' in (await extension.readStorage())).toBe(false);
  expect((await changes()).filter((change) => 'popupSettingsView' in change).map((change) => change.popupSettingsView)).toEqual([{ newValue: 'list' }, { oldValue: 'list', newValue: 'text' }, { oldValue: 'text' }]);
  await closingPopup(onText, () => onText.keyboard.press('Escape'));
  const onPreferences = await settingsInPopup(extension, site, 'After the view changed');
  await expect(shownView(onPreferences.popup)).toHaveText('Preferences');
});

test("a choice Chrome refuses to store leaves the stored one shown and says so with Chrome's message", async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await settingsInPopup(extension, site);
  await extension.fillStorage(10);
  await theme(popup).getByRole('option', { name: 'Dark' }).click();
  await expect(popup.getByRole('alert')).toHaveText(/^The Dark theme was not stored\. Chrome said: \S/);
  await expect(chosen(theme(popup))).toHaveText('System');
  await order(popup).focus();
  await popup.keyboard.press('ArrowRight');
  await expect(popup.getByRole('alert')).toHaveText(/^Smart order was not stored\. Chrome said: \S/);
  await expect(chosen(order(popup))).toHaveText('Document order');
  await opensOn(popup).getByRole('option', { name: 'List' }).click();
  await expect(popup.getByRole('alert')).toHaveText(/^Opening on List was not stored\. Chrome said: \S/);
  await expect(chosen(opensOn(popup))).toHaveText('Preferences');
  const stored = await extension.readStorage();
  expect('themePref' in stored || 'searchOrder' in stored || 'popupSettingsView' in stored).toBe(false);
  await checkFitAndAccessibility(popup);
});

test('the keyword shows as uj, as text in both hosts and in no field', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await optionsPage(extension);
  const { popup } = await settingsInPopup(extension, site);
  for (const page of [popup, options]) {
    const section = page.getByRole('region', { name: 'Address bar' });
    await expect(section).toContainText("In Chrome's address bar, type uj and a space, then a name.");
    await expect(section.locator('kbd')).toHaveText('uj');
    await expect(page.getByRole('textbox')).toHaveCount(0);
  }
});

test("both hosts show the shortcuts Chrome has assigned, a reassigned one included and an unassigned one as not set, and open Chrome's shortcuts page", async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  await assignShortcut(extension.context, extension.id, 'open-new-tab', 'Alt+J');
  const options = await optionsPage(extension);
  const { popup } = await settingsInPopup(extension, site);
  const expected = [
    ['Open URLJumper; Enter opens in a new tab', 'Alt+J'],
    ['Open URLJumper; Enter opens in this tab', 'Alt+M'],
    // Chrome keeps Alt+Shift+N for itself here, so it assigned none (E6).
    ['Name this page in URLJumper', 'No shortcut set'],
  ];
  for (const page of [popup, options]) {
    await expect
      .poll(() => page.locator('.shortcut').evaluateAll((rows) => rows.map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent])))
      .toEqual(expected);
    await expect(page.locator('.shortcut dd').nth(2)).toHaveClass('shortcut-unset');
    await expect(page.locator('.shortcuts-hint')).toHaveText('Chrome reserves Alt+Shift+N; + and right-click work without a shortcut.');
  }
  await checkFitAndAccessibility(popup);

  const button = popup.getByRole('button', { name: 'Change shortcuts in Chrome' });
  await button.focus();
  await expect(footer(popup)).toHaveText("Enter opens Chrome's shortcuts page");
  await closingPopup(popup, () => popup.keyboard.press('Enter'));
  await expect.poll(async () => (await extension.tabUrls()).filter((url) => url === SHORTCUTS_PAGE)).toHaveLength(1);
  await options.getByRole('button', { name: 'Change shortcuts in Chrome' }).click();
  await expect.poll(async () => (await extension.tabUrls()).filter((url) => url === SHORTCUTS_PAGE)).toHaveLength(2);
});

test("an open options page shows a shortcut changed on Chrome's page once the user is back on it", async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await optionsPage(extension);
  await followTabFocus(options);
  const newTabKey = () => options.locator('.shortcut dd').first().textContent();
  await expect.poll(newTabKey).toBe('Alt+N');
  await options.getByRole('button', { name: 'Change shortcuts in Chrome' }).click();
  await expect.poll(async () => (await extension.tabUrls()).filter((url) => url === SHORTCUTS_PAGE)).toHaveLength(1);
  await expect.poll(() => options.evaluate(() => document.hasFocus())).toBe(false);
  await assignShortcut(extension.context, extension.id, 'open-new-tab', 'Alt+J');
  expect(await newTabKey()).toBe('Alt+N');

  // Back on the options page's tab, as a click on it brings the user.
  await extension.worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    await chrome.tabs.update(tab!.id!, { active: true });
  }, extension.url('options.html'));
  await expect.poll(() => options.evaluate(() => document.hasFocus())).toBe(true);
  await expect.poll(newTabKey).toBe('Alt+J');
});

test('Preferences pre-renders all three shortcut rows with stable height across chrome.commands.getAll() resolution and hides the hint once all are set', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await extension.context.newPage();
  await options.addInitScript(() => {
    const original = chrome.commands.getAll.bind(chrome.commands);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    (window as unknown as { __releaseCommands: () => void }).__releaseCommands = release;
    chrome.commands.getAll = (() => gate.then(() => original())) as typeof chrome.commands.getAll;
  });
  await options.goto(extension.url('options.html'));
  await expect(order(options)).toBeVisible();
  await expect(options.locator('.shortcut')).toHaveCount(3);
  const before = await options.evaluate(() => ({
    listHeight: Math.round(document.querySelector('.shortcuts')!.getBoundingClientRect().height),
    buttonTop: Math.round(document.querySelector('.shortcuts ~ button')!.getBoundingClientRect().top),
  }));
  await options.evaluate(() => (window as unknown as { __releaseCommands: () => void }).__releaseCommands());
  await expect(options.locator('.shortcut dd').first()).toHaveText('Alt+N');
  const after = await options.evaluate(() => ({
    listHeight: Math.round(document.querySelector('.shortcuts')!.getBoundingClientRect().height),
    buttonTop: Math.round(document.querySelector('.shortcuts ~ button')!.getBoundingClientRect().top),
  }));
  expect(after).toEqual(before);
  await expect(options.locator('.shortcuts-hint')).toBeVisible();

  await assignShortcut(extension.context, extension.id, 'name-this-page', 'Alt+Shift+K');
  await options.reload();
  await options.evaluate(() => (window as unknown as { __releaseCommands: () => void }).__releaseCommands());
  await expect(options.locator('.shortcut dd').nth(2)).toHaveText('Alt+Shift+K');
  await expect(options.locator('.shortcuts-hint')).toHaveCount(0);
});
