// Primary and destructive action hierarchy, row editor button grouping, per-field Copy Tab order,
// List inline editor line heading, safe Import default, and inline-confirmed Reset learned order
// (G19, G27, G31, G32, L2, R1, R7).
import type { Locator, Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  editSelectedRow,
  expect,
  focusDrawn,
  importFile,
  listViewIn,
  listViewOnOptionsPage,
  nameForm,
  popupOnNewPage,
  recordWorkerCalls,
  rowEditor,
  SETTINGS_HOSTS,
  slowWorkerReads,
  test,
  textView,
  textViewIn,
  typeAtEnd,
} from './extension.ts';

const DOC = 'mail  https://mail.example/\ncal  https://cal.example/\nnews  https://news.example/\n';
const KEY = { mail: 'mail\nhttps://mail.example/', cal: 'cal\nhttps://cal.example/' };

/** Resolved computed RGB of a CSS custom property on :root, using a temporary probe element. */
async function tokenColor(page: Page, token: string, property: 'color' | 'backgroundColor'): Promise<string> {
  return page.evaluate(
    ({ token, property }) => {
      const probe = document.createElement('span');
      probe.style[property] = `var(${token})`;
      document.body.append(probe);
      const resolved = getComputedStyle(probe)[property];
      probe.remove();
      return resolved;
    },
    { token, property },
  );
}

/** Visible buttons on `page` currently painted with any accent fill token (`--bg-accent*`). */
async function filledPrimaryButtons(page: Page): Promise<string[]> {
  const accents = await Promise.all(['--bg-accent', '--bg-accent-hover', '--bg-accent-active'].map((token) => tokenColor(page, token, 'backgroundColor')));
  return page.evaluate((accents) => {
    const filled = new Set(accents);
    return [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => {
        const box = button.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && filled.has(getComputedStyle(button).backgroundColor);
      })
      .map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim());
  }, accents);
}

async function expectAlertColor(page: Page, locator: Locator) {
  const alertColor = await tokenColor(page, '--text-alert', 'color');
  await expect(locator).toHaveCSS('color', alertColor);
}

test('each enabled view highlights its one active primary button in brand indigo and drops fill when disabled', async ({ extension, site }) => {
  // FirstRun: Name this page is the single filled primary button in Light and Dark.
  await extension.seedStorage({});
  const first = await popupOnNewPage(extension, site, 'Primary FirstRun');
  for (const colorScheme of ['light', 'dark'] as const) {
    await first.popup.emulateMedia({ colorScheme });
    expect(await filledPrimaryButtons(first.popup)).toEqual(['Name this page']);
    const onAccent = await tokenColor(first.popup, '--text-on-accent', 'color');
    await expect(first.popup.getByRole('button', { name: 'Name this page' })).toHaveCSS('color', onAccent);
  }
  await first.popup.emulateMedia({ colorScheme: null });
  await first.popup.getByRole('button', { name: 'Name this page' }).focus();
  expect(await focusDrawn(first.popup)).toBe(true);
  await checkFitAndAccessibility(first.popup);

  // NameForm: pristine empty Name disables Save (no filled button); valid Name fills Save alone.
  await first.popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(first.popup);
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');
  expect(await filledPrimaryButtons(first.popup)).toEqual([]);
  await form.name.fill('home');
  await expect(form.save).toHaveAttribute('aria-disabled', 'false');
  expect(await filledPrimaryButtons(first.popup)).toEqual(['Save']);
  await checkFitAndAccessibility(first.popup);
  await first.popup.close();

  // TextView & SwitchQuestion: Save fills alone when enabled; SwitchQuestion fills Save and switch alone (never two).
  const { page, view, check } = await textViewIn('popup', extension, site, { mappings: DOC });
  expect(await filledPrimaryButtons(page)).toEqual(['Save']);
  await typeAtEnd(view, 'extra  https://extra.example/\n');
  await page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'List', exact: true }).click();
  await expect(view.switchQuestion).toBeVisible();
  await expect(view.save).toHaveAttribute('aria-disabled', 'true');
  expect(await filledPrimaryButtons(page)).toEqual(['Save and switch']);
  await check();
});

