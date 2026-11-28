// Capture return, link/bare-origin matching, and copy guards (G7, G8, G10, G11, G14, G15, G31, G32, L2, S14):
// *Name this link* matches the link URL as "This link is …" with bare-origin trailing `/` equated and `(+N more)`
// when multiple mappings match; *Edit instead* and *This page/link is* return to the in-progress NameForm or
// AddMapping on Cancel/Back/Escape (preserving subject, typed fields, and section across chained *Edit instead*
// and ListView Move/Undo) while Save (changed or unchanged) and Delete return to Search or List; empty-field
// Copy buttons stay Tab-reachable with aria-disabled="true" without touching the clipboard, inline "Copied"
// feedback is host-coordinated across all copy controls without layout jump, and argument-row editors show
// "Copy filled link".
import type { Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  clipboardText,
  editSelectedRow,
  expect,
  lineConfirmation,
  listViewInPopup,
  listViewOnOptionsPage,
  nameForm,
  popupOnNewPage,
  rowEditor,
  test,
  thisPagePencil,
} from './extension.ts';

const footer = (popup: Page) => popup.locator('footer');
const formHeading = (popup: Page) => popup.getByRole('heading', { name: /^Name this (page|link)$/ });
const backButton = (popup: Page) => popup.getByRole('button', { name: 'Back', exact: true });
const linkClick = (linkUrl: string, pageUrl: string) => ({ menuItemId: 'name-this-link', linkUrl, pageUrl, editable: false, frameId: 0 });

const DOC = [
  '\\ Work',
  'mail                 https://mail.example.com/',
  'stocks               https://stocks.example.com/        \\ markets',
  '',
  '\\ Search',
  'yt                   https://www.youtube.com/results?search_query=%s',
  'docs                 https://docs.example.com/guide',
  '',
].join('\n');

test('Name this link matches the link URL with bare-origin trailing slash equated and (+N more), ignoring the host page mapping', async ({ extension, site }) => {
  const page = await extension.context.newPage();
  const pageUrl = site.pageUrl('Host page');
  await page.goto(pageUrl);
  const originNoSlash = new URL(pageUrl).origin;
  const originWithSlash = `${originNoSlash}/`;
  const mappings = [
    `host-page            ${pageUrl}`,
    'bare-one             https://bare.example',
    'bare-two             https://bare.example/',
    'path-no-slash        https://bare.example/a',
    'query-only           https://bare.example?q=1',
    `local-origin         ${originNoSlash}`,
    '',
  ].join('\n');
  await extension.seedStorage({ mappings });

  // Bare origin of the tab itself (with trailing slash) matches a stored URL without trailing slash.
  const originPage = await extension.context.newPage();
  await originPage.goto(originWithSlash);
  const originPopup = await extension.clickToolbarButton(originPage);
  await expect(originPopup.locator('.view-content > .this-page')).toHaveText('This page is "local-origin"');
  await checkFitAndAccessibility(originPopup);
  await originPopup.close();
  await expect.poll(() => extension.openPopups()).toBe(0);

  // Name this link matches the link's bare origin (with or without `/`) and shows "This link is ... (+1 more)".
  const tab = await extension.frontTab(page);
  const linkPopup = await extension.popupOpenedBy(() =>
    extension.dispatchEvent('contextMenus.onClicked', linkClick('https://bare.example/', pageUrl), tab),
  );
  await expect(formHeading(linkPopup)).toHaveText('Name this link');
  await expect(linkPopup.locator('.subject .this-page')).toHaveText('This link is "bare-one" (+1 more)');
  await expect(thisPagePencil(linkPopup)).toHaveAccessibleName('Edit "bare-one"');
  await checkFitAndAccessibility(linkPopup);
  await thisPagePencil(linkPopup).click();
  await expect(rowEditor(linkPopup).name).toHaveValue('bare-one');
  await expect(rowEditor(linkPopup).url).toHaveValue('https://bare.example');
  await linkPopup.close();
  await expect.poll(() => extension.openPopups()).toBe(0);

  // Non-root `/a/` does not match `/a`, and `/?q=1` does not match `?q=1`.
  for (const distinctLink of ['https://bare.example/a/', 'https://bare.example/?q=1']) {
    const popup = await extension.popupOpenedBy(() => extension.dispatchEvent('contextMenus.onClicked', linkClick(distinctLink, pageUrl), tab));
    await expect(formHeading(popup)).toHaveText('Name this link');
    await expect(popup.locator('.subject .this-page')).toHaveCount(0);
    await popup.close();
    await expect.poll(() => extension.openPopups()).toBe(0);
  }
});

