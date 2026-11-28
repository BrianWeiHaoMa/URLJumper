// Section moves in the List view's row editor (In use, "Edit the list"; F14, G7, G12, G13, G15, G31, G32,
// P2, R1, R3) and Undo usage restoration across edits, resets, MV3 worker restarts, and mid-flight popup
// closure (G15, G21, G26, G27, P3, R1, S1, S2).
import {
  checkFitAndAccessibility,
  editSelectedRow,
  expect,
  lineConfirmation,
  listViewIn,
  listViewInPopup,
  popupOnNewPage,
  recordWorkerCalls,
  restartWorker,
  rowEditor,
  SETTINGS_HOSTS,
  slowWorkerReads,
  stallWorkerAfterWriting,
  test,
  watchRequests,
  type LoadedExtension,
} from './extension.ts';

const MAIL = 'mail                 https://mail.example/';
const CAL = 'cal\thttps://cal.example/  \\ its note';
const NEWS = 'news                 https://news.example/';
const DOC = ['\\ TopEmpty', '', '\\ Daily', MAIL, '', '\\ MidEmpty', '', '\\ Later', CAL, NEWS, '', '\\ EndEmpty'].join('\n');
const TEN_USES = [
  1_700_000_000_001,
  1_700_000_000_002,
  1_700_000_000_003,
  1_700_000_000_004,
  1_700_000_000_005,
  1_700_000_000_006,
  1_700_000_000_007,
  1_700_000_000_008,
  1_700_000_000_009,
  1_700_000_000_010,
];
const OTHER_USES = [1_700_000_000_100];

async function stored(extension: LoadedExtension) {
  return extension.readStorage();
}

