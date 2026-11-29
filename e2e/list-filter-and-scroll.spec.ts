// List view sticky filter bar, "N unreadable" pill, section jump, *Add mapping* Cancel scroll retention,
// *Fix line N in text* return placement, and off-screen Undo expiry without scroll yank (F14, G4, G7, G12,
// G15, G16, G31, G32, L2, R4, R7).
import type { Locator, Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  closingPopup,
  expect,
  lineConfirmation,
  listView,
  listViewIn,
  listViewInPopup,
  listViewOnOptionsPage,
  nameForm,
  popupOnNewPage,
  rowEditor,
  SETTINGS_HOSTS,
  test,
  textView,
  type SettingsHost,
} from './extension.ts';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name, exact: true });
const footer = (page: Page) => page.locator('footer');
const filterInput = (page: Page) => page.getByRole('textbox', { name: 'Filter list', exact: true });
const sectionJump = (page: Page) => page.getByRole('combobox', { name: 'Jump to section', exact: true });
const unreadablePill = (page: Page) => page.locator('.list-filter-pill');

function makeLargeDoc(): string {
  const lines: string[] = ['\\ Alpha'];
  for (let i = 1; i <= 70; i += 1) {
    const note = i === 12 ? '  \\ quarterly ledger note' : '';
    lines.push(`m${String(i).padStart(3, '0')}  https://alpha.example/item-${i}${note}`);
  }
  lines.push('broken-alpha-raw');
  lines.push('\\ Shared');
  for (let i = 71; i <= 145; i += 1) {
    lines.push(`m${String(i).padStart(3, '0')}  https://shared-one.example/item-${i}`);
  }
  lines.push('\\ Shared');
  for (let i = 146; i <= 215; i += 1) {
    lines.push(`m${String(i).padStart(3, '0')}  https://shared-two.example/item-${i}`);
  }
  lines.push('broken-tail-raw');
  return `${lines.join('\n')}\n`;
}

async function scrollOffset(page: Page, host: SettingsHost): Promise<number> {
  return page.evaluate((h) => {
    if (h === 'popup') return document.querySelector<HTMLElement>('.popup .view')!.scrollTop;
    return window.scrollY;
  }, host);
}

async function scrollToRow(page: Page, host: SettingsHost, line: number): Promise<number> {
  return page.evaluate(
    ({ h, targetLine }) => {
      const row = document.querySelector<HTMLElement>(`li[data-line="${targetLine}"]`)!;
      if (h === 'popup') {
        const view = document.querySelector<HTMLElement>('.popup .view')!;
        view.scrollTop = Math.max(0, row.offsetTop - 80);
        return view.scrollTop;
      }
      window.scrollTo(0, Math.max(0, row.getBoundingClientRect().top + window.scrollY - 180));
      return window.scrollY;
    },
    { h: host, targetLine: line },
  );
}

async function stickyBottom(page: Page, host: SettingsHost): Promise<number> {
  return page.evaluate((h) => {
    const bar = document.querySelector<HTMLElement>('.list-filter-bar')!.getBoundingClientRect();
    if (h === 'popup') return bar.bottom;
    const header = document.querySelector<HTMLElement>('.options-header')!.getBoundingClientRect();
    return Math.max(header.bottom, bar.bottom);
  }, host);
}

async function elementTop(locator: Locator): Promise<number> {
  return locator.evaluate((el) => el.getBoundingClientRect().top);
}

