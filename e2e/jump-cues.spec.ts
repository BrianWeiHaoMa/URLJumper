// Interactive control states, argument-row slot/pill visibility, mode-chip and pencil cues, Preferences
// in-popup shortcuts, and macOS Ctrl+E pass-through (G5, G6, G7, G32, P1, R7).
import type { Locator, Page } from '@playwright/test';
import {
  checkFitAndAccessibility,
  exampleFromSpecification,
  expect,
  focusDrawn,
  nameForm,
  popupOnNewPage,
  rowEditor,
  rowPencils,
  test,
} from './extension.ts';

const bg = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
const boxShadow = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).boxShadow);

test('selected search and SectionChoice rows draw a 3px accent bar; hover, selected+hover, active, disabled, and pencil hover-mirror states are distinct', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: exampleFromSpecification() });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.keyboard.type('a');
  const rows = popup.getByRole('option');
  const first = rows.first();
  const second = rows.nth(1);
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(second).toHaveAttribute('aria-selected', 'false');

  // Selected row has a 3px inset accent bar; unselected does not.
  expect(await boxShadow(first)).toContain('inset');
  expect(await boxShadow(first)).toContain('3px');
  expect(await boxShadow(second)).toBe('none');

  // Resting, hover, selected, selected+hover, and active fills are distinct.
  const restBg = await bg(second);
  const selectedBg = await bg(first);
  expect(selectedBg).not.toBe(restBg);

  await second.hover();
  const hoverBg = await bg(second);
  expect(hoverBg).not.toBe(restBg);
  expect(hoverBg).not.toBe(selectedBg);

  await first.hover();
  const selectedHoverBg = await bg(first);
  expect(selectedHoverBg).not.toBe(selectedBg);
  expect(selectedHoverBg).not.toBe(hoverBg);

  // Borderless pencils at rest mirror hover to their row (selected and unselected) and gain a hover fill.
  const firstPencil = rowPencils(popup).first();
  const secondPencil = rowPencils(popup).nth(1);
  expect(await secondPencil.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  expect(await secondPencil.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgba(0, 0, 0, 0)');

  await secondPencil.hover();
  expect(await bg(second)).toBe(hoverBg);
  // The hovered pencil stands out from its lit row.
  expect(await bg(secondPencil)).not.toBe('rgba(0, 0, 0, 0)');
  expect(await bg(secondPencil)).not.toBe(hoverBg);

  await firstPencil.hover();
  expect(await bg(first)).toBe(selectedHoverBg);
  expect(await bg(firstPencil)).not.toBe(selectedHoverBg);

  // Pressing mouse down on a selected row switches from selected-hover to active (move off before up so it does not jump).
  await first.hover();
  await popup.mouse.down();
  const selectedActiveBg = await bg(first);
  await popup.mouse.move(0, 0);
  await popup.mouse.up();
  expect(selectedActiveBg).not.toBe(selectedHoverBg);

  // Filtering away a hovered pencil clears mirrored hover when its row returns.
  await secondPencil.hover();
  expect(await bg(second)).toBe(hoverBg);
  await popup.getByRole('combobox').fill('zzzzz-no-match');
  // Move the pointer off the unmounted pencil's coordinates so Chromium's hit-test does not re-hover it on remount.
  await popup.mouse.move(0, 0);
  await popup.getByRole('combobox').fill('a');
  expect(await bg(popup.getByRole('option').nth(1))).toBe(restBg);

  // Active/pressed button differs from hover; disabled button has transparent fill.
  const chip = popup.getByRole('button', { name: /New tab mode/ });
  const chipRest = await bg(chip);
  await chip.hover();
  const chipHover = await bg(chip);
  expect(chipHover).not.toBe(chipRest);
  await popup.mouse.down();
  const chipActive = await bg(chip);
  await popup.mouse.up();
  expect(chipActive).not.toBe(chipHover);

  // SectionChoice selected row also shows the 3px inset accent bar, and disabled Save uses transparent fill.
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');
  expect(await bg(form.save)).toBe('rgba(0, 0, 0, 0)');
  const selectedSection = form.sections.getByRole('option', { selected: true });
  expect(await boxShadow(selectedSection)).toContain('inset');
  expect(await boxShadow(selectedSection)).toContain('3px');
  await checkFitAndAccessibility(popup);
});