for (const host of SETTINGS_HOSTS) {
  test(`in the ${host}, moving a row to populated and empty sections is one atomic undoable write keeping usage and editor open`, async ({ extension, site }) => {
    const usage = { 'cal\nhttps://cal.example/': TEN_USES, 'mail\nhttps://mail.example/': OTHER_USES };
    const { page, view, check } = await listViewIn(host, extension, site, { mappings: DOC, usage });
    const calls = await recordWorkerCalls(extension.worker);
    const moves = await watchRequests(extension.worker, 'move');

    await view.pencil('cal').click();
    const editor = rowEditor(page);
    await expect(editor.sectionChoice).toBeVisible();
    await expect(editor.moveUp).toBeVisible();
    await expect(editor.moveDown).toBeVisible();
    // Current section ("Later") is disabled and Move to section is disabled until another section is chosen.
    await expect(editor.sectionChoice.getByRole('option', { name: 'Later' })).toHaveAttribute('aria-disabled', 'true');
    await expect(editor.sectionChoice.getByRole('option', { name: 'Later' })).toHaveAttribute('aria-selected', 'true');
    await expect(editor.moveToSection).toHaveAttribute('aria-disabled', 'true');

    // Arrow-key browsing inside SectionChoice does NOT send a move request.
    await editor.sectionChoice.focus();
    await page.keyboard.press('ArrowUp');
    await expect(editor.sectionChoice.getByRole('option', { name: 'MidEmpty' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowUp');
    await expect(editor.sectionChoice.getByRole('option', { name: 'Daily' })).toHaveAttribute('aria-selected', 'true');
    expect(await moves()).toEqual([]);

    // Confirm with Move to section: moves `cal` after `mail` in Daily in one atomic { mappings, usage } write.
    await editor.moveToSection.click();
    const confirmation = lineConfirmation(page);
    await expect(confirmation.text).toHaveText('Moved "cal" to line 5');
    const afterDaily = ['\\ TopEmpty', '', '\\ Daily', MAIL, CAL, '', '\\ MidEmpty', '', '\\ Later', NEWS, '', '\\ EndEmpty'].join('\n');
    expect((await stored(extension)).mappings).toBe(afterDaily);
    expect((await stored(extension)).usage).toEqual(usage);
    expect((await calls()).filter(([method]) => method === 'storage.set').map(([, items]) => Object.keys(items as object).sort())).toEqual([['mappings', 'usage']]);
    // Editor stays open on `cal`; Daily is now its current section.
    await expect(editor.name).toHaveValue('cal');
    await expect(editor.sectionChoice.getByRole('option', { name: 'Daily' })).toHaveAttribute('aria-disabled', 'true');
    await expect(editor.moveToSection).toHaveAttribute('aria-disabled', 'true');
    await check();

    // Move down into empty middle section via Enter inside SectionChoice: must land before \ Later, not after it.
    await editor.sectionChoice.focus();
    await page.keyboard.press('ArrowDown');
    await expect(editor.sectionChoice.getByRole('option', { name: 'MidEmpty' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(confirmation.text).toHaveText('Moved "cal" to line 7');
    const afterMid = ['\\ TopEmpty', '', '\\ Daily', MAIL, '', '\\ MidEmpty', CAL, '', '\\ Later', NEWS, '', '\\ EndEmpty'].join('\n');
    expect((await stored(extension)).mappings).toBe(afterMid);

    // Move down into empty bottom section, then up into empty top section.
    await editor.sectionChoice.getByRole('option', { name: 'EndEmpty' }).click();
    await editor.moveToSection.click();
    await expect(confirmation.text).toHaveText('Moved "cal" to line 12');
    const afterEnd = ['\\ TopEmpty', '', '\\ Daily', MAIL, '', '\\ MidEmpty', '', '\\ Later', NEWS, '', '\\ EndEmpty', CAL].join('\n');
    expect((await stored(extension)).mappings).toBe(afterEnd);

    await editor.sectionChoice.getByRole('option', { name: 'TopEmpty' }).click();
    await editor.moveToSection.click();
    await expect(confirmation.text).toHaveText('Moved "cal" to line 2');
    const afterTop = ['\\ TopEmpty', CAL, '', '\\ Daily', MAIL, '', '\\ MidEmpty', '', '\\ Later', NEWS, '', '\\ EndEmpty'].join('\n');
    expect((await stored(extension)).mappings).toBe(afterTop);

    // Undo reverses back to EndEmpty (line 12), and Undo's Undo reapplies back to TopEmpty (line 2).
    await confirmation.undo.click();
    await expect(confirmation.text).toHaveText('Moved "cal" back to line 12');
    expect((await stored(extension)).mappings).toBe(afterEnd);
    await confirmation.undo.click();
    await expect(confirmation.text).toHaveText('Moved "cal" back to line 2');
    expect((await stored(extension)).mappings).toBe(afterTop);
    expect((await stored(extension)).usage).toEqual(usage);
  });
}

test.describe('fractional scale popup fit', () => {
  test.use({ displayScale: 1.25 });

  test('in the popup at 1.25 scale, section move editor and confirmation fit cleanly', async ({ extension, site }) => {
    const compact = ['\\ Daily', MAIL, '', '\\ Later', CAL].join('\n');
    const { page, view } = await listViewIn('popup', extension, site, { mappings: compact });
    await view.pencil('mail').click();
    const editor = rowEditor(page);
    await checkFitAndAccessibility(page);
    await editor.sectionChoice.getByRole('option', { name: 'Later' }).click();
    await editor.moveToSection.click();
    await expect(lineConfirmation(page).text).toHaveText('Moved "mail" to line 5');
    await checkFitAndAccessibility(page);
  });
});

test('vanished heading, duplicate-name barrier, heading-less list, and popup suggestion editor guards hold', async ({ extension, site }) => {
  // 1. Vanished heading: refuses cleanly without falling back to index 0 or end of document.
  const other = await extension.openRequestPage();
  const base = ['\\ First', MAIL, '\\ Second', CAL, '\\ Third', NEWS].join('\n');
  const { page, view } = await listViewIn('popup', extension, site, { mappings: base });
  await view.pencil('mail').click();
  const editor = rowEditor(page);
  await editor.note.fill('unsaved note');
  await editor.sectionChoice.getByRole('option', { name: 'Third' }).click();
  // Another page removes \ Third while the editor holds its HeadingIdentity.
  const withoutThird = ['\\ First', MAIL, '\\ Second', CAL, NEWS].join('\n');
  expect(await other.send({ kind: 'replace', text: withoutThird, base })).toMatchObject({ kind: 'applied' });
  await expect(editor.sectionChoice.getByRole('option')).toHaveCount(2);
  // Pressing Enter in SectionChoice when chosen === null must NOT fall back to index 0 (\ First).
  await editor.sectionChoice.focus();
  await page.keyboard.press('Enter');
  await expect(editor.said).toHaveText('Not moved: the section you chose is no longer in the document, and nothing was stored.');
  expect((await stored(extension)).mappings).toBe(withoutThird);
  await expect(editor.note).toHaveValue('unsaved note');
  // Pre-heading row: chosen starts null; pressing Enter twice must neither select index 0 nor move the row.
  await editor.cancel.click();
  const preHeadingDoc = `${MAIL}\n\\ First\n${CAL}\n`;
  await extension.seedStorage({ mappings: preHeadingDoc });
  await view.pencil('mail').click();
  await expect(editor.sectionChoice.getByRole('option', { selected: true })).toHaveCount(0);
  await editor.sectionChoice.focus();
  await page.keyboard.press('Enter');
  await expect(editor.sectionChoice.getByRole('option', { selected: true })).toHaveCount(0);
  await page.keyboard.press('Enter');
  expect((await stored(extension)).mappings).toBe(preHeadingDoc);

  // 2. Duplicate-name barrier: moving `a` past an unreadable duplicate `a` is refused.
  const dupDoc = ['\\ One', 'a  https://a.example/', '\\ Two', 'a  https://dup.example/', 'b  https://b.example/'].join('\n');
  await extension.seedStorage({ mappings: dupDoc });
  await view.pencil('a').click();
  await editor.sectionChoice.getByRole('option', { name: 'Two' }).click();
  await expect(editor.moveToSection).toHaveAttribute('aria-disabled', 'true');
  await editor.moveToSection.click({ force: true });
  expect((await stored(extension)).mappings).toBe(dupDoc);

  // 3. Heading-less document: section-move UI is absent.
  await extension.seedStorage({ mappings: `${MAIL}\n${NEWS}\n` });
  await view.pencil('mail').click();
  await expect(editor.sectionChoice).toHaveCount(0);
  await expect(editor.moveToSection).toHaveCount(0);
  await expect(editor.moveDown).toBeVisible();

  // 4. Popup suggestion editor: section-move UI is absent even when headings exist (G31).
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.keyboard.type('cal');
  const suggestionEditor = await editSelectedRow(popup);
  await expect(suggestionEditor.sectionChoice).toHaveCount(0);
  await expect(suggestionEditor.moveToSection).toHaveCount(0);
});

test('Delete and key-changing Rewrite Undo restore exact 10 uses or prior absence, keep forward rewrite fresh, and restore even after Reset learned order', async ({ extension, site }) => {
  const calKey = 'cal\nhttps://cal.example/';
  const mailKey = 'mail\nhttps://mail.example/';
  const initialDoc = `${MAIL}\n${CAL}\n${NEWS}\n`;
  const initialUsage = { [calKey]: TEN_USES, [mailKey]: OTHER_USES };
  // `news` has NO usage entry (prior absence).
  await extension.seedStorage({ mappings: initialDoc, usage: initialUsage });
  const other = await extension.openRequestPage();

  // 1. Delete 10-use mapping -> Undo restores exact 10 timestamps.
  const { popup } = await popupOnNewPage(extension, site);
  await popup.keyboard.type('cal');
  const editor = await editSelectedRow(popup);
  await editor.delete.click();
  const confirmation = lineConfirmation(popup);
  await expect(confirmation.text).toHaveText('Removed "cal" from line 2');
  expect((await stored(extension)).usage).toEqual({ [mailKey]: OTHER_USES });

  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Put "cal" back as line 2');
  expect((await stored(extension)).usage).toEqual(initialUsage);

  // 2. Delete unused mapping (`news`) -> Undo preserves absence (no `[now]` invented).
  await popup.getByRole('combobox').fill('news');
  await (await editSelectedRow(popup)).delete.click();
  await expect(confirmation.text).toHaveText('Removed "news" from line 3');
  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Put "news" back as line 3');
  expect((await stored(extension)).usage).toEqual(initialUsage);

  // 3. Forward URL-changing rewrite starts learning afresh; Undo restores exact 10 uses; Undo's Undo restores the new key's use.
  await popup.getByRole('combobox').fill('cal');
  const editCal = await editSelectedRow(popup);
  await editCal.url.fill('https://cal2.example/');
  await editCal.save.click();
  await expect(confirmation.text).toHaveText('Changed "cal" on line 2');
  const afterRewriteUsage = (await stored(extension)).usage as Record<string, number[]>;
  expect(afterRewriteUsage[calKey]).toBeUndefined();
  expect(afterRewriteUsage['cal\nhttps://cal2.example/']).toHaveLength(1);
  const newKeyTime = afterRewriteUsage['cal\nhttps://cal2.example/']![0]!;

  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Changed "cal" back on line 2');
  expect((await stored(extension)).usage).toEqual(initialUsage);

  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Changed "cal" back on line 2');
  expect((await stored(extension)).usage).toEqual({ [mailKey]: OTHER_USES, 'cal\nhttps://cal2.example/': [newKeyTime] });

  // 4. Same-key note-only rewrite preserves usage untouched.
  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Changed "cal" back on line 2');
  await popup.getByRole('combobox').fill('cal');
  const editNote = await editSelectedRow(popup);
  await editNote.note.fill('updated note');
  await editNote.save.click();
  await expect(confirmation.text).toHaveText('Changed "cal" on line 2');
  expect((await stored(extension)).usage).toEqual(initialUsage);
  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Changed "cal" back on line 2');
  expect((await stored(extension)).usage).toEqual(initialUsage);

  // 5. Intervening Reset learned order from another surface: Undo still brings back the dropped 10 timestamps (G27, P3).
  await popup.getByRole('combobox').fill('cal');
  await (await editSelectedRow(popup)).delete.click();
  await expect(confirmation.text).toHaveText('Removed "cal" from line 2');
  expect(await other.send({ kind: 'reset-usage' })).toEqual({ kind: 'done' });
  expect((await stored(extension)).usage).toBeUndefined();
  await confirmation.undo.click();
  await expect(confirmation.text).toHaveText('Put "cal" back as line 2');
  expect((await stored(extension)).usage).toEqual({ [calKey]: TEN_USES });
});

test('Undo restores line and dropped usage across MV3 service-worker restart and mid-flight popup closure', async ({ extension, site }) => {
  const calKey = 'cal\nhttps://cal.example/';
  const mailKey = 'mail\nhttps://mail.example/';
  const initialDoc = `${MAIL}\n${CAL}\n`;
  const initialUsage = { [calKey]: TEN_USES, [mailKey]: OTHER_USES };
  await extension.seedStorage({ mappings: initialDoc, usage: initialUsage });
  // Open helper request tab before the popup so it does not steal focus and close the popup later.
  const other = await extension.openRequestPage();

  // 1. Delete, restart the MV3 service worker, then click Undo: both document and 10 timestamps return.
  const { popup } = await popupOnNewPage(extension, site);
  await popup.keyboard.type('cal');
  await (await editSelectedRow(popup)).delete.click();
  const confirmation = lineConfirmation(popup);
  await expect(confirmation.text).toHaveText('Removed "cal" from line 2');
  expect((await stored(extension)).usage).toEqual({ [mailKey]: OTHER_USES });

  await restartWorker(extension.context, extension.worker, async () => {
    await confirmation.undo.click();
    await expect(confirmation.text).toHaveText('Put "cal" back as line 2');
  });
  expect((await stored(extension)).mappings).toBe(initialDoc);
  expect((await stored(extension)).usage).toEqual(initialUsage);

  // 2. Delete again, slow worker reads so Undo is in flight, close the popup mid-Undo, and verify atomic completion.
  const undos = await watchRequests(extension.worker, 'undo');
  const view = await listViewInPopup(popup);
  await view.pencil('cal').click();
  await rowEditor(popup).delete.click();
  await expect(confirmation.text).toHaveText('Removed "cal" from line 2');

  await slowWorkerReads(extension.worker, 'mappings', 1_500);
  await confirmation.undo.click();
  await expect.poll(undos).toHaveLength(1);
  await popup.close();
  // Wait on the worker's single FIFO queue for the closed popup's Undo to finish committing.
  expect(await other.send({ kind: 'remove-intent', windowId: -1, time: 0 })).toEqual({ kind: 'done' });
  expect((await stored(extension)).mappings).toBe(initialDoc);
  expect((await stored(extension)).usage).toEqual(initialUsage);

  // 3. Worker stops after Undo's atomic { mappings, usage } write lands and before replying (G21, S1, S2).
  const { popup: popup2 } = await popupOnNewPage(extension, site);
  await popup2.keyboard.type('cal');
  await (await editSelectedRow(popup2)).delete.click();
  const confirmation2 = lineConfirmation(popup2);
  await expect(confirmation2.text).toHaveText('Removed "cal" from line 2');
  await stallWorkerAfterWriting(extension.worker, 'mappings');
  await confirmation2.undo.click();
  await expect.poll(async () => (await stored(extension)).mappings).toBe(initialDoc);
  expect((await stored(extension)).usage).toEqual(initialUsage);
  await restartWorker(extension.context, extension.worker, () => other.send({ kind: 'remove-intent', windowId: -1, time: 0 }));
  expect((await stored(extension)).mappings).toBe(initialDoc);
  expect((await stored(extension)).usage).toEqual(initialUsage);
});
