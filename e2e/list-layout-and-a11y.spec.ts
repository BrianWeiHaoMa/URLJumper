// Full settings page layout, sticky header with scroll-focus clearance, labeled full-page actions vs
// popup divider, ListView empty inline Add mapping, guarded row-click editing, line-number alignment,
// "Fix line N in text" accessible names/descriptions, popup List initial focus handoff, and per-field
// aria-describedby + announced duplicate-name errors in NameForm and RowEditor (G4, G7, G8, G14, G16, G31, G32, R4).
import type { Locator, Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  expect,
  holdPageRequests,
  listView,
  listViewInPopup,
  listViewOnOptionsPage,
  nameForm,
  popupOnNewPage,
  rowEditor,
  test,
} from './extension.ts';

const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name, exact: true });

async function describedByText(input: Locator): Promise<string | null> {
  return input.evaluate((element) => {
    const ids = (element.getAttribute('aria-describedby') ?? '').trim().split(/\s+/).filter(Boolean);
    if (ids.length === 0) return null;
    return ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ').trim();
  });
}

test('OptionsPage widens List and Text to 900-960px, keeps Preferences prose at 640px, renders cleanly on narrow viewports, labels header actions with unchanged icons, and PopupSettings adds a divider before Open in tab', async ({
  extension,
  site,
}) => {
  const doc = '\\ Daily\nmail  https://mail.example/  \\ inbox note\ncal   https://cal.example/\n';
  await extension.seedStorage({ mappings: doc });

  const page = await extension.context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(extension.url('options.html'));
  await expect(page.getByRole('listbox', { name: 'Search order' })).toBeVisible();

  const prefBox = (await page.locator('.options-view .preferences').boundingBox())!;
  expect(prefBox.width).toBeLessThanOrEqual(641);
  expect(prefBox.width).toBeGreaterThanOrEqual(600);
  await checkAccessibilityInBothSchemes(page);

  await nav(page, 'List').click();
  await expect(listView(page).names).toHaveText(['mail', 'cal']);
  const listPageBox = (await page.locator('.options-page').boundingBox())!;
  expect(listPageBox.width).toBeGreaterThanOrEqual(900);
  expect(listPageBox.width).toBeLessThanOrEqual(960);
  await expect(page.locator('.options-header .list-add')).toHaveText('Add mapping');
  await expect(page.locator('.options-header .list-add svg')).toBeVisible();
  await checkAccessibilityInBothSchemes(page);

  await nav(page, 'Text').click();
  await expect(page.getByRole('textbox', { name: 'Document' })).toHaveValue(doc);
  const textPageBox = (await page.locator('.options-page').boundingBox())!;
  expect(textPageBox.width).toBeGreaterThanOrEqual(900);
  expect(textPageBox.width).toBeLessThanOrEqual(960);
  const importBtn = page.locator('.options-header .text-view-import');
  const exportBtn = page.locator('.options-header .text-view-export');
  await expect(importBtn).toHaveText('Import…');
  await expect(exportBtn).toHaveText('Export…');
  // Verify Import (down arrow) and Export (up arrow) SVG paths stay unchanged.
  expect(await importBtn.locator('svg path').nth(1).getAttribute('d')).toContain('M8 2.5v7.5');
  expect(await exportBtn.locator('svg path').nth(1).getAttribute('d')).toContain('M8 10V2.5');
  await checkAccessibilityInBothSchemes(page);

  // Narrow viewport renders without horizontal overflow.
  await page.setViewportSize({ width: 400, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.close();

  // PopupSettings keeps icon-only header controls and draws a visual divider before Open in tab.
  const { popup } = await popupOnNewPage(extension, site);
  await popup.getByRole('button', { name: 'Settings', exact: true }).click();
  await nav(popup, 'Text').click();
  await expect(popup.locator('.settings-bar .text-view-import')).toHaveText('');
  await expect(popup.locator('.settings-bar .text-view-export')).toHaveText('');
  const divider = await popup.locator('.settings-bar .open-in-tab').evaluate((button) => {
    const before = getComputedStyle(button, '::before');
    return { borderLeftWidth: before.borderLeftWidth, borderLeftStyle: before.borderLeftStyle, marginLeft: getComputedStyle(button).marginLeft };
  });
  expect(divider.borderLeftWidth).toBe('1px');
  expect(divider.borderLeftStyle).toBe('solid');
  expect(parseFloat(divider.marginLeft)).toBeGreaterThan(0);
  await checkFitAndAccessibility(popup);
});

test('sticky OptionsPage header stays pinned and keeps keyboard-focused rows visibly below it on forward/reverse Tab and editor Cancel', async ({ extension }) => {
  const lines = Array.from({ length: 45 }, (_, i) => `m${String(i + 1).padStart(2, '0')}  https://example.com/${i + 1}`);
  await extension.seedStorage({ mappings: `${lines.join('\n')}\n` });
  const view = await listViewOnOptionsPage(extension);
  const { page } = view;
  await page.setViewportSize({ width: 1100, height: 500 });

  // Scroll down past the top rows and confirm header sticks at top: 0.
  await page.evaluate(() => window.scrollTo(0, 900));
  const headerBox = (await page.locator('.options-header').boundingBox())!;
  expect(headerBox.y).toBe(0);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);

  // Focus a middle row and Shift+Tab upward several rows; each focused pencil must sit below the sticky header.
  await view.pencil('m25').focus();
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press('Shift+Tab');
    const clearance = await page.evaluate(() => {
      const header = document.querySelector('.options-header')!.getBoundingClientRect();
      const active = document.activeElement!.getBoundingClientRect();
      return { activeTop: active.top, activeBottom: active.bottom, headerBottom: header.bottom, viewportHeight: window.innerHeight };
    });
    expect(clearance.activeTop).toBeGreaterThanOrEqual(clearance.headerBottom - 1);
    expect(clearance.activeBottom).toBeLessThanOrEqual(clearance.viewportHeight + 1);
  }

  // Forward Tab downward also keeps focused controls visibly below the header.
  for (let step = 0; step < 6; step++) {
    await page.keyboard.press('Tab');
    const clearance = await page.evaluate(() => {
      const header = document.querySelector('.options-header')!.getBoundingClientRect();
      const active = document.activeElement!.getBoundingClientRect();
      return { activeTop: active.top, activeBottom: active.bottom, headerBottom: header.bottom, viewportHeight: window.innerHeight };
    });
    expect(clearance.activeTop).toBeGreaterThanOrEqual(clearance.headerBottom - 1);
    expect(clearance.activeBottom).toBeLessThanOrEqual(clearance.viewportHeight + 1);
  }

  // Open an editor near the top of the scrolled viewport, scroll down slightly, then Cancel: restored pencil must clear the sticky header.
  await view.pencil('m20').click();
  const editor = rowEditor(page);
  await expect(editor.name).toBeFocused();
  await editor.cancel.click();
  await expect(view.pencil('m20')).toBeFocused();
  const afterCancel = await page.evaluate(() => {
    const header = document.querySelector('.options-header')!.getBoundingClientRect();
    const active = document.activeElement!.getBoundingClientRect();
    return { activeTop: active.top, activeBottom: active.bottom, headerBottom: header.bottom, viewportHeight: window.innerHeight };
  });
  expect(afterCancel.activeTop).toBeGreaterThanOrEqual(afterCancel.headerBottom - 1);
  expect(afterCancel.activeBottom).toBeLessThanOrEqual(afterCancel.viewportHeight + 1);

  // On a very short viewport where a sticky header would fill the screen, the header unsticks so focused rows stay visible.
  await page.setViewportSize({ width: 320, height: 140 });
  await view.pencil('m30').focus();
  await page.keyboard.press('Shift+Tab');
  const shortViewport = await page.evaluate(() => {
    const header = getComputedStyle(document.querySelector('.options-header')!).position;
    const active = document.activeElement!.getBoundingClientRect();
    return { header, visible: active.bottom > 0 && active.top < window.innerHeight };
  });
  expect(shortViewport.header).toBe('static');
  expect(shortViewport.visible).toBe(true);
});