test('popup search row editor groups [Save] [Cancel] … [Delete] without stranding Cancel, uses alert styling, and puts Copy stops after inputs', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site, 'Row editor layout');
  await popup.keyboard.type('mail');
  const editor = await editSelectedRow(popup);

  // One filled primary button (Save); Delete separated to the right on row 1 in alert styling.
  expect(await filledPrimaryButtons(popup)).toEqual(['Save']);
  await expectAlertColor(popup, editor.delete);
  const saveBox = (await editor.save.boundingBox())!;
  const cancelBox = (await editor.cancel.boundingBox())!;
  const deleteBox = (await editor.delete.boundingBox())!;
  const copyLinkBox = (await editor.copyLink.boundingBox())!;
  const openInTextBox = (await editor.openInText.boundingBox())!;
  expect(Math.abs(cancelBox.y - saveBox.y)).toBeLessThan(2);
  expect(Math.abs(deleteBox.y - saveBox.y)).toBeLessThan(2);
  expect(cancelBox.x).toBeGreaterThan(saveBox.x + saveBox.width);
  expect(deleteBox.x).toBeGreaterThan(cancelBox.x + cancelBox.width + 20);
  // Secondary actions sit together on row 2; Cancel is never orphaned alone.
  expect(Math.abs(openInTextBox.y - copyLinkBox.y)).toBeLessThan(2);
  expect(copyLinkBox.y).toBeGreaterThan(saveBox.y + saveBox.height);

  // Invalid name drops Save's accent fill.
  await editor.name.fill('');
  await expect(editor.save).toHaveAttribute('aria-disabled', 'true');
  expect(await filledPrimaryButtons(popup)).toEqual([]);
  await editor.name.fill('mail');
  await expect(editor.save).toHaveAttribute('aria-disabled', 'false');

  // Exact Tab order in popup RowEditor: Name -> URL -> Note -> Copy name -> Copy URL -> Copy note -> Save -> Cancel -> Delete.
  await editor.name.focus();
  const expected = [editor.url, editor.note, editor.copyName, editor.copyUrl, editor.copyNote, editor.save, editor.cancel, editor.delete];
  for (const control of expected) {
    await popup.keyboard.press('Tab');
    await expect(control).toBeFocused();
  }
  await checkFitAndAccessibility(popup);
});

for (const host of SETTINGS_HOSTS) {
  test(`in the ${host}, List inline editor names "Editing line N" across moves and groups [Save] [Cancel] … [Delete]`, async ({ extension, site }) => {
    const { page: activePage, view, check } = await listViewIn(host, extension, site, { mappings: DOC });

    await view.pencil('cal').click();
    const editor = rowEditor(activePage);
    await expect(activePage.locator('.list-editor-heading')).toHaveText('Editing line 2');
    // Editing the Name field does not obscure which line Delete removes.
    await editor.name.fill('renamed');
    await expect(activePage.locator('.list-editor-heading')).toHaveText('Editing line 2');
    await expectAlertColor(activePage, editor.delete);

    const saveBox = (await editor.save.boundingBox())!;
    const cancelBox = (await editor.cancel.boundingBox())!;
    const deleteBox = (await editor.delete.boundingBox())!;
    expect(Math.abs(cancelBox.y - saveBox.y)).toBeLessThan(2);
    expect(Math.abs(deleteBox.y - saveBox.y)).toBeLessThan(2);
    expect(deleteBox.x).toBeGreaterThan(cancelBox.x + cancelBox.width + 20);
    await check();

    // Moving the line updates the heading's line number.
    await editor.moveUp.click();
    await expect(activePage.locator('.list-editor-heading')).toHaveText('Editing line 1');
    // An external insert above the edited line also updates the heading to the resolved line number.
    await extension.seedStorage({ mappings: `top  https://top.example/\n${(await extension.readStorage()).mappings}` });
    await expect(activePage.locator('.list-editor-heading')).toHaveText('Editing line 2');
    await check();
  });
}

test('options Add mapping keeps Copy buttons visually beside each field while Tab walks Name -> URL -> Note then Copy buttons', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const view = await listViewOnOptionsPage(extension);
  await view.addMapping.click();
  const form = nameForm(view.page);
  await expect(form.name).toBeFocused();
  for (const [input, copy] of [
    [form.name, form.copyName],
    [form.url, form.copyUrl],
    [form.note, form.copyNote],
  ] as const) {
    const fieldBox = (await input.boundingBox())!;
    const copyBox = (await copy.boundingBox())!;
    expect(copyBox.x).toBeGreaterThanOrEqual(fieldBox.x + fieldBox.width);
    expect(copyBox.y).toBeLessThan(fieldBox.y + fieldBox.height);
    expect(copyBox.y + copyBox.height).toBeGreaterThan(fieldBox.y);
  }
  for (const control of [form.url, form.note, form.copyName, form.copyUrl, form.copyNote]) {
    await view.page.keyboard.press('Tab');
    await expect(control).toBeFocused();
  }
  await checkAccessibilityInBothSchemes(view.page);
});

test('Import over unsaved text focuses Keep first so reflexive Enter preserves edits, and destructive offers use alert styling', async ({ extension, site }) => {
  const { page, view, check } = await textViewIn('popup', extension, site, { mappings: DOC });
  const typed = `${DOC}unsaved  https://unsaved.example/\n`;
  await typeAtEnd(view, 'unsaved  https://unsaved.example/\n');
  await importFile(page, 'incoming.txt', Buffer.from('other  https://other.example/\n'));

  const keep = page.getByRole('button', { name: 'Keep the unsaved text', exact: true });
  const replace = page.getByRole('button', { name: 'Replace it with the file', exact: true });
  await expect(keep).toBeFocused();
  await expect(view.keptOffer).toContainText('Your unsaved text from');
  await expect(view.keptOffer).toContainText('Importing incoming.txt replaces it.');
  await expectAlertColor(page, replace);
  await check();

  // Reflexive Enter keeps the unsaved text instead of destroying it.
  await page.keyboard.press('Enter');
  await expect(view.keptOffer).toHaveCount(0);
  await expect(view.area).toHaveValue(typed);
  await expect(view.area).toBeEditable();

  // Reopen Text view in the same session: restored-draft Discard carries alert styling, and a new tab's DraftOffer Discard does too.
  await page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'Preferences', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'Text', exact: true }).click();
  await expect(view.area).toBeEditable();
  await expect(view.dirtyLabel).toHaveText('Unsaved draft restored');
  await expectAlertColor(page, view.discard);
  await check();
  const tab = await extension.context.newPage();
  await tab.goto(extension.url('options.html#view=text'));
  const tabView = textView(tab);
  await expect(tabView.keptOffer).toBeVisible();
  await expectAlertColor(tab, tabView.discard);
  await tab.close();
});

