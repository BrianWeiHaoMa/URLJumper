// Escape-to-cancel, header Back buttons, docked Delete-focused Undo, repeat/aria-disabled guards, and
// worker-checked unchanged RowEditor saves (In use, "Jump"; G4, G7, G12, G13, G14, G15, G21, G32, R1).
import type { Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  closingPopup,
  editSelectedRow,
  expect,
  importFile,
  lineConfirmation,
  listViewIn,
  nameForm,
  popupOnNewPage,
  refuseWorkerStorage,
  rowEditor,
  SETTINGS_HOSTS,
  slowWorkerReads,
  test,
  textViewIn,
  type LoadedExtension,
} from './extension.ts';

const DOC = [
  '\\ Daily',
  'mail                 https://mail.example.com/',
  'stocks               https://stocks.example.com/        \\ markets',
  'yt                   https://yt.example.com/?q=%s',
  '\\ Work',
  'docs                 https://docs.example.com/',
  'cal                  https://cal.example.com/',
  'git                  https://git.example.com/',
  'chat                 https://chat.example.com/',
  'wiki                 https://wiki.example.com/',
  '',
].join('\n');

const footer = (popup: Page) => popup.locator('footer');
const searchBox = (popup: Page) => popup.getByRole('combobox');

async function storedDocument(extension: LoadedExtension) {
  return (await extension.readStorage()).mappings;
}

