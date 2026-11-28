// Full-page status cues on the footerless options page, pre-attempt stale notices, in-flight pending button
// labels, PopupRowEditor header refresh on Edit again, and guarded Open in text (G7, G12, G13, G21, G31, G32, L2).
import type { Page } from '@playwright/test';
import {
  caret,
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  clipboardText,
  editSelectedRow,
  expect,
  holdPageRequests,
  lineConfirmation,
  listViewIn,
  nameForm,
  popupOnNewPage,
  rowEditor,
  test,
  textView,
  textViewOnOptionsPage,
  typeAtEnd,
  type LoadedExtension,
} from './extension.ts';

const DOC = '\\ Daily\nmail  https://mail.example/  \\ inbox\ncal   https://cal.example/\n\n\\ Later\nnews  https://news.example/\n';
const MAIL = 'mail  https://mail.example/  \\ inbox';
const footer = (popup: Page) => popup.locator('footer');
const searchBox = (popup: Page) => popup.getByRole('combobox');

async function formOnNewPage(extension: LoadedExtension, site: Parameters<typeof popupOnNewPage>[1]) {
  const opened = await popupOnNewPage(extension, site);
  await opened.popup.getByRole('button', { name: 'Name this page' }).click();
  await expect(nameForm(opened.popup).name).toBeFocused();
  return opened;
}

async function openOptionsPreferences(extension: LoadedExtension) {
  const page = await extension.context.newPage();
  await page.goto(extension.url('options.html#view=preferences'));
  await expect(page.getByRole('listbox', { name: 'Search order' })).toBeVisible();
  return page;
}

test('OptionsPage stays footerless while disabled Move up/down expose why in title, aria-describedby, and role=status on click and Enter', async ({ extension, site }) => {
  const duplicateDoc = 'a https://a.example/\na https://dup.example/\nb https://b.example/\n';

  // Boundary reasons on OptionsPage (first mapping & last mapping).
  const { page: options, view: optionsView } = await listViewIn('options page', extension, site, { mappings: DOC });
  await expect(options.locator('footer')).toHaveCount(0);

  await optionsView.pencil('mail').click();
  const firstEditor = rowEditor(options);
  await expect(firstEditor.moveUp).toHaveAttribute('aria-disabled', 'true');
  await expect(firstEditor.moveUp).toHaveAttribute('title', 'Move up: line 2 is the first mapping');
  await expect(firstEditor.moveUp).toHaveAttribute('aria-describedby', /.+/);
  await expect(firstEditor.moveUp).toHaveAccessibleDescription('line 2 is the first mapping');
  await firstEditor.moveUp.click({ force: true });
  await expect(firstEditor.said).toHaveText('Cannot move up: line 2 is the first mapping.');
  await expect(firstEditor.said).toHaveAttribute('role', 'status');
  await checkAccessibilityInBothSchemes(options);

  await optionsView.pencil('news').click();
  const lastEditor = rowEditor(options);
  await expect(lastEditor.moveDown).toHaveAttribute('aria-disabled', 'true');
  await expect(lastEditor.moveDown).toHaveAttribute('title', 'Move down: line 6 is the last mapping');
  await expect(lastEditor.moveDown).toHaveAttribute('aria-describedby', /.+/);
  await expect(lastEditor.moveDown).toHaveAccessibleDescription('line 6 is the last mapping');
  await lastEditor.moveDown.focus();
  await options.keyboard.press('Enter');
  await expect(lastEditor.said).toHaveText('Cannot move down: line 6 is the last mapping.');
  await expect(lastEditor.said).toHaveAttribute('role', 'status');
  await checkAccessibilityInBothSchemes(options);
  await options.close();

  // Duplicate-name barrier on OptionsPage and in popup List view.
  for (const host of ['options page', 'popup'] as const) {
    const { page, view, check } = await listViewIn(host, extension, site, { mappings: duplicateDoc });
    if (host === 'options page') await expect(page.locator('footer')).toHaveCount(0);
    await view.pencil('a').click();
    const editor = rowEditor(page);
    await expect(editor.moveDown).toHaveAttribute('aria-disabled', 'true');
    await expect(editor.moveDown).toHaveAttribute('title', 'Move down: line 2, which has this name, is in the way');
    await expect(editor.moveDown).toHaveAttribute('aria-describedby', /.+/);
    await expect(editor.moveDown).toHaveAccessibleDescription('line 2, which has this name, is in the way');
    if (host === 'options page') {
      await editor.moveDown.click({ force: true });
    } else {
      await editor.moveDown.focus();
      await page.keyboard.press('Enter');
    }
    await expect(editor.said).toHaveText('Cannot move down: line 2, which has this name, is in the way.');
    await expect(editor.said).toHaveAttribute('role', 'status');
    await check();
    await page.close();
  }
});