test('empty ListView offers inline Add mapping that restores focus on Cancel, row clicks open RowEditor while selection drags and waiting clicks do not, headings differ from names, and line numbers align across 999 and 1000+', async ({
  extension,
  site,
}) => {
  // 1. Empty ListView inline Add mapping + Cancel focus restoration.
  await extension.seedStorage({ mappings: '' });
  const { page: emptyPage } = await listViewOnOptionsPage(extension);
  const inlineAdd = emptyPage.locator('.list-view .list-empty-add');
  await expect(inlineAdd).toBeVisible();
  await expect(inlineAdd).toHaveText('Add mapping');
  await inlineAdd.click();
  const form = nameForm(emptyPage);
  await expect(form.name).toBeFocused();
  await form.cancel.click();
  await expect(inlineAdd).toBeFocused();
  await checkAccessibilityInBothSchemes(emptyPage);
  await emptyPage.close();

  // 2. Row click opens RowEditor (never opens URL), selection drag does not, waiting click does not, and heading style differs from mapping name.
  const doc = '\\ Daily Section\nmail  https://mail.example/  \\ inbox note\ncal   https://cal.example/\nbroken-line\n';
  await extension.seedStorage({ mappings: doc });
  const view = await listViewOnOptionsPage(extension);
  const { page } = view;
  const tabsBefore = await extension.tabUrls();

  // Distinct heading styling vs mapping name.
  const styles = await page.evaluate(() => {
    const heading = getComputedStyle(document.querySelector('.list-heading-text')!);
    const name = getComputedStyle(document.querySelector('.list-name')!);
    return {
      headingTransform: heading.textTransform,
      headingColor: heading.color,
      headingSize: heading.fontSize,
      nameTransform: name.textTransform,
      nameColor: name.color,
      nameSize: name.fontSize,
    };
  });
  expect(styles.headingTransform).toBe('uppercase');
  expect(styles.headingColor).not.toBe(styles.nameColor);

  // Dragging across row text to select it must NOT open RowEditor.
  const mailName = view.mappingRows.first().locator('.list-name');
  const box = (await mailName.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.up();
  await expect(view.editor).toHaveCount(0);

  // Plain click on row URL opens RowEditor without opening any tab (G4/R4).
  await view.mappingRows.first().locator('.list-url').click();
  const editor = rowEditor(page);
  await expect(editor.name).toHaveValue('mail');
  expect(await extension.tabUrls()).toEqual(tabsBefore);

  // While a Save awaits its reply (waiting === true), clicking another mapping row must not open its editor (G21).
  const held = await holdPageRequests(page, 'rewrite');
  await editor.name.fill('mail2');
  await editor.save.click();
  await expect.poll(() => held.held()).toBe(1);
  await view.mappingRows.filter({ hasText: 'cal' }).locator('.list-name').click();
  await expect(editor.name).toHaveValue('mail2');
  await held.release();
  await expect(view.editor).toHaveCount(0);
  await expect(view.names).toHaveText(['mail2', 'cal']);

  // Unreadable row accessible name "Fix line N in text" and aria-describedby pointing to .list-problem.
  const fixButton = view.unreadableRows.getByRole('button', { name: 'Fix line 4 in text', exact: true });
  await expect(fixButton).toBeVisible();
  expect(await describedByText(fixButton)).toBe('Line 4: expected a name and a URL');
  await page.close();

  // 3. Stable .list-text X-alignment across lines 999 and 1000+.
  const manyLines = Array.from({ length: 1005 }, (_, i) => `m${i + 1} https://e.example/${i + 1}`).join('\n');
  await extension.seedStorage({ mappings: `${manyLines}\n` });
  const { page: longPage } = await listViewOnOptionsPage(extension);
  const alignment = await longPage.evaluate(() => {
    const x999 = document.querySelector('li[data-line="999"] .list-text')!.getBoundingClientRect().x;
    const x1000 = document.querySelector('li[data-line="1000"] .list-text')!.getBoundingClientRect().x;
    const x1 = document.querySelector('li[data-line="1"] .list-text')!.getBoundingClientRect().x;
    return { x1, x999, x1000 };
  });
  expect(Math.abs(alignment.x1 - alignment.x999)).toBeLessThan(0.5);
  expect(Math.abs(alignment.x999 - alignment.x1000)).toBeLessThan(0.5);
  await longPage.close();

  // 4. Popup empty list + unreadable row fit at 100% scale.
  await extension.seedStorage({ mappings: 'broken-only\n' });
  const { popup } = await popupOnNewPage(extension, site);
  await listViewInPopup(popup);
  await expect(popup.locator('.list-view .list-empty-add')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Fix line 1 in text', exact: true })).toBeVisible();
  await checkFitAndAccessibility(popup);
});

test('popup ListView performs one-shot initial focus handoff on empty, unreadable-only, and populated lists (switching to List and opening Settings on List) without stealing user-moved focus', async ({
  extension,
  site,
}) => {
  // 1. Populated list: switching to List moves focus to the filter input (first control in the List view).
  await extension.seedStorage({ mappings: 'mail https://mail.example/\ncal https://cal.example/\n' });
  {
    const { popup } = await popupOnNewPage(extension, site);
    await listViewInPopup(popup);
    await expect(popup.getByRole('textbox', { name: 'Filter list', exact: true })).toBeFocused();
    await popup.close();
  }

  // 2. Empty list: opening Settings directly on List moves focus to inline Add mapping.
  await extension.seedStorage({ mappings: '', popupSettingsView: 'list' });
  {
    const { popup } = await popupOnNewPage(extension, site);
    await popup.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(popup.locator('.list-view .list-empty-add')).toBeFocused();
    await popup.close();
  }

  // 3. Unreadable-only list: opening Settings on List moves focus to inline Add mapping (first control) or Fix line 1 in text when present; verify first focusable in ListView.
  await extension.seedStorage({ mappings: 'broken-only\n', popupSettingsView: 'list' });
  {
    const { popup } = await popupOnNewPage(extension, site);
    await popup.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(popup.locator('.list-view .list-empty-add')).toBeFocused();
    await popup.close();
  }

  // 4. Unreadable line first in populated list: moves focus to the filter input (first control in the List view).
  await extension.seedStorage({ mappings: 'broken-first\nmail https://mail.example/\n', popupSettingsView: 'list' });
  {
    const { popup } = await popupOnNewPage(extension, site);
    await popup.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(popup.getByRole('textbox', { name: 'Filter list', exact: true })).toBeFocused();
    await popup.close();
  }

  // 5. Does NOT steal focus if user already moved focus (e.g. to Back) before storage read resolves.
  await extension.seedStorage({ mappings: 'mail https://mail.example/\n', popupSettingsView: 'preferences' });
  {
    const { popup } = await popupOnNewPage(extension, site);
    await popup.getByRole('button', { name: 'Settings', exact: true }).click();
    // Delay the ListView storage read slightly so we can move focus to Back before it resolves.
    await popup.evaluate(() => {
      const orig = chrome.storage.local.get.bind(chrome.storage.local);
      chrome.storage.local.get = ((keys: unknown) => {
        if (keys === 'mappings') return new Promise<Record<string, unknown>>((resolve) => setTimeout(() => void orig(keys).then(resolve), 150));
        return orig(keys as never);
      }) as typeof chrome.storage.local.get;
    });
    await nav(popup, 'List').click();
    await popup.getByRole('button', { name: 'Back', exact: true }).focus();
    await expect(listView(popup).pencil('mail')).toBeVisible();
    await expect(popup.getByRole('button', { name: 'Back', exact: true })).toBeFocused();
    await popup.close();
  }
});

test('NameForm and RowEditor wire per-field aria-describedby and announced RowEditor duplicate-name messages without leaking errors onto valid fields', async ({
  extension,
  site,
}) => {
  await extension.seedStorage({ mappings: 'mail https://mail.example/\ncal https://cal.example/\n' });
  const { popup } = await popupOnNewPage(extension, site);

  // 1. NameForm: taken Name + invalid URL -> Name gets taken-name description, URL gets URL error, Note gets none.
  await popup.getByRole('button', { name: 'Name this page', exact: true }).click();
  const form = nameForm(popup);
  await form.name.fill('mail');
  await form.url.fill('not-a-url');
  await expect(form.name).toHaveAttribute('aria-invalid', 'true');
  await expect(form.url).toHaveAttribute('aria-invalid', 'true');
  await expect(form.note).toHaveAttribute('aria-invalid', 'false');
  expect(await describedByText(form.name)).toBe('Line 1 already has the name "mail".');
  expect(await describedByText(form.url)).toBe('Line 3: a URL must start with a web address prefix such as https:');
  expect(await describedByText(form.note)).toBeNull();

  // Fix URL -> only Name is described; URL and Note have no aria-describedby.
  await form.url.fill('https://ok.example/');
  await expect(form.url).toHaveAttribute('aria-invalid', 'false');
  expect(await describedByText(form.name)).toBe('Line 1 already has the name "mail".');
  expect(await describedByText(form.url)).toBeNull();
  expect(await describedByText(form.note)).toBeNull();
  await form.cancel.click();

  // 2. RowEditor: duplicate Name has id + aria-live="polite" and is referenced by Name's aria-describedby, not URL/Note.
  await listViewInPopup(popup);
  await listView(popup).pencil('cal').click();
  const editor = rowEditor(popup);
  await editor.name.fill('mail');
  await expect(editor.name).toHaveAttribute('aria-invalid', 'true');
  await expect(editor.url).toHaveAttribute('aria-invalid', 'false');
  await expect(editor.note).toHaveAttribute('aria-invalid', 'false');
  await expect(editor.taken).toHaveAttribute('aria-live', 'polite');
  expect(await editor.taken.getAttribute('id')).toBeTruthy();
  expect(await describedByText(editor.name)).toBe('Line 1 already has the name "mail".');
  expect(await describedByText(editor.url)).toBeNull();
  expect(await describedByText(editor.note)).toBeNull();

  // Also invalid URL alongside taken Name -> each field references only its own error.
  await editor.url.fill('bad url');
  await expect(editor.name).toHaveAttribute('aria-invalid', 'true');
  await expect(editor.url).toHaveAttribute('aria-invalid', 'true');
  expect(await describedByText(editor.name)).toBe('Line 1 already has the name "mail".');
  expect(await describedByText(editor.url)).toBe('Line 2: a URL cannot contain spaces or other whitespace.');
  expect(await describedByText(editor.note)).toBeNull();
  await checkFitAndAccessibility(popup);
});

test.describe('at 125% display scale', () => {
  test.use({ displayScale: 1.25 });

  test('popup ListView and PopupSettings header with divider fit cleanly at 125% scale', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: '\\ Daily\nmail https://mail.example/ \\ note\nbroken\n' });
    const { popup } = await popupOnNewPage(extension, site);
    await listViewInPopup(popup);
    await checkFitAndAccessibility(popup);
    await nav(popup, 'Text').click();
    await expect(popup.getByRole('textbox', { name: 'Document' })).toBeVisible();
    await checkFitAndAccessibility(popup);
  });
});