test('popup NameForm -> Edit instead / This link is -> Cancel/Back/Escape restores link subject, fields, and section; Save (changed or unchanged) and Delete return to Search', async ({
  extension,
  site,
}) => {
  const linkUrl = 'https://link.example/report';
  const docWithLink = `${DOC}link-one             ${linkUrl}\n`;
  await extension.seedStorage({ mappings: docWithLink });
  const page = await extension.context.newPage();
  await page.goto(site.pageUrl('Source page'));
  const tab = await extension.frontTab(page);

  const popup = await extension.popupOpenedBy(() => extension.dispatchEvent('contextMenus.onClicked', linkClick(linkUrl, page.url()), tab));
  const form = nameForm(popup);
  await expect(formHeading(popup)).toHaveText('Name this link');
  await expect(form.thisPage).toHaveText('This link is "link-one"');

  // Fill taken name, note, and choose Search section.
  await form.name.fill('stocks');
  await form.note.fill('quarterly report');
  await form.section('Search').click();
  await expect(form.section('Search')).toHaveAttribute('aria-selected', 'true');
  await expect(form.editInstead).toHaveText('Edit "stocks" instead');

  // Open RowEditor via Edit instead; check destination-accurate Cancel and Back footers.
  await form.editInstead.click();
  const editor = rowEditor(popup);
  await expect(editor.name).toHaveValue('stocks');
  await editor.cancel.focus();
  await expect(footer(popup)).toHaveText('Enter returns to the Name form, storing nothing');
  await backButton(popup).focus();
  await expect(footer(popup)).toHaveText('Enter returns to the Name form, storing nothing');
  await checkFitAndAccessibility(popup);

  // Chain a second Edit instead inside RowEditor -> Cancel must still return to NameForm.
  await editor.name.fill('mail');
  await expect(editor.editInstead).toHaveText('Edit "mail" instead');
  await editor.editInstead.click();
  await expect(editor.name).toHaveValue('mail');
  await editor.cancel.click();

  // NameForm is restored with link subject, typed fields, and chosen section intact.
  await expect(formHeading(popup)).toHaveText('Name this link');
  await expect(popup.locator('.subject-page')).toHaveText(`A link on ${page.url()}`);
  await expect(form.name).toHaveValue('stocks');
  await expect(form.url).toHaveValue(linkUrl);
  await expect(form.note).toHaveValue('quarterly report');
  await expect(form.section('Search')).toHaveAttribute('aria-selected', 'true');

  // Header Back and Escape also restore NameForm, including when opened via This link is's pencil.
  await thisPagePencil(popup).click();
  await expect(editor.name).toHaveValue('link-one');
  await backButton(popup).click();
  await expect(formHeading(popup)).toHaveText('Name this link');
  await expect(form.note).toHaveValue('quarterly report');
  await thisPagePencil(popup).click();
  await expect(editor.name).toHaveValue('link-one');
  await popup.keyboard.press('Escape');
  await expect(formHeading(popup)).toHaveText('Name this link');
  await expect(form.section('Search')).toHaveAttribute('aria-selected', 'true');

  // Unchanged Save returns to Search (not NameForm).
  await form.editInstead.click();
  await expect(editor.name).toHaveValue('stocks');
  await editor.save.click();
  await expect(popup.getByRole('combobox')).toBeVisible();
  await expect(formHeading(popup)).toHaveCount(0);

  // Changed Save returns to Search with confirmation (not NameForm).
  await popup.getByRole('button', { name: 'Name this page' }).click();
  await form.name.fill('stocks');
  await form.url.fill('https://draft.example/');
  await form.editInstead.click();
  await editor.note.fill('updated markets');
  await editor.save.click();
  await expect(popup.getByRole('combobox')).toBeVisible();
  await expect(lineConfirmation(popup).text).toContainText('Changed "stocks"');

  // Delete returns to Search with Undo confirmation (not NameForm).
  await popup.getByRole('button', { name: 'Name this page' }).click();
  await form.name.fill('stocks');
  await form.url.fill('https://draft.example/');
  await form.editInstead.click();
  await editor.delete.click();
  await expect(popup.getByRole('combobox')).toBeVisible();
  await expect(lineConfirmation(popup).text).toContainText('Removed "stocks"');
});

