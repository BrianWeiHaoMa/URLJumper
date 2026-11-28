// Popup background-tab jumps (G4, G5, G6, G15, R4), PageUp/PageDown and non-passive wheel navigation (F13, G3),
// post-navigation address-bar usage (G26, G28), and pure background reorder selection stability (G3).
import type { Page } from '@playwright/test';
import {
  addressBar,
  checkFitAndAccessibility,
  closingPopup,
  expect,
  popupOnNewPage,
  test,
  watchRequests,
  type LoadedExtension,
} from './extension.ts';

const SELECTED_ROW = '[role=option][aria-selected="true"]';
const selectedRowName = (popup: Page) => popup.locator(`${SELECTED_ROW} .row-name`);
const rowNames = (popup: Page) => popup.locator('[role=option] .row-name');
const searchBox = (popup: Page) => popup.getByRole('combobox');
const chip = (popup: Page) => popup.locator('.chip');

const tabsSince = (extension: LoadedExtension, before: ReadonlySet<Page>) =>
  extension.context.pages().filter((page) => !before.has(page) && !page.url().startsWith(extension.url('')));

async function tabWindowId(extension: LoadedExtension, url: string): Promise<number> {
  const windowId = await extension.worker.evaluate(async (target) => {
    const [tab] = await chrome.tabs.query({ url: target });
    return tab?.windowId;
  }, url);
  if (windowId === undefined) throw new Error(`no tab at ${url}`);
  return windowId;
}

async function activeTabUrl(extension: LoadedExtension, windowId: number): Promise<string | undefined> {
  return extension.worker.evaluate(async (id) => {
    const [tab] = await chrome.tabs.query({ active: true, windowId: id });
    return tab?.url;
  }, windowId);
}

test('Ctrl/Meta+Enter, Ctrl/Meta+click, and middle-click open inactive background tabs in both chip modes while keeping the popup open and ready for sequential opens', async ({
  extension,
  site,
}) => {
  const alpha = site.pageUrl('Alpha');
  const beta = site.pageUrl('Beta');
  const gamma = site.pageUrl('Gamma');
  const searchBase = site.pageUrl('Search');
  await extension.seedStorage({
    mappings: `alpha  ${alpha}\nbeta  ${beta}\ngamma  ${gamma}\nsrc  ${searchBase}?q=%s\n`,
  });

  for (const mode of ['new-tab', 'this-tab'] as const) {
    const { page, popup } = await popupOnNewPage(extension, site, `Opener ${mode}`);
    const openerUrl = page.url();
    const windowId = await tabWindowId(extension, openerUrl);
    if (mode === 'this-tab') {
      await chip(popup).click();
      await expect(chip(popup)).toHaveText('This tab');
    }

    const before = new Set(extension.context.pages());

    // 1. Ctrl+Enter opens alpha in a background tab and leaves the popup open and focused.
    await popup.keyboard.type('alpha');
    await expect(selectedRowName(popup)).toHaveText('alpha');
    await popup.keyboard.press('Control+Enter');
    await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([alpha]);
    expect(await extension.openPopups()).toBe(1);
    expect(await activeTabUrl(extension, windowId)).toBe(openerUrl);
    await expect(searchBox(popup)).toBeFocused();

    // 2. Meta+click opens beta in a background tab immediately after without reopening the popup.
    await searchBox(popup).fill('beta');
    await expect(selectedRowName(popup)).toHaveText('beta');
    await popup.getByRole('option').first().click({ modifiers: ['Meta'] });
    await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([alpha, beta]);
    expect(await extension.openPopups()).toBe(1);
    expect(await activeTabUrl(extension, windowId)).toBe(openerUrl);
    await expect(searchBox(popup)).toBeFocused();

    // 3. Middle-click opens gamma in a background tab and keeps focus in the search box.
    await searchBox(popup).fill('gamma');
    await expect(selectedRowName(popup)).toHaveText('gamma');
    await popup.getByRole('option').first().click({ button: 'middle' });
    await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([alpha, beta, gamma]);
    expect(await extension.openPopups()).toBe(1);
    expect(await activeTabUrl(extension, windowId)).toBe(openerUrl);
    await expect(searchBox(popup)).toBeFocused();

    // 4. Ctrl+Enter on an argument row opens the filled URL in a background tab.
    await searchBox(popup).fill('src hello world');
    await expect(selectedRowName(popup)).toHaveText('src');
    await popup.keyboard.press('Control+Enter');
    await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([alpha, beta, gamma, `${searchBase}?q=hello%20world`]);
    expect(await extension.openPopups()).toBe(1);
    expect(await activeTabUrl(extension, windowId)).toBe(openerUrl);

    await checkFitAndAccessibility(popup);
    await popup.close();
  }
});