test('settings nav tabs and preference choices keep constant width across active states', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: exampleFromSpecification() });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.getByRole('button', { name: 'Settings' }).click();

  const navButtons = popup.getByRole('navigation', { name: 'Settings views' }).getByRole('button');
  const widths = (locator: Locator) => locator.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));

  const navBefore = await widths(navButtons);
  await navButtons.nth(1).click();
  expect(await widths(navButtons)).toEqual(navBefore);
  await navButtons.nth(2).click();
  expect(await widths(navButtons)).toEqual(navBefore);
  await navButtons.first().click();
  expect(await widths(navButtons)).toEqual(navBefore);

  const orderOptions = popup.getByRole('listbox', { name: 'Search order' }).getByRole('option');
  const orderBefore = await widths(orderOptions);
  await orderOptions.nth(1).click();
  expect(await widths(orderOptions)).toEqual(orderBefore);
  await orderOptions.first().click();
  expect(await widths(orderOptions)).toEqual(orderBefore);

  await checkFitAndAccessibility(popup);
});

test('F11 example %s slots stay visible inside .row-url, and long argument pills truncate clear of pencils in search and editor', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: exampleFromSpecification() });
  const { popup } = await popupOnNewPage(extension, site);

  for (const aliasName of ['yt', 'wiki']) {
    await popup.getByRole('combobox').fill(aliasName);
    const row = popup.getByRole('option').first();
    const visible = await row.evaluate((el) => {
      const url = el.querySelector('.row-url')!.getBoundingClientRect();
      const mark = el.querySelector('mark.slot')!.getBoundingClientRect();
      return mark.width > 0 && mark.left >= url.left - 0.5 && mark.right <= url.right + 0.5;
    });
    expect(visible).toBe(true);
    await expect(row.locator('.row-line').first().locator('.row-tag')).toHaveText('Space + text → %s');
  }
  await checkFitAndAccessibility(popup);

  // Long name and long argument: pill truncates cleanly without colliding with the pencil or failing checkFit.
  const longName = `alias-${'n'.repeat(80)}`;
  const longArg = `incident response ${'detail '.repeat(30).trim()}`;
  await extension.seedStorage({ mappings: `${longName}  https://search.example/?q=%s\n` });
  await popup.getByRole('combobox').fill(`${longName} ${longArg}`);
  const row = popup.getByRole('option').first();
  await expect(row.locator('.row-argument')).toContainText('→ incident response');
  const clearOfPencil = await popup.evaluate(() => {
    const line = document.querySelector('[role=option] .row-line')!;
    const pencil = document.querySelector('.row-pencil-slot button')!.getBoundingClientRect();
    return [...line.children].every((child) => child.getBoundingClientRect().right <= pencil.left);
  });
  expect(clearOfPencil).toBe(true);
  await checkFitAndAccessibility(popup);

  await rowPencils(popup).first().click();
  const editor = rowEditor(popup);
  await expect(editor.header.locator('.row-argument')).toContainText('→ incident response');
  await checkFitAndAccessibility(popup);
});