test('List view Add mapping -> Edit instead -> Move/Undo -> Cancel/Escape restores Add mapping; unchanged Save and Delete return to List', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const view = await listViewOnOptionsPage(extension);
  const page = view.page;
  await view.addMapping.click();
  const form = nameForm(page);
  await form.name.fill('stocks');
  await form.url.fill('https://draft.example/');
  await form.note.fill('draft note');
  await form.section('Search').click();
  await form.editInstead.click();

  // Move up + Undo while editor stays open must preserve the Add mapping return snapshot.
  const editor = rowEditor(page);
  await expect(editor.name).toHaveValue('stocks');
  await editor.moveUp.click();
  await expect(lineConfirmation(page).undo).toBeVisible();
  await lineConfirmation(page).undo.click();
  await expect(editor.name).toHaveValue('stocks');
  await page.keyboard.press('Escape');

  await expect(form.name).toHaveValue('stocks');
  await expect(form.url).toHaveValue('https://draft.example/');
  await expect(form.note).toHaveValue('draft note');
  await expect(form.section('Search')).toHaveAttribute('aria-selected', 'true');
  await checkAccessibilityInBothSchemes(page);

  // Unchanged Save returns to List (not Add mapping): wait for editor to close first, then confirm Add mapping stayed closed.
  await form.editInstead.click();
  await editor.save.click();
  await expect(view.editor).toHaveCount(0);
  await expect(form.form).toHaveCount(0);

  // Delete returns to List with Undo (not Add mapping).
  await view.addMapping.click();
  await form.name.fill('stocks');
  await form.url.fill('https://draft.example/');
  await form.editInstead.click();
  await editor.delete.click();
  await expect(view.editor).toHaveCount(0);
  await expect(form.form).toHaveCount(0);
  await expect(lineConfirmation(page).text).toContainText('Removed "stocks"');
});

test('popup List view Add mapping -> Edit instead -> Copy tab URL focus -> Escape restores Add mapping with accurate footer', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  const view = await listViewInPopup(popup);
  await view.addMapping.click();
  const form = nameForm(popup);
  await form.name.fill('stocks');
  await form.url.fill('https://draft.example/');
  await form.editInstead.click();
  const editor = rowEditor(popup);
  await editor.copyTabUrl.focus();
  await expect(footer(popup)).toHaveText("Enter copies the tab's address");
  await popup.keyboard.press('Escape');
  await expect(form.name).toBeFocused();
  await expect(form.name).toHaveValue('stocks');
  await expect(footer(popup)).toHaveText('Enter does nothing · Line 3 already has this name.');
});