test('guarded background triggers: non-middle auxclick, blank Ctrl+Enter, repeated Ctrl+Enter, held-back selection, Name row, and confirmation dismissal', async ({
  extension,
  site,
}) => {
  const one = site.pageUrl('One');
  const two = site.pageUrl('Two');
  const pageUrl = site.pageUrl('Host');
  const longName = 'z'.repeat(1200);
  await extension.seedStorage({
    mappings: `one  ${one}\ntwo  ${two}\n${longName}  ${pageUrl}\n`,
  });

  const page = await extension.context.newPage();
  await page.goto(pageUrl);
  const popup = await extension.clickToolbarButton(page);
  const jumps = await watchRequests(extension.worker, 'jump');

  // Blank box with nothing selected: Ctrl+Enter opens nothing.
  await popup.keyboard.press('Control+Enter');
  await popup.waitForTimeout(150);
  expect(await jumps()).toHaveLength(0);

  // Non-middle auxclick (button === 2) opens nothing.
  await popup.keyboard.type('one');
  await expect(selectedRowName(popup)).toHaveText('one');
  await popup.getByRole('option').first().dispatchEvent('auxclick', { button: 2, bubbles: true, cancelable: true });
  await popup.waitForTimeout(150);
  expect(await jumps()).toHaveLength(0);

  // Repeated Ctrl+Enter sends nothing.
  await popup.evaluate(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true, bubbles: true, cancelable: true }));
  });
  await popup.waitForTimeout(150);
  expect(await jumps()).toHaveLength(0);

  // Held-back out-of-view selection: Ctrl+Enter opens nothing.
  await popup.evaluate(() => {
    const view = document.querySelector('.view')!;
    view.scrollTop = view.scrollHeight;
  });
  await expect(popup.locator(SELECTED_ROW)).toHaveCount(0);
  await popup.keyboard.press('Control+Enter');
  await popup.waitForTimeout(150);
  expect(await jumps()).toHaveLength(0);

  // Background gestures on the Name row open the Name form without sending a jump.
  await searchBox(popup).fill('brandnew');
  await expect(popup.getByRole('option')).toHaveText('Name "brandnew" for this page');
  await popup.keyboard.press('Control+Enter');
  await expect(popup.getByRole('heading', { name: 'Name this page' })).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await popup.getByRole('option').click({ button: 'middle' });
  await expect(popup.getByRole('heading', { name: 'Name this page' })).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  expect(await jumps()).toHaveLength(0);

  // Save a mapping so an active Undo confirmation is shown, then middle-click a row: confirmation ends immediately.
  await popup.getByRole('option').click();
  await popup.getByRole('button', { name: 'Save' }).click();
  const undo = popup.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  const before = new Set(extension.context.pages());
  await popup.getByRole('option').first().click({ button: 'middle' });
  await expect(undo).toHaveCount(0);
  await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([one]);
  expect(await extension.openPopups()).toBe(1);
});

test('failed address-bar navigation records zero usage (G26, G28)', async ({ extension, site }) => {
  await extension.seedStorage({
    mappings: `crash  chrome://crash/\nworking  ${site.pageUrl('Working')}\n`,
    searchOrder: 'smart',
  });
  const requests = await extension.openRequestPage();
  const page = await extension.context.newPage();
  await page.goto(site.pageUrl('Start'));
  const bar = addressBar(extension.worker, requests);
  await bar.type('crash');
  await bar.enter('crash', 'currentTab');
  expect('usage' in (await extension.readStorage())).toBe(false);
});