test('filtering 200+ lines by name, URL, note, raw unreadable text, and line number preserves headings, true line numbers, open RowEditor, and confirmation lifecycle', async ({
  extension,
}) => {
  const doc = makeLargeDoc();
  await extension.seedStorage({ mappings: doc });
  const other = await extension.openRequestPage();

  const view = await listViewOnOptionsPage(extension);
  const { page } = view;
  const input = filterInput(page);

  // Confirm 2 unreadable lines exist -> pill shows "2 unreadable".
  await expect(unreadablePill(page)).toHaveText('2 unreadable');
  await expect(unreadablePill(page)).toHaveAttribute('aria-pressed', 'false');

  // Filter by name
  await input.fill('m214');
  await expect(view.names).toHaveText(['m214']);
  await expect(view.numbers).toHaveText(['218']);
  await expect(view.headings).toHaveText(['Shared']);
  await expect(view.list).toHaveAttribute('data-digits', '3');

  // Filter by URL
  await input.fill('shared-one.example/item-75');
  await expect(view.names).toHaveText(['m075']);
  await expect(view.numbers).toHaveText(['78']);
  await expect(view.headings).toHaveText(['Shared']);

  // Filter by note
  await input.fill('quarterly ledger');
  await expect(view.names).toHaveText(['m012']);
  await expect(view.numbers).toHaveText(['13']);
  await expect(view.headings).toHaveText(['Alpha']);

  // Filter by raw unreadable text
  await input.fill('broken-tail');
  await expect(view.raw).toHaveText(['broken-tail-raw']);
  await expect(view.numbers).toHaveText(['220']);

  // Filter by 1-based line number (never renumbered)
  await input.fill('219');
  await expect(view.names).toHaveText(['m215']);
  await expect(view.numbers).toHaveText(['219']);

  // Open RowEditor on m215, then change filter to something that does not match m215: editor stays visible and edits survive.
  await view.pencil('m215').click();
  const editor = rowEditor(page);
  await editor.note.fill('kept while filtering');
  await input.fill('m001');
  await expect(view.editor).toHaveCount(1);
  await expect(editor.note).toHaveValue('kept while filtering');
  await editor.save.click();
  await expect(view.editor).toHaveCount(0);
  await expect(lineConfirmation(page).text).toContainText('Changed "m215"');

  // Passive storage.onChanged reread preserves live Confirmation.
  expect(await other.send({ kind: 'insert', name: 'passive', url: 'https://passive.example/', note: '', heading: null })).toMatchObject({ kind: 'applied' });
  await expect(lineConfirmation(page).text).toContainText('Changed "m215"');

  // Explicit user filter action ends live Confirmation (G15).
  await input.fill('m002');
  await expect(lineConfirmation(page).text).toHaveCount(0);

  // "N unreadable" pill filters to unreadable rows, and auto-releases when the last unreadable line is fixed.
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await unreadablePill(page).click();
  await expect(unreadablePill(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(view.unreadableRows).toHaveCount(2);
  await expect(view.mappingRows).toHaveCount(0);
  await checkAccessibilityInBothSchemes(page);

  // Fix both unreadable lines from another view -> pill disappears and unreadable mode auto-releases.
  const current = (await extension.readStorage()).mappings as string;
  const cleaned = current
    .replace('broken-alpha-raw', 'fixedalpha  https://fixed-alpha.example/')
    .replace('broken-tail-raw', 'fixedtail  https://fixed-tail.example/');
  expect(await other.send({ kind: 'replace', base: current, text: cleaned })).toMatchObject({ kind: 'applied' });
  await expect(unreadablePill(page)).toHaveCount(0);
  await expect(view.mappingRows).toHaveCount(218);
  await page.close();
});

for (const host of SETTINGS_HOSTS) {
  test(`in the ${host}, section jump reveals filtered-out and duplicate-named sections below sticky headers without opening a URL, and Tab/Shift+Tab stay clear of sticky bars`, async ({
    extension,
    site,
  }) => {
    const doc = makeLargeDoc();
    const { page, view, check } = await listViewIn(host, extension, site, { mappings: doc });
    if (host === 'options page') await page.setViewportSize({ width: 1100, height: 520 });
    const tabsBefore = await extension.tabUrls();

    // Filter out the second "Shared" section, then jump to it via the section jump picker.
    await filterInput(page).fill('m001');
    await expect(view.headings).toHaveText(['Alpha']);
    await sectionJump(page).selectOption({ label: 'Shared (line 149)' });

    // Filter cleared, exact second "Shared" heading is focused and sits cleanly below sticky headers.
    await expect(filterInput(page)).toHaveValue('');
    const targetHeading = page.locator('li.list-heading[data-heading-line="149"] .list-heading-text');
    await expect(targetHeading).toBeFocused();
    const headingTop = await elementTop(targetHeading);
    const barBottom = await stickyBottom(page, host);
    expect(headingTop).toBeGreaterThanOrEqual(barBottom - 1);

    // No navigation occurred (G4, R4).
    expect(await extension.tabUrls()).toEqual(tabsBefore);

    // Tab and Shift+Tab keep focused controls clear of sticky headers.
    await page.keyboard.press('Tab');
    await expect(view.pencil('m146')).toBeFocused();
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Shift+Tab');
      const activeTop = await page.evaluate(() => document.activeElement!.getBoundingClientRect().top);
      const limit = await stickyBottom(page, host);
      expect(activeTop).toBeGreaterThanOrEqual(limit - 1);
    }

    if (host === 'popup') {
      // Verify popup footer Enter text on each filter control (L2).
      await filterInput(page).focus();
      await expect(footer(page)).toHaveText('Enter does nothing');
      await filterInput(page).fill('m001');
      await page.getByRole('button', { name: 'Clear', exact: true }).focus();
      await expect(footer(page)).toHaveText('Enter clears the filter');
      await unreadablePill(page).focus();
      await expect(footer(page)).toHaveText('Enter filters to unreadable lines');
      await unreadablePill(page).click();
      await expect(footer(page)).toHaveText('Enter turns off the unreadable filter');
      await sectionJump(page).focus();
      await expect(footer(page)).toHaveText('Enter chooses a section');
      await check();
    } else {
      await filterInput(page).fill('m001');
      await check();
    }
  });

  test(`in the ${host}, *Add mapping* -> Cancel from row 150 restores scroll, and *Fix line N in text* returns to the repaired row after prepend and declined Stay`, async ({
    extension,
    site,
  }) => {
    const doc = makeLargeDoc();
    const { page, view } = await listViewIn(host, extension, site, { mappings: doc });
    if (host === 'options page') await page.setViewportSize({ width: 1100, height: 520 });

    // 1. Scroll to row 150, open header *Add mapping* by real pointer click, then Cancel -> scroll offset is restored.
    const beforeAdd = await scrollToRow(page, host, 155);
    expect(beforeAdd).toBeGreaterThan(200);
    const addBox = (await view.addMapping.boundingBox())!;
    await page.mouse.click(addBox.x + addBox.width / 2, addBox.y + addBox.height / 2);
    await expect(nameForm(page).name).toBeFocused();
    await nameForm(page).cancel.click();
    await expect(view.addForm).toHaveCount(0);
    const afterCancel = await scrollOffset(page, host);
    expect(Math.abs(afterCancel - beforeAdd)).toBeLessThanOrEqual(4);

    // 2. From "2 unreadable" mode, click *Fix line 220 in text*, prepend 2 lines above and repair both unreadable lines,
    //    hit List while unsaved -> Stay -> then Save and switch -> returns to repaired line 222 revealed in List.
    await unreadablePill(page).click();
    await expect(view.unreadableRows).toHaveCount(2);
    await page.getByRole('button', { name: 'Fix line 220 in text', exact: true }).click();
    const text = textView(page);
    await expect(text.area).toBeVisible();
    const original = await text.area.inputValue();
    const edited = `prep1  https://prep1.example/\nprep2  https://prep2.example/\n${original
      .replace('broken-alpha-raw', 'repairedalpha  https://repaired-alpha.example/')
      .replace('broken-tail-raw', 'repairedtail  https://repaired.example/')}appended1  https://appended.example/\n`;
    await text.area.fill(edited);

    // Trigger SwitchQuestion and decline with Stay -> pending List return must survive.
    await nav(page, 'List').click();
    await expect(text.switchQuestion).toBeVisible();
    await text.stay.click();
    await expect(text.switchQuestion).toHaveCount(0);

    // Now accept via Save and switch -> returns to List, reveals repaired row at line 222, focuses its pencil.
    await nav(page, 'List').click();
    await text.saveAndSwitch.click();
    await expect(view.pencil('repairedtail')).toBeFocused();
    await expect(view.pencil('repairedtail')).toBeInViewport();
    const repairedTop = await elementTop(view.pencil('repairedtail'));
    expect(repairedTop).toBeGreaterThanOrEqual((await stickyBottom(page, host)) - 1);

    // One-shot: visiting Preferences and returning to List does NOT jump back down to line 222.
    await nav(page, 'Preferences').click();
    await nav(page, 'List').click();
    await expect(view.list).toBeVisible();
    expect(await scrollOffset(page, host)).toBeLessThan(100);
  });
}

test('Escape in popup List filter input closes the popup when no editor or form is open', async ({ extension, site }) => {
  const doc = '\\ Alpha\nm001  https://a.example/1\nbroken-raw\n\\ Beta\nm002  https://b.example/2\n';
  await extension.seedStorage({ mappings: doc });
  const { popup } = await popupOnNewPage(extension, site);
  await listViewInPopup(popup);
  await filterInput(popup).fill('m001');
  await expect(filterInput(popup)).toBeFocused();
  await checkFitAndAccessibility(popup);
  await closingPopup(popup, () => popup.keyboard.press('Escape'));
});

test.describe('125% displayScale popup List filter fit', () => {
  test.use({ displayScale: 1.25 });

  test('filtered popup List view with unreadable pill and section jump fits cleanly at 125% scale', async ({ extension, site }) => {
    const doc = '\\ Alpha\nm001  https://a.example/1\nbroken-raw\n\\ Beta\nm002  https://b.example/2\n';
    await extension.seedStorage({ mappings: doc });
    const { popup } = await popupOnNewPage(extension, site);
    await listViewInPopup(popup);
    await checkFitAndAccessibility(popup);
    await filterInput(popup).fill('m002');
    await checkFitAndAccessibility(popup);
  });
});

test('wheeling 150 rows away from either a focused pencil or a focused Undo button holds scroll steady when Undo expires', async ({
  extension,
}) => {
  test.slow();
  await extension.seedStorage({ mappings: makeLargeDoc() });
  const view = await listViewOnOptionsPage(extension);
  const { page } = view;
  await page.setViewportSize({ width: 1100, height: 520 });

  // Case 1: Save line 4 (m003) -> focused pencil stays on line 4 -> wheel 150 rows down -> Undo expires -> scrollY stays steady.
  await view.pencil('m003').click();
  await rowEditor(page).note.fill('updated');
  await rowEditor(page).save.click();
  await expect(lineConfirmation(page).undo).toBeVisible();
  await expect(view.pencil('m003')).toBeFocused();

  const scrolledPencil = await scrollToRow(page, 'options page', 160);
  expect(scrolledPencil).toBeGreaterThan(2000);
  // Wait for the 10-second Undo confirmation to expire.
  await expect(lineConfirmation(page).text).toHaveCount(0, { timeout: 15_000 });
  const afterPencilExpiry = await scrollOffset(page, 'options page');
  expect(Math.abs(afterPencilExpiry - scrolledPencil)).toBeLessThan(120);

  // Case 2: Delete line 5 (m004) -> focused Undo button sits at top -> wheel 150 rows down -> Undo expires -> scrollY stays steady and focus moves to a visible control.
  await page.evaluate(() => window.scrollTo(0, 0));
  await view.pencil('m004').click();
  await rowEditor(page).delete.click();
  await expect(lineConfirmation(page).undo).toBeFocused();

  const scrolledUndo = await scrollToRow(page, 'options page', 160);
  expect(scrolledUndo).toBeGreaterThan(2000);
  await expect(lineConfirmation(page).text).toHaveCount(0, { timeout: 15_000 });
  const afterUndoExpiry = await scrollOffset(page, 'options page');
  expect(Math.abs(afterUndoExpiry - scrolledUndo)).toBeLessThan(120);
  // Focus must not be stranded on document.body and must land on a visible control in the current viewport.
  const activeState = await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return { visible: false, tag: 'BODY' };
    const r = active.getBoundingClientRect();
    return { visible: r.bottom > 0 && r.top < window.innerHeight, tag: active.tagName };
  });
  expect(activeState.visible).toBe(true);
  await page.close();
});