test('RowEditor shows an inline pre-attempt stale notice as soon as another view changes or removes the open row', async ({ extension, site }) => {
  const other = await extension.openRequestPage();

  // Footerless OptionsPage List view.
  const { page: options, view } = await listViewIn('options page', extension, site, { mappings: DOC });
  await expect(options.locator('footer')).toHaveCount(0);
  await view.pencil('mail').click();
  const optionsEditor = rowEditor(options);
  await expect(optionsEditor.preStaleNotice).toHaveCount(0);

  const rewritten = (await other.send({ kind: 'rewrite', line: 2, text: MAIL, name: 'mail', url: 'https://mail-new.example/', note: 'updated' })) as { kind: string; text: string };
  expect(rewritten).toMatchObject({ kind: 'applied' });
  await expect(optionsEditor.preStaleNotice).toHaveText('This line was changed in another view (now line 2).');
  await expect(optionsEditor.preStaleNotice).toHaveAttribute('role', 'status');
  await checkAccessibilityInBothSchemes(options);

  expect(await other.send({ kind: 'remove', line: 2, text: rewritten.text })).toMatchObject({ kind: 'applied' });
  await expect(optionsEditor.preStaleNotice).toHaveText('This line was removed or renamed in another view.');
  await checkAccessibilityInBothSchemes(options);

  // Clicking Save replaces the pre-attempt notice with the post-refusal stale prompt.
  await optionsEditor.save.click();
  await expect(optionsEditor.preStaleNotice).toHaveCount(0);
  await expect(optionsEditor.stale).toContainText('has gone from the document');
  await options.close();

  // Popup RowEditor.
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  await searchBox(popup).fill('mail');
  const popupEditor = await editSelectedRow(popup);
  await expect(popupEditor.preStaleNotice).toHaveCount(0);
  expect(await other.send({ kind: 'rewrite', line: 2, text: MAIL, name: 'mail', url: 'https://mail-popup.example/', note: '' })).toMatchObject({ kind: 'applied' });
  await expect(popupEditor.preStaleNotice).toHaveText('This line was changed in another view (now line 2).');
  await checkFitAndAccessibility(popup);
});