test('pure background Smart-order and move reorders keep the selected row by key and in view, while membership changes start a new list (G3)', async ({
  extension,
  site,
}) => {
  const urls = Array.from({ length: 20 }, (_, i) => site.pageUrl(`M${i + 1}`));
  const rows = urls.map((url, i) => `m${i + 1}  ${url}`);
  await extension.seedStorage({ mappings: `${rows.join('\n')}\n`, searchOrder: 'smart' });
  const other = await extension.openRequestPage();
  const { popup } = await popupOnNewPage(extension, site);

  // Typed list at row 10 (m10): background jump on m20 promotes m20 to row 1 while keeping m10 selected and visible.
  await popup.keyboard.type('m');
  for (let i = 0; i < 9; i++) await popup.keyboard.press('ArrowDown');
  await expect(selectedRowName(popup)).toHaveText('m10');
  await expect(popup.locator('.cue')).toHaveText('3 more above · 10 more below');

  expect(await other.send({ kind: 'jump', name: 'm20', url: urls[19]!, argument: null, mode: 'new-tab', active: false })).toEqual({ kind: 'opened' });
  await expect(popup.locator('.cue')).toHaveText('4 more above · 9 more below');
  await expect(selectedRowName(popup)).toHaveText('m10');
  await expect.poll(() => rowNames(popup).allTextContents()).toContain('m10');

  // Background jump on m10 from the open popup itself promotes m10 to the top and keeps m10 selected and in view.
  await popup.keyboard.press('Control+Enter');
  await expect.poll(() => rowNames(popup).first().textContent()).toBe('m10');
  await expect(selectedRowName(popup)).toHaveText('m10');

  // Switching searchOrder to document is also a pure reorder: m10 stays selected and visible in the window.
  await extension.worker.evaluate(() => chrome.storage.local.set({ searchOrder: 'document' }));
  await expect(rowNames(popup)).toHaveText(['m4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10']);
  await expect(selectedRowName(popup)).toHaveText('m10');

  // Document-order move reorder keeps m10 selected as it moves ahead of m9.
  expect(await other.send({ kind: 'move', line: 10, text: rows[9]!, direction: 'up' })).toMatchObject({ kind: 'applied' });
  await expect(rowNames(popup)).toHaveText(['m4', 'm5', 'm6', 'm7', 'm8', 'm10', 'm9']);
  await expect(selectedRowName(popup)).toHaveText('m10');

  // Membership-changing insert resets selection to the new top match.
  await extension.worker.evaluate(() => chrome.storage.local.set({ searchOrder: 'smart' }));
  expect(await other.send({ kind: 'insert', name: 'm', url: site.pageUrl('Exact M'), note: '', heading: null })).toMatchObject({ kind: 'applied' });
  await expect(selectedRowName(popup)).toHaveText('m');

  // On a Down-selected blank box, a background reorder follows the selected mapping by key.
  await searchBox(popup).fill('');
  await popup.keyboard.press('ArrowDown');
  const firstSelected = await selectedRowName(popup).textContent();
  expect(firstSelected).toBe('m');
  expect(await other.send({ kind: 'jump', name: 'm15', url: urls[14]!, argument: null, mode: 'new-tab', active: false })).toEqual({ kind: 'opened' });
  await expect.poll(() => rowNames(popup).first().textContent()).toBe('m15');
  await expect(selectedRowName(popup)).toHaveText('m');
  await checkFitAndAccessibility(popup);
});