test('mode chip distinguishes This tab with tooltip, pencils advertise Ctrl+E, Preferences lists in-popup keys, and FirstRun omits them', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: exampleFromSpecification() });
  const { popup } = await popupOnNewPage(extension, site);
  const chip = popup.locator('.chip');

  const newTabBg = await bg(chip);
  const newTabBorder = await chip.evaluate((el) => getComputedStyle(el).borderTopColor);
  await expect(chip).toHaveAttribute('title', 'Click to switch to This tab, or use Shift+Enter');

  await chip.click();
  await expect(chip).toHaveText('This tab');
  await expect(chip).toHaveAttribute('title', 'Click to switch to New tab, or use Shift+Enter');
  expect(await bg(chip)).not.toBe(newTabBg);
  expect(await chip.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe(newTabBorder);
  // Pointer click on chip leaves no focus ring (:focus-visible), while search box stays focused.
  await expect(popup.getByRole('combobox')).toBeFocused();
  expect(await focusDrawn(popup)).toBe(true);

  // Only the selected row's pencil advertises Edit (Ctrl+E) and aria-keyshortcuts="Control+E".
  await popup.keyboard.press('ArrowDown');
  const firstPencil = rowPencils(popup).first();
  const secondPencil = rowPencils(popup).nth(1);
  await expect(firstPencil).toHaveAttribute('title', 'Edit (Ctrl+E)');
  await expect(firstPencil).toHaveAttribute('aria-keyshortcuts', 'Control+E');
  await expect(secondPencil).toHaveAttribute('title', 'Edit');
  await expect(secondPencil).not.toHaveAttribute('aria-keyshortcuts');

  // Footer stays one steady line.
  const footerHeight = await popup.locator('footer').evaluate((el) => el.getBoundingClientRect().height);
  expect(footerHeight).toBeLessThanOrEqual(40);
  await checkFitAndAccessibility(popup);

  // Preferences -> Shortcuts lists Ctrl+E, Shift+Enter, and Ctrl/⌘+Enter.
  await popup.getByRole('button', { name: 'Settings' }).click();
  const inPopup = popup.locator('.in-popup-shortcut');
  await expect(inPopup).toHaveCount(3);
  expect(await inPopup.evaluateAll((rows) => rows.map((r) => [r.querySelector('dt')!.textContent, r.querySelector('dd')!.textContent]))).toEqual([
    ['Edit selected mapping', 'Ctrl+E'],
    ['Open in the other tab mode', 'Shift+Enter'],
    ['Open in a background tab', 'Ctrl/⌘+Enter'],
  ]);
  await checkFitAndAccessibility(popup);

  // FirstRun omits in-popup shortcuts so it stays compact.
  await extension.seedStorage({});
  await popup.getByRole('button', { name: 'Back' }).click();
  await expect(popup.getByRole('heading', { name: 'No mappings yet' })).toBeVisible();
  await expect(popup.locator('.in-popup-shortcut')).toHaveCount(0);
  await checkFitAndAccessibility(popup);
});

test('on macOS Ctrl+E passes through when no editable visible row is selected and still edits a selected mapping row', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: exampleFromSpecification() });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.evaluate(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  });

  const dispatchCtrlE = (page: Page) =>
    page.evaluate(() => {
      const event = new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    });

  // Blank search box: nothing selected -> Ctrl+E passes through.
  expect(await dispatchCtrlE(popup)).toBe(false);

  // Name row selected -> Ctrl+E passes through.
  await popup.getByRole('combobox').fill('no-such-mapping');
  await expect(popup.getByRole('option')).toHaveText(['Name "no-such-mapping" for this page']);
  expect(await dispatchCtrlE(popup)).toBe(false);

  // Editable mapping row selected -> Ctrl+E is prevented and opens the editor.
  await popup.getByRole('combobox').fill('mail');
  await expect(popup.getByRole('option')).toHaveCount(1);
  expect(await dispatchCtrlE(popup)).toBe(true);
  await expect(rowEditor(popup).name).toHaveValue('mail');

  // FirstRun -> Ctrl+E passes through.
  await extension.seedStorage({});
  await rowEditor(popup).cancel.click();
  await expect(popup.getByRole('heading', { name: 'No mappings yet' })).toBeVisible();
  expect(await dispatchCtrlE(popup)).toBe(false);
});