test('empty-field Copy stays Tab-reachable without touching clipboard; host-coordinated inline Copied clears on sibling copy, input, or 2s without layout jump', async ({
  extension,
  site,
}) => {
  await extension.seedStorage({ mappings: DOC });
  const { page, popup } = await popupOnNewPage(extension, site);
  await page.evaluate(() => navigator.clipboard.writeText('SENTINEL'));

  // Empty Name and Note Copy buttons in NameForm: aria-disabled, Tab-reachable, footer explains, clipboard untouched.
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await expect(form.copyName).toHaveAttribute('aria-disabled', 'true');
  await expect(form.copyUrl).toHaveAttribute('aria-disabled', 'false');
  await expect(form.copyNote).toHaveAttribute('aria-disabled', 'true');

  await form.copyName.focus();
  await expect(footer(popup)).toHaveText('Enter does nothing · The name is empty');
  await popup.keyboard.press('Enter');
  await form.copyName.click({ force: true });
  await expect(form.copyStatus).toHaveCount(0);
  expect(await clipboardText(page)).toBe('SENTINEL');

  // Verify zero layout jump when inline "Copied" appears on a field Copy button.
  const beforeBoxes = {
    url: (await form.url.boundingBox())!,
    copyUrl: (await form.copyUrl.boundingBox())!,
    note: (await form.note.boundingBox())!,
  };
  await form.copyUrl.click();
  await expect(form.copyStatus).toHaveCount(1);
  await expect(form.copyStatus).toHaveText('Copied');
  const afterBoxes = {
    url: (await form.url.boundingBox())!,
    copyUrl: (await form.copyUrl.boundingBox())!,
    note: (await form.note.boundingBox())!,
  };
  expect(afterBoxes).toEqual(beforeBoxes);
  expect(await clipboardText(page)).toBe(page.url());
  await checkFitAndAccessibility(popup);

  // Auto-clears after 2 seconds.
  await expect(form.copyStatus).toHaveCount(0, { timeout: 4_000 });
  await form.cancel.click();

  // Host-coordinated CopyTabUrl + field Copy + Copy filled link in PopupRowEditor: only one "Copied" at a time, zero layout jump.
  await popup.getByRole('combobox').fill('yt lo-fi');
  const editor = await editSelectedRow(popup);
  await expect(editor.copyFilledLink).toBeVisible();
  await expect(editor.copyLink).toHaveCount(0);
  await expect(editor.copyNote).toHaveAttribute('aria-disabled', 'true');

  const secondaryBefore = {
    copyFilled: (await editor.copyFilledLink.boundingBox())!,
    openInText: (await editor.openInText.boundingBox())!,
  };
  await editor.copyTabUrl.click();
  await expect(popup.locator('[data-copied="tab-url"]')).toHaveText('Copied');
  await expect(popup.locator('.copy-status')).toHaveCount(1);

  await editor.copyName.click();
  await expect(popup.locator('[data-copied="field-name"]')).toHaveText('Copied');
  await expect(popup.locator('.copy-status')).toHaveCount(1);

  await editor.copyFilledLink.click();
  await expect(popup.locator('[data-copied="copy-link"]')).toHaveText('Copied');
  await expect(popup.locator('.copy-status')).toHaveCount(1);
  expect(await clipboardText(page)).toBe('https://www.youtube.com/results?search_query=lo-fi');
  expect({
    copyFilled: (await editor.copyFilledLink.boundingBox())!,
    openInText: (await editor.openInText.boundingBox())!,
  }).toEqual(secondaryBefore);
  await checkFitAndAccessibility(popup);

  // Typing in a field clears the active "Copied" immediately.
  await editor.note.fill('lofi');
  await expect(popup.locator('.copy-status')).toHaveCount(0);
});

test.describe('fractional display scale (1.25x)', () => {
  test.use({ displayScale: 1.25 });

  test('link match (+N more), capture-return editor, and inline Copied fit cleanly at 1.25x scale', async ({ extension, site }) => {
    const page = await extension.context.newPage();
    await page.goto(site.pageUrl('Scaled'));
    await extension.seedStorage({
      mappings: 'a  https://bare.example\nb  https://bare.example/\nyt  https://www.youtube.com/results?search_query=%s\n',
    });
    const tab = await extension.frontTab(page);
    const popup = await extension.popupOpenedBy(() =>
      extension.dispatchEvent('contextMenus.onClicked', linkClick('https://bare.example/', page.url()), tab),
    );
    await expect(popup.locator('.subject .this-page')).toHaveText('This link is "a" (+1 more)');
    await nameForm(popup).copyUrl.click();
    await expect(nameForm(popup).copyStatus).toHaveText('Copied');
    await checkFitAndAccessibility(popup);
    await popup.close();
    await expect.poll(() => extension.openPopups()).toBe(0);

    const popup2 = await extension.clickToolbarButton(page);
    const view = await listViewInPopup(popup2);
    await view.addMapping.click();
    await view.copyTabUrl.click();
    await expect(view.addForm.locator('.copy-status')).toHaveText('Copied');
    await checkFitAndAccessibility(popup2);
  });
});