test('Reset learned order disables when usage is empty and writes nothing', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart' });
  const { popup } = await popupOnNewPage(extension, site, 'Reset empty');
  await popup.getByRole('button', { name: 'Settings' }).click();
  const reset = popup.getByRole('button', { name: 'Reset learned order' });
  const calls = await recordWorkerCalls(extension.worker);
  await expect(reset).toHaveAttribute('aria-disabled', 'true');
  await reset.click({ force: true });
  await reset.focus();
  await popup.keyboard.press('Enter');
  await expect(popup.getByRole('button', { name: 'Confirm reset' })).toHaveCount(0);
  expect(await calls()).toEqual([]);
  await checkFitAndAccessibility(popup);
});

test('Reset learned order arms inline Cancel/Confirm without shifting Shortcuts, guards repeat Enter, and stays pending across preference changes', async ({ extension, site }) => {
  const now = Date.now();
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart', usage: { [KEY.mail]: [now - 60_000], [KEY.cal]: [now - 120_000] } });
  const other = await extension.openRequestPage();
  const { popup } = await popupOnNewPage(extension, site, 'Reset populated');
  await popup.getByRole('button', { name: 'Settings' }).click();
  const reset = popup.getByRole('button', { name: 'Reset learned order' });
  const confirm = popup.getByRole('button', { name: 'Confirm reset', exact: true });
  const cancel = popup.getByRole('button', { name: 'Cancel', exact: true });
  const shortcutsHeading = popup.getByRole('heading', { name: 'Shortcuts' });
  const calls = await recordWorkerCalls(extension.worker);

  await expect(reset).toHaveAttribute('aria-disabled', 'false');
  const yIdle = (await shortcutsHeading.boundingBox())!.y;

  // Arming writes nothing, focuses Cancel, styles Confirm reset in alert color, and does not shift Shortcuts.
  await reset.focus();
  await popup.keyboard.press('Enter');
  await expect(cancel).toBeFocused();
  await expect(confirm).toBeVisible();
  await expectAlertColor(popup, confirm);
  expect((await shortcutsHeading.boundingBox())!.y).toBe(yIdle);
  expect(await calls()).toEqual([]);
  await checkFitAndAccessibility(popup);

  // Repeated Enter on Confirm reset is prevented by guardRepeat and does not trigger reset.
  await confirm.focus();
  const repeatPrevented = await confirm.evaluate((el) => !el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true, bubbles: true })));
  expect(repeatPrevented).toBe(true);
  expect(await calls()).toEqual([]);

  // Cancel disarms without writing and returns focus to Reset learned order.
  await cancel.click();
  await expect(confirm).toHaveCount(0);
  await expect(reset).toBeFocused();
  expect((await shortcutsHeading.boundingBox())!.y).toBe(yIdle);
  expect(await calls()).toEqual([]);
  expect('usage' in (await extension.readStorage())).toBe(true);

  // While reset is pending, changing Theme via choose() does not clear resetting or unlock Reset.
  await slowWorkerReads(extension.worker, 'usage', 1_500);
  const jumped = other.send({ kind: 'jump', name: 'mail', url: 'https://mail.example/', argument: null, mode: 'new-tab', active: false });
  await popup.waitForTimeout(200);
  await reset.click();
  await confirm.click();
  const resetting = popup.getByRole('button', { name: 'Resetting…', exact: true });
  await expect(resetting).toHaveAttribute('aria-disabled', 'true');
  expect((await shortcutsHeading.boundingBox())!.y).toBe(yIdle);
  await popup.getByRole('listbox', { name: 'Theme' }).getByRole('option', { name: 'Dark' }).click();
  await expect(resetting).toHaveAttribute('aria-disabled', 'true');
  expect(await jumped).toEqual({ kind: 'opened' });

  // Done: inline status inside .settings-action keeps Shortcuts Y identical and disables Reset.
  await expect(popup.getByRole('status')).toHaveText('Learned order removed.');
  await expect(reset).toHaveAttribute('aria-disabled', 'true');
  expect((await shortcutsHeading.boundingBox())!.y).toBe(yIdle);
  expect('usage' in (await extension.readStorage())).toBe(false);
  await checkFitAndAccessibility(popup);
});