test('PageDown and PageUp step by seven without wrapping, and leave a blank box unselected (F13, G3)', async ({ extension, site }) => {
  const urls = Array.from({ length: 20 }, (_, i) => site.pageUrl(`M${i + 1}`));
  const rows = urls.map((url, i) => `m${i + 1}  ${url}`);
  await extension.seedStorage({ mappings: `${rows.join('\n')}\n` });
  const { popup } = await popupOnNewPage(extension, site);
  const jumps = await watchRequests(extension.worker, 'jump');

  // Blank box: PageDown moves the 7-row window while keeping nothing selected; Enter opens nothing, ArrowUp is a no-op.
  await expect(rowNames(popup)).toHaveText(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
  await popup.keyboard.press('PageDown');
  await expect(rowNames(popup)).toHaveText(['m8', 'm9', 'm10', 'm11', 'm12', 'm13', 'm14']);
  await expect(popup.locator(SELECTED_ROW)).toHaveCount(0);
  await popup.keyboard.press('Enter');
  await popup.keyboard.press('ArrowUp');
  await expect(popup.locator(SELECTED_ROW)).toHaveCount(0);
  expect(await jumps()).toHaveLength(0);
  await popup.keyboard.press('ArrowDown');
  await expect(selectedRowName(popup)).toHaveText('m8');

  // Typed list: PageDown / PageUp step selection and window by 7 without wrapping.
  await popup.keyboard.type('m');
  await expect(selectedRowName(popup)).toHaveText('m1');
  await popup.keyboard.press('PageDown');
  await expect(selectedRowName(popup)).toHaveText('m8');
  await expect(rowNames(popup)).toHaveText(['m8', 'm9', 'm10', 'm11', 'm12', 'm13', 'm14']);
  await popup.keyboard.press('PageDown');
  await expect(selectedRowName(popup)).toHaveText('m15');
  await popup.keyboard.press('PageDown');
  await expect(selectedRowName(popup)).toHaveText('m20');
  await popup.keyboard.press('PageDown');
  await expect(selectedRowName(popup)).toHaveText('m20');
  await popup.keyboard.press('PageUp');
  await expect(selectedRowName(popup)).toHaveText('m13');

  const before = new Set(extension.context.pages());
  await closingPopup(popup, () => popup.keyboard.press('Enter'));
  await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([urls[12]!]);
});

test('non-passive wheel over .rows-area and unscrolled .cue moves the virtual window without .view snap-back, resets on direction/query change, updates Enter target, and chains at ends', async ({
  extension,
  site,
}) => {
  const urls = Array.from({ length: 12 }, (_, i) => site.pageUrl(`M${i + 1}`));
  const rows = urls.map((url, i) => `m${i + 1}  ${url}`);
  const pageUrl = site.pageUrl('Wheel Host');
  const longThisPage = `${'p'.repeat(900)}  ${pageUrl}`;
  await extension.seedStorage({ mappings: `${rows.join('\n')}\n${longThisPage}\n` });

  const page = await extension.context.newPage();
  await page.goto(pageUrl);
  const popup = await extension.clickToolbarButton(page);
  await popup.keyboard.type('m');
  await expect(rowNames(popup)).toHaveText(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
  await expect(popup.locator('.cue')).toHaveText('5 more below');

  // Confirm .view is scrollable because of the long ThisPage below the rows.
  expect(await popup.evaluate(() => {
    const view = document.querySelector('.view')!;
    return view.scrollHeight > view.clientHeight;
  })).toBe(true);

  const dispatchWheel = (selector: string, deltaY: number) =>
    popup.evaluate(
      ({ selector, deltaY }) => {
        const target = document.querySelector(selector)!;
        const event = new WheelEvent('wheel', { deltaY, deltaMode: 0, bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return { defaultPrevented: event.defaultPrevented, scrollTop: document.querySelector('.view')!.scrollTop };
      },
      { selector, deltaY },
    );

  // Wheeling down over .rows-area prevents default and keeps .view.scrollTop at 0 (no snap-back).
  const step1 = await dispatchWheel('.rows-area', 80);
  expect(step1).toEqual({ defaultPrevented: true, scrollTop: 0 });
  await expect(rowNames(popup)).toHaveText(['m3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
  await expect(selectedRowName(popup)).toHaveText('m3');

  // Wheeling over .cue while .view.scrollTop === 0 also moves the virtual window with defaultPrevented === true.
  const step2 = await dispatchWheel('.cue', 40);
  expect(step2).toEqual({ defaultPrevented: true, scrollTop: 0 });
  await expect(rowNames(popup)).toHaveText(['m4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10']);
  await expect(selectedRowName(popup)).toHaveText('m4');

  // Direction reversal resets leftover accumulator: +25px down then -40px up moves up 1 row immediately.
  await dispatchWheel('.rows-area', 25);
  await dispatchWheel('.rows-area', -40);
  await expect(rowNames(popup)).toHaveText(['m3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
  await expect(selectedRowName(popup)).toHaveText('m4');

  // Query edit resets leftover accumulator: +25px down, edit query back to 'm', +25px down does not step.
  await dispatchWheel('.rows-area', 25);
  await searchBox(popup).fill('m1');
  await searchBox(popup).fill('m');
  await expect(rowNames(popup)).toHaveText(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
  await dispatchWheel('.rows-area', 25);
  await expect(rowNames(popup)).toHaveText(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);

  // Wheel to the bottom of the virtual window, then verify chaining to .view (defaultPrevented === false).
  await dispatchWheel('.rows-area', 400);
  await expect(rowNames(popup)).toHaveText(['m6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm12']);
  await expect(selectedRowName(popup)).toHaveText('m6');
  const atBottom = await dispatchWheel('.rows-area', 80);
  expect(atBottom.defaultPrevented).toBe(false);

  // Real pointer wheel at bottom chains to .view and scrolls to ThisPage.
  const box = await popup.locator('.rows-area').boundingBox();
  await popup.mouse.move(box!.x + 40, box!.y + 40);
  await popup.mouse.wheel(0, 200);
  await expect.poll(() => popup.evaluate(() => document.querySelector('.view')!.scrollTop)).toBeGreaterThan(0);

  // Scroll .view back to 0 and verify Enter opens the wheeled window's selected row (m6).
  await popup.evaluate(() => {
    document.querySelector('.view')!.scrollTop = 0;
  });
  await expect(selectedRowName(popup)).toHaveText('m6');
  await checkFitAndAccessibility(popup);
  const before = new Set(extension.context.pages());
  await closingPopup(popup, () => popup.keyboard.press('Enter'));
  await expect.poll(() => tabsSince(extension, before).map((tab) => tab.url())).toEqual([urls[5]!]);
});