test('in-flight actions show Saving…, Deleting…, Moving…, Resetting…, and Undoing… with matching accessible names across hosts', async ({ extension, site }) => {
  test.slow();
  // 1. NameForm Save (popup).
  await extension.seedStorage({ mappings: DOC });
  const { popup: namePopup } = await formOnNewPage(extension, site);
  const form = nameForm(namePopup);
  await form.name.fill('docs');
  const heldInsert = await holdPageRequests(namePopup, 'insert');
  await form.save.click();
  await expect.poll(heldInsert.held).toBe(1);
  await expect(namePopup.getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
  await checkFitAndAccessibility(namePopup);
  await heldInsert.release();
  await expect(lineConfirmation(namePopup).text).toContainText('Saved "docs"');
  await namePopup.close();

  // 2. RowEditor Save, Delete, arrow Move, section Move, and Confirmation Undo on footerless OptionsPage.
  const { page: options, view } = await listViewIn('options page', extension, site, { mappings: DOC });
  await expect(options.locator('footer')).toHaveCount(0);

  // RowEditor Save -> Saving…
  await view.pencil('mail').click();
  const editor = rowEditor(options);
  await editor.note.fill('edited');
  const heldRewrite = await holdPageRequests(options, 'rewrite');
  await editor.save.click();
  await expect.poll(heldRewrite.held).toBe(1);
  await expect(options.getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
  await checkAccessibilityInBothSchemes(options);
  await heldRewrite.release();
  await expect(lineConfirmation(options).text).toContainText('Changed "mail"');

  // Confirmation Undo -> Undoing…
  const heldUndo = await holdPageRequests(options, 'undo');
  await lineConfirmation(options).undo.click();
  await expect.poll(heldUndo.held).toBe(1);
  await expect(options.getByRole('button', { name: 'Undoing…', exact: true })).toBeVisible();
  await checkAccessibilityInBothSchemes(options);
  await heldUndo.release();
  await expect(lineConfirmation(options).text).toContainText('Changed "mail" back');

  // RowEditor arrow Move -> Moving…
  await view.pencil('cal').click();
  const heldMove = await holdPageRequests(options, 'move');
  await editor.moveUp.click();
  await expect.poll(heldMove.held).toBe(1);
  await expect(editor.moveUp).toHaveText('Moving…');
  await expect(editor.moveUp).toHaveAccessibleName('Moving…');
  await checkAccessibilityInBothSchemes(options);
  await heldMove.release();
  await expect(lineConfirmation(options).text).toContainText('Moved "cal"');

  // RowEditor section Move -> Moving…
  await editor.sectionChoice.getByRole('option', { name: 'Later', exact: true }).click();
  await editor.moveToSection.click();
  await expect.poll(heldMove.held).toBe(1);
  await expect(options.getByRole('button', { name: 'Moving…', exact: true })).toBeVisible();
  await checkAccessibilityInBothSchemes(options);
  await heldMove.release();
  await expect(lineConfirmation(options).text).toContainText('Moved "cal"');

  // RowEditor Delete -> Deleting…
  const heldRemove = await holdPageRequests(options, 'remove');
  await editor.delete.click();
  await expect.poll(heldRemove.held).toBe(1);
  await expect(options.getByRole('button', { name: 'Deleting…', exact: true })).toBeVisible();
  await checkAccessibilityInBothSchemes(options);
  await heldRemove.release();
  await expect(lineConfirmation(options).text).toContainText('Removed "cal"');
  await options.close();

  // 3. TextView Save -> Saving… on OptionsPage.
  await extension.seedStorage({ mappings: DOC });
  const text = await textViewOnOptionsPage(extension);
  const heldReplace = await holdPageRequests(text.page, 'replace');
  await typeAtEnd(text, 'extra https://extra.example/\n');
  await text.save.click();
  await expect.poll(heldReplace.held).toBe(1);
  await expect(text.page.getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
  await checkAccessibilityInBothSchemes(text.page);
  await heldReplace.release();
  await expect(text.status).toContainText('Saved');
  await text.page.close();

  // 4. Preferences Reset -> Resetting… on OptionsPage.
  await extension.seedStorage({ mappings: DOC, searchOrder: 'smart', usage: { 'mail\nhttps://mail.example/': [Date.now() - 10_000] } });
  const prefs = await openOptionsPreferences(extension);
  const heldReset = await holdPageRequests(prefs, 'reset-usage');
  await prefs.getByRole('button', { name: 'Reset learned order', exact: true }).click();
  await prefs.getByRole('button', { name: 'Confirm reset', exact: true }).click();
  await expect.poll(heldReset.held).toBe(1);
  await expect(prefs.getByRole('button', { name: 'Resetting…', exact: true })).toBeVisible();
  await checkAccessibilityInBothSchemes(prefs);
  await heldReset.release();
  await expect(prefs.getByRole('status')).toHaveText('Learned order removed.');
  await prefs.close();
});

test('PopupRowEditor refreshes its header in place on Edit again for changed, non-%s, and deleted rows while keeping edited fields and NameForm return', async ({ extension, site }) => {
  const other = await extension.openRequestPage();

  // 1. Changed & shifted row: header updates in place, edited fields stay intact, Open in text re-enables at the new line.
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  await searchBox(popup).fill('mail');
  const editor = await editSelectedRow(popup);
  await editor.name.fill('mine');
  await editor.url.fill('https://mine.example/');
  await editor.note.fill('my note');

  await extension.seedStorage({ mappings: `\\ Top\n${DOC.replace(MAIL, 'MAIL  https://updated.example/  \\ fresh')}` });
  await editor.save.click();
  await expect(editor.stale).toContainText('It is now line 3:');
  await editor.editAgain.click();
  await expect(editor.title).toHaveText('Edit mapping');
  await expect(editor.header.locator('.row-name')).toHaveText('MAIL');
  await expect(editor.header.locator('.row-url')).toHaveText('https://updated.example/');
  await expect(editor.name).toHaveValue('mine');
  await expect(editor.url).toHaveValue('https://mine.example/');
  await expect(editor.note).toHaveValue('my note');
  await expect(editor.openInText).toHaveAttribute('aria-disabled', 'false');
  await checkFitAndAccessibility(popup);
  await popup.close();

  // 2. Argument row whose %s is removed in another view: Edit again revalidates argument and switches to "Copy link".
  const argDoc = 'yt  https://y.example/?q=%s\n';
  await extension.seedStorage({ mappings: argDoc });
  const { page, popup: argPopup } = await popupOnNewPage(extension, site);
  await searchBox(argPopup).fill('yt lo-fi');
  const argEditor = await editSelectedRow(argPopup);
  await expect(argEditor.copyFilledLink).toBeVisible();
  await expect(argEditor.header.locator('.row-argument')).toHaveText('→ lo-fi');

  expect(await other.send({ kind: 'rewrite', line: 1, text: argDoc.trimEnd(), name: 'yt', url: 'https://plain.example/', note: '' })).toMatchObject({ kind: 'applied' });
  await argEditor.save.click();
  await expect(argEditor.stale).toContainText('It is now line 1:');
  await argEditor.editAgain.click();
  await expect(argEditor.header.locator('.row-name')).toHaveText('yt');
  await expect(argEditor.header.locator('.row-url')).toHaveText('https://plain.example/');
  await expect(argEditor.header.locator('.row-argument')).toHaveCount(0);
  await expect(argEditor.copyFilledLink).toHaveCount(0);
  await expect(argEditor.copyLink).toBeVisible();
  await argEditor.copyLink.click();
  await expect(argEditor.copyStatus).toHaveText('Copied');
  expect(await clipboardText(page)).toBe('https://plain.example/');
  await checkFitAndAccessibility(argPopup);
  await argPopup.close();

  // 3. Deleted row reached via NameForm's Edit instead: Edit again shows "New mapping", hides Copy link/Open in text, and Cancel still returns to NameForm.
  await extension.seedStorage({ mappings: DOC });
  const { popup: namePopup } = await formOnNewPage(extension, site);
  const form = nameForm(namePopup);
  await form.name.fill('mail');
  await form.note.fill('from name form');
  await form.editInstead.click();
  const returnEditor = rowEditor(namePopup);
  await returnEditor.note.fill('edited in row');

  expect(await other.send({ kind: 'remove', line: 2, text: MAIL })).toMatchObject({ kind: 'applied' });
  await returnEditor.save.click();
  await expect(returnEditor.stale).toContainText('has gone from the document');
  await returnEditor.editAgain.click();
  await expect(returnEditor.title).toHaveText('New mapping');
  await expect(returnEditor.header).toHaveCount(0);
  await expect(returnEditor.copyLink).toHaveCount(0);
  await expect(returnEditor.openInText).toHaveCount(0);
  await expect(returnEditor.delete).toHaveCount(0);
  await expect(returnEditor.note).toHaveValue('edited in row');
  await checkFitAndAccessibility(namePopup);

  // Cancel still restores the NameForm snapshot from before Edit instead.
  await returnEditor.cancel.click();
  await expect(form.form).toBeVisible();
  await expect(form.name).toHaveValue('mail');
  await expect(form.note).toHaveValue('from name form');
});

test('Open in text follows a row that shifted intact, and is aria-disabled with no tab opened when the row is stale or removed', async ({ extension, site }) => {
  const other = await extension.openRequestPage();

  // 1. Row shifted lines intact: Open in text stays enabled and jumps to its new line.
  await extension.seedStorage({ mappings: DOC });
  const { popup: shiftedPopup } = await popupOnNewPage(extension, site);
  await searchBox(shiftedPopup).fill('mail');
  const shiftedEditor = await editSelectedRow(shiftedPopup);
  await extension.seedStorage({ mappings: `\\ One\n\\ Two\n${DOC}` });
  await shiftedEditor.openInText.focus();
  await expect(shiftedEditor.openInText).toHaveAttribute('aria-disabled', 'false');
  await expect(footer(shiftedPopup)).toHaveText('Enter opens the Text view in a tab at line 4');
  const opening = extension.context.waitForEvent('page');
  await shiftedEditor.openInText.click();
  const options = await opening;
  await expect(options).toHaveURL(extension.url('options.html#view=text&line=4'));
  await expect(textView(options).area).toBeEditable();
  expect(await caret(textView(options).area)).toMatchObject({ focused: true, line: 4 });
  await options.close();

  // 2. Row modified elsewhere: Open in text is aria-disabled before and after Save refusal and opens no tab on click or Enter.
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  await searchBox(popup).fill('mail');
  const editor = await editSelectedRow(popup);
  expect(await other.send({ kind: 'rewrite', line: 2, text: MAIL, name: 'mail', url: 'https://changed.example/', note: '' })).toMatchObject({ kind: 'applied' });

  const tabsBefore = await extension.tabUrls();
  await editor.openInText.focus();
  await expect(editor.openInText).toHaveAttribute('aria-disabled', 'true');
  await expect(footer(popup)).toHaveText('Enter does nothing · the line has changed');
  await editor.openInText.click({ force: true });
  await popup.keyboard.press('Enter');
  expect(await extension.tabUrls()).toEqual(tabsBefore);
  expect(popup.isClosed()).toBe(false);

  // After Save refusal (stale !== null), Open in text stays disabled and opens no tab.
  await editor.save.click();
  await expect(editor.stale).toContainText('It is now line 2:');
  await editor.openInText.focus();
  await expect(editor.openInText).toHaveAttribute('aria-disabled', 'true');
  await expect(footer(popup)).toHaveText('Enter does nothing · Edit again first');
  await editor.openInText.click({ force: true });
  await popup.keyboard.press('Enter');
  expect(await extension.tabUrls()).toEqual(tabsBefore);
  expect(popup.isClosed()).toBe(false);
  await checkFitAndAccessibility(popup);
});