test.describe('Escape cancels open forms and cancellable questions, and header Back works', () => {
  test('popup NameForm: Escape cancels when opened from Search or touched, closes when untouched from command/menu; header Back cancels', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: DOC });
    const { page, popup } = await popupOnNewPage(extension, site, 'Escape check');

    // Opened from Search via +: untouched Escape cancels back to Search, keeping typed text.
    await popup.keyboard.type('mail');
    await popup.getByRole('button', { name: 'Name this page' }).click();
    const form = nameForm(popup);
    await expect(form.name).toBeFocused();
    await expect(popup.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    await checkFitAndAccessibility(popup);
    await popup.keyboard.press('Escape');
    await expect(searchBox(popup)).toBeFocused();
    await expect(searchBox(popup)).toHaveValue('mail');

    // Header Back button cancels back to Search as well.
    await popup.getByRole('button', { name: 'Name this page' }).click();
    await expect(form.name).toBeFocused();
    await popup.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(searchBox(popup)).toBeFocused();
    await expect(searchBox(popup)).toHaveValue('mail');

    // Escape from Search closes the popup.
    await closingPopup(popup, () => popup.keyboard.press('Escape'));

    // Opened by command (untouched): Escape closes the popup.
    const cmdUntouched = await extension.popupByCommand('name-this-page', page);
    await expect(nameForm(cmdUntouched).name).toBeFocused();
    await closingPopup(cmdUntouched, () => cmdUntouched.keyboard.press('Escape'));

    // Opened by command (touched via name, url, note, or section): Escape cancels to Search instead of closing.
    const cmdTouched = await extension.popupByCommand('name-this-page', page);
    await expect(nameForm(cmdTouched).name).toBeFocused();
    await cmdTouched.keyboard.type('a');
    await cmdTouched.keyboard.press('Escape');
    await expect(searchBox(cmdTouched)).toBeFocused();
    await closingPopup(cmdTouched, () => cmdTouched.keyboard.press('Escape'));

    // Opened by context menu (untouched): Escape closes; touched via section choice: cancels to Search.
    const tab = await extension.frontTab(page);
    const menuUntouched = await extension.popupOpenedBy(() =>
      extension.dispatchEvent('contextMenus.onClicked', { menuItemId: 'name-this-link', linkUrl: 'https://link.example/', pageUrl: page.url() }, tab),
    );
    await expect(nameForm(menuUntouched).name).toBeFocused();
    await closingPopup(menuUntouched, () => menuUntouched.keyboard.press('Escape'));

    const menuTouched = await extension.popupOpenedBy(() =>
      extension.dispatchEvent('contextMenus.onClicked', { menuItemId: 'name-this-link', linkUrl: 'https://link.example/', pageUrl: page.url() }, tab),
    );
    await expect(nameForm(menuTouched).name).toBeFocused();
    await menuTouched.getByRole('option', { name: 'Daily' }).click();
    await menuTouched.keyboard.press('Escape');
    await expect(searchBox(menuTouched)).toBeFocused();
    await closingPopup(menuTouched, () => menuTouched.keyboard.press('Escape'));
  });

  test('popup RowEditor: Escape and header Back cancel back to Search (even when focus is in header Back)', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: DOC });
    const { popup } = await popupOnNewPage(extension, site);
    await popup.keyboard.type('stocks');
    const editor = await editSelectedRow(popup);
    const back = popup.getByRole('button', { name: 'Back', exact: true });
    await expect(back).toBeVisible();
    await checkFitAndAccessibility(popup);

    // Focus header Back and press Escape: cancels editor without closing popup.
    await back.focus();
    await expect(footer(popup)).toHaveText('Enter closes the editor, storing nothing');
    await popup.keyboard.press('Escape');
    await expect(searchBox(popup)).toBeFocused();
    await expect(searchBox(popup)).toHaveValue('stocks');

    // Click header Back: cancels editor back to Search.
    await editSelectedRow(popup);
    await editor.name.fill('unsaved');
    await back.click();
    await expect(searchBox(popup)).toBeFocused();
    await expect(searchBox(popup)).toHaveValue('stocks');
    expect(await storedDocument(extension)).toBe(DOC);
  });

  for (const host of SETTINGS_HOSTS) {
    test(`Escape cancels List RowEditor, List AddMapping, armed Preferences reset, and stacked TextView SwitchQuestion/Import in ${host}`, async ({ extension, site }) => {
      const usage = { 'mail\nhttps://mail.example.com/': [Date.now()] };
      const { page, view, check } = await listViewIn(host, extension, site, { mappings: DOC, usage });

      // List RowEditor: Escape cancels even when focus is in header control.
      await view.pencil('mail').click();
      await expect(rowEditor(page).name).toBeFocused();
      await page.getByRole('button', { name: 'Add mapping' }).focus();
      await page.keyboard.press('Escape');
      await expect(page.locator('.row-editor')).toHaveCount(0);
      await expect(view.pencil('mail')).toBeFocused();

      // List AddMapping: Escape cancels and returns focus to Add mapping button.
      await page.getByRole('button', { name: 'Add mapping' }).click();
      await expect(nameForm(page).name).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator('.list-name-form')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Add mapping' })).toBeFocused();

      // Preferences armed Reset learned order: Escape disarms and returns focus to Reset button (even from header).
      await page.getByRole('button', { name: 'Preferences' }).click();
      await page.getByRole('button', { name: 'Reset learned order' }).click();
      await expect(page.getByRole('button', { name: 'Confirm reset' })).toBeVisible();
      await page.getByRole('button', { name: 'Preferences' }).focus();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Confirm reset' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Reset learned order' })).toBeFocused();
      expect((await extension.readStorage()).usage).toEqual(usage);
      await check();
    });

    test(`TextView Escape handles SwitchQuestion over Import DraftOffer and restores focus to remaining question in ${host}`, async ({ extension, site }) => {
      const { page, view } = await textViewIn(host, extension, site, { mappings: DOC });
      await view.area.fill(`${DOC}extra  https://extra.example/\n`);
      // Trigger Import over unsaved text -> Import DraftOffer opens.
      await importFile(page, 'incoming.txt', Buffer.from('imported  https://imported.example/\n'));
      await expect(page.getByRole('button', { name: 'Keep the unsaved text' })).toBeFocused();

      // Try switching to List -> SwitchQuestion opens on top of Import DraftOffer.
      await page.getByRole('button', { name: 'List' }).click();
      await expect(page.getByRole('button', { name: 'Save and switch' })).toBeFocused();

      // First Escape: Stay closes SwitchQuestion and returns focus to Import DraftOffer (not the read-only textarea).
      await page.keyboard.press('Escape');
      await expect(page.getByRole('heading', { name: 'Switch to List with unsaved text?' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Keep the unsaved text' })).toBeFocused();

      // Second Escape: Keep closes Import DraftOffer and returns focus to the editable textarea.
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Keep the unsaved text' })).toHaveCount(0);
      await expect(view.area).toBeFocused();
      await expect(view.area).toBeEditable();

      // Question-free PopupSettings still closes on Escape.
      if (host === 'popup') {
        await closingPopup(page, () => page.keyboard.press('Escape'));
      } else {
        await checkAccessibilityInBothSchemes(page);
      }
    });
  }

  test('Escape is a no-op while a write is in flight in NameForm and RowEditor, and refusals still show', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: DOC });
    const { popup } = await popupOnNewPage(extension, site);
    await slowWorkerReads(extension.worker, 'mappings', 400);
    await refuseWorkerStorage(extension.worker, 'set', 'Simulated write refusal');

    // NameForm Save in flight: Escape keeps popup and form open, Back is aria-disabled, refusal still lands.
    await popup.getByRole('button', { name: 'Name this page' }).click();
    const form = nameForm(popup);
    await form.name.fill('inflight');
    await form.save.click();
    await expect(popup.getByRole('button', { name: 'Back', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await popup.keyboard.press('Escape');
    await expect(form.problem).toHaveText('Not saved. Chrome said: Simulated write refusal');
    expect(popup.isClosed()).toBe(false);
    await popup.keyboard.press('Escape');
    await expect(searchBox(popup)).toBeFocused();

    // RowEditor Save in flight: Escape keeps popup and editor open, Back is aria-disabled, refusal still lands.
    await popup.keyboard.type('stocks');
    const editor = await editSelectedRow(popup);
    await editor.name.fill('shares');
    await editor.save.click();
    await expect(popup.getByRole('button', { name: 'Back', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await popup.keyboard.press('Escape');
    await expect(editor.said).toHaveText('Not saved: nothing was stored. Chrome said: Simulated write refusal');
    expect(popup.isClosed()).toBe(false);
  });
});

test.describe('Docked Undo, Delete focus, repeat/aria-disabled guards, and unchanged Save', () => {
  test('popup Delete focuses immediately visible docked Undo without shifting row Y-positions, including last-mapping FirstRun', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: DOC });
    const { popup } = await popupOnNewPage(extension, site);
    const rowTops = () => popup.locator('.rows .row').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top)));
    const beforeTops = await rowTops();

    // Delete 'wiki' (last mapping) so first 7 rows stay the same count and order.
    await popup.keyboard.type('wiki');
    const editor = await editSelectedRow(popup);
    await editor.delete.click();

    const conf = lineConfirmation(popup);
    await expect(conf.text).toHaveText('Removed "wiki" from line 10');
    await expect(conf.undo).toBeFocused();
    await expect(footer(popup)).toHaveText('Enter undoes the removal, putting the line back');
    await checkFitAndAccessibility(popup);

    // Row Y-positions at scrollTop === 0 stay identical while confirmation is docked below .rows-area.
    const duringTops = await rowTops();
    expect(duringTops).toEqual(beforeTops);
    const undoInView = await conf.undo.evaluate((btn) => {
      const box = btn.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= window.innerHeight;
    });
    expect(undoInView).toBe(true);

    // Typing a character on focused Undo routes to searchBox and dismisses confirmation without shifting rows.
    await popup.keyboard.type('m');
    await expect(conf.text).toHaveCount(0);
    await expect(searchBox(popup)).toBeFocused();
    await expect(searchBox(popup)).toHaveValue('m');

    // Clear search and verify row Y-positions still match after confirmation is gone.
    await searchBox(popup).fill('');
    expect(await rowTops()).toEqual(beforeTops);

    // Deleting the last remaining mapping enters FirstRun with Undo focused visibly; typing on Undo does not throw.
    await extension.seedStorage({ mappings: 'solo  https://solo.example/\n' });
    await expect(popup.locator('.row-name')).toHaveText(['solo']);
    await popup.keyboard.type('solo');
    const soloEditor = await editSelectedRow(popup);
    await soloEditor.delete.click();
    await expect(popup.getByRole('heading', { name: 'No mappings yet' })).toBeVisible();
    await expect(conf.undo).toBeFocused();
    await expect(footer(popup)).toHaveText('Enter undoes the removal, putting the line back');
    await checkFitAndAccessibility(popup);
    await popup.keyboard.type('x');
    await expect(conf.undo).toBeFocused();
  });

  test('held Enter and aria-disabled controls do not chain-submit or dismiss live Undo', async ({ extension, site }) => {
    const { page, view } = await listViewIn('popup', extension, site, { mappings: 'first  https://a.example/\nsecond  https://b.example/\n' });
    await view.pencil('second').click();
    const editor = rowEditor(page);
    await editor.moveUp.click();
    const conf = lineConfirmation(page);
    await expect(conf.text).toHaveText('Moved "second" to line 1');
    // Move up is now aria-disabled; clicking or pressing Enter/Space on it must not dismiss Undo.
    await expect(editor.moveUp).toHaveAttribute('aria-disabled', 'true');
    await editor.moveUp.click({ force: true });
    await expect(conf.text).toHaveText('Moved "second" to line 1');
    await editor.moveUp.focus();
    await page.keyboard.press('Enter');
    await expect(conf.text).toHaveText('Moved "second" to line 1');
    await page.keyboard.press('Space');
    await expect(conf.text).toHaveText('Moved "second" to line 1');

    // Held Enter repeats on an enabled field/Save do not dismiss the confirmation that just appeared.
    await editor.name.fill('second2');
    await page.keyboard.down('Enter');
    await expect(conf.text).toHaveText('Changed "second2" on line 1');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(conf.text).toHaveText('Changed "second2" on line 1');
  });

  test('unchanged RowEditor Save writes nothing when anchor stands, and reports stale when another window changed or deleted the line', async ({ extension, site }) => {
    const tabDoc = 'mail\thttps://mail.example.com/\nstocks  https://stocks.example.com/\n';
    await extension.seedStorage({ mappings: tabDoc });
    const other = await extension.openRequestPage();
    const { popup } = await popupOnNewPage(extension, site);
    const changes = await extension.watchStorage();

    // Unchanged Save (even with surrounding whitespace added) writes nothing and shows no confirmation.
    await popup.keyboard.type('mail');
    const editor = await editSelectedRow(popup);
    await editor.url.fill('  https://mail.example.com/  ');
    await editor.save.click();
    await expect(searchBox(popup)).toBeFocused();
    await expect(lineConfirmation(popup).text).toHaveCount(0);
    expect(await changes()).toHaveLength(0);
    expect(await storedDocument(extension)).toBe(tabDoc);

    // Concurrent edit in another window: unchanged Save checks worker queue and still reports stale with Edit again (G13).
    await editSelectedRow(popup);
    expect(await other.send({ kind: 'rewrite', line: 1, text: 'mail\thttps://mail.example.com/', name: 'mail', url: 'https://mail-new.example.com/', note: '' })).toMatchObject({ kind: 'applied' });
    await editor.save.click();
    await expect(editor.stale).toContainText('Not saved: line 1, "mail", was changed since this editor opened');
    await expect(editor.editAgain).toBeVisible();
    expect(await storedDocument(extension)).toBe('mail https://mail-new.example.com/\nstocks  https://stocks.example.com/\n');

    // Concurrent deletion in another window: unchanged Save reports stale (gone) with Edit again (G13).
    await editor.cancel.click();
    await searchBox(popup).fill('stocks');
    await editSelectedRow(popup);
    expect(await other.send({ kind: 'remove', line: 2, text: 'stocks  https://stocks.example.com/' })).toMatchObject({ kind: 'applied' });
    await editor.save.click();
    await expect(editor.stale).toContainText('Not saved: line 2, "stocks", has gone from the document');
    await expect(editor.editAgain).toBeVisible();
  });

  test.describe('125% displayScale', () => {
    test.use({ displayScale: 1.25 });

    test('docked Undo after popup Delete fits at 125% displayScale with rows and Undo visible and unchanged row Y-positions', async ({ extension, site }) => {
      await extension.seedStorage({ mappings: DOC });
      const { popup } = await popupOnNewPage(extension, site);
      const rowTops = () => popup.locator('.rows .row').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top)));
      const beforeTops = await rowTops();

      await popup.keyboard.type('wiki');
      const editor = await editSelectedRow(popup);
      await editor.delete.click();

      const conf = lineConfirmation(popup);
      await expect(conf.text).toHaveText('Removed "wiki" from line 10');
      await expect(conf.undo).toBeFocused();
      expect(await rowTops()).toEqual(beforeTops);
      const undoVisible = await conf.undo.evaluate((btn) => {
        const box = btn.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= window.innerHeight;
      });
      expect(undoVisible).toBe(true);
      await checkFitAndAccessibility(popup);

      // A very long mapping name (1,080 chars) keeps focused Undo whole in view above the footer at 125% scale.
      const longName = `long-${'x'.repeat(1075)}`;
      await extension.seedStorage({ mappings: `${longName}  https://long.example/\nmail  https://mail.example/\n` });
      await searchBox(popup).fill('long-');
      const longEditor = await editSelectedRow(popup);
      await longEditor.delete.click();
      await expect(conf.undo).toBeFocused();
      const longUndoVisible = await conf.undo.evaluate((btn) => {
        const box = btn.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= window.innerHeight;
      });
      expect(longUndoVisible).toBe(true);
      await checkFitAndAccessibility(popup);
    });
  });
});
