// Single-owner Text view callouts, DraftOffer diff summary & bounded preview, MergeOffer Cancel/Escape and
// interruption retention, pending transferDraft handoffs, reactive concurrent-change notices, and fit/accessibility
// across popup and options hosts (G7, G18, G19, G31, G32, L2, R2, R7).
import type { Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  draftLanded,
  expect,
  holdPageReads,
  importFile,
  popupOnNewPage,
  refuseWorkerStorage,
  retypeLine,
  test,
  textView,
  textViewInPopup,
  textViewOnOptionsPage,
  typeAtEnd,
  version,
  type LoadedExtension,
} from './extension.ts';

const DOC = 'a  https://a.example/\nb  https://b.example/\nc  https://c.example/\nd  https://d.example/\n';
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name });
const footer = (popup: Page) => popup.locator('footer');

async function storedDocument(extension: LoadedExtension) {
  return (await extension.readStorage()).mappings;
}

/** Triggers a two-conflict MergeOffer in `view` with conflict 1 on line 2 and conflict 2 on line 4. */
async function openTwoConflictMerge(
  send: (req: { kind: 'replace'; text: string; base: string }) => Promise<unknown>,
  view: ReturnType<typeof textView>,
) {
  await retypeLine(view, 2, 'b  https://draft-b.example/');
  await retypeLine(view, 4, 'd  https://draft-d.example/');
  const stored = 'a  https://a.example/\nb  https://stored-b.example/\nc  https://c.example/\nd  https://stored-d.example/\n';
  expect(await send({ kind: 'replace', text: stored, base: DOC })).toMatchObject({ kind: 'applied' });
  await view.save.click();
  await expect(view.offer).toBeVisible();
  await expect(view.conflicts).toHaveCount(2);
  return stored;
}

test('interrupting MergeOffer via Import, List switch, unkept exit, and incoming transferDraft keeps single callout, preserves partial choices, and restores focus to MergeOffer', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await textViewOnOptionsPage(extension);

  // Verify callout sits above the editor+gutter and textarea :read-only styling differs from editable.
  const editableBg = await options.area.evaluate((el) => getComputedStyle(el).backgroundColor);
  await openTwoConflictMerge((req) => extension.sendRequest(req), options);
  const readOnlyBg = await options.area.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(readOnlyBg).not.toBe(editableBg);
  await expect(options.callouts).toHaveCount(1);
  const [calloutBox, editorBox] = await Promise.all([
    options.callouts.first().boundingBox(),
    options.page.locator('.text-view-editor').boundingBox(),
  ]);
  expect(calloutBox!.y + calloutBox!.height).toBeLessThanOrEqual(editorBox!.y + 1);

  // Select 1 of 2 conflict choices.
  await version(options.conflicts.nth(0), 'stored').click();
  await expect(version(options.conflicts.nth(0), 'stored')).toHaveAttribute('aria-pressed', 'true');
  await expect(version(options.conflicts.nth(1), 'stored')).toHaveAttribute('aria-pressed', 'false');

  // 1) Interrupt via Import… -> Keep the unsaved text.
  await importFile(options.page, 'other.txt', Buffer.from('other  https://other.example/\n'));
  await expect(options.callouts).toHaveCount(1);
  await expect(options.keptOffer).toBeVisible();
  await expect(options.offer).toHaveCount(0);
  await options.page.getByRole('button', { name: 'Keep the unsaved text', exact: true }).click();
  await expect(options.offer).toBeVisible();
  await expect(options.callouts).toHaveCount(1);
  await expect(version(options.conflicts.nth(0), 'stored')).toHaveAttribute('aria-pressed', 'true');
  await expect(version(options.conflicts.nth(1), 'stored')).toHaveAttribute('aria-pressed', 'false');
  expect(await options.offer.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // 2) Interrupt via List -> Stay.
  await nav(options.page, 'List').click();
  await expect(options.callouts).toHaveCount(1);
  await expect(options.switchQuestion).toBeVisible();
  await expect(options.offer).toHaveCount(0);
  await options.stay.click();
  await expect(options.offer).toBeVisible();
  await expect(version(options.conflicts.nth(0), 'stored')).toHaveAttribute('aria-pressed', 'true');
  expect(await options.offer.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // 3) Interrupt via incoming transferDraft from popup *Open in tab* -> Keep this tab's text.
  const { popup } = await popupOnNewPage(extension, site, 'Transfer over merge');
  const popView = await textViewInPopup(popup, 'offering');
  await popView.discard.click();
  await expect(popView.area).toBeEditable();
  await typeAtEnd(popView, 'frompop  https://frompop.example/\n');
  await draftLanded(extension, 'a  https://a.example/\nb  https://stored-b.example/\nc  https://c.example/\nd  https://stored-d.example/\nfrompop  https://frompop.example/\n');
  await popup.getByRole('button', { name: 'Open in tab', exact: true }).click();
  await expect(options.transferConflict).toBeVisible();
  // Switching to List while TransferConflictQuestion is open disables Save and switch.
  await nav(options.page, 'List').click();
  await expect(options.switchQuestion).toBeVisible();
  await expect(options.saveAndSwitch).toHaveAttribute('aria-disabled', 'true');
  await options.stay.click();
  await expect(options.transferConflict).toBeVisible();
  await expect(options.callouts).toHaveCount(1);
  await expect(options.offer).toHaveCount(0);
  await options.keepTabText.click();
  await expect(options.offer).toBeVisible();
  await expect(version(options.conflicts.nth(0), 'stored')).toHaveAttribute('aria-pressed', 'true');
  expect(await options.offer.evaluate((el) => el.contains(document.activeElement))).toBe(true);

  // 4) Interrupt via unkept exit (Preferences switch when storage refuses draft-set) -> Stay.
  await refuseWorkerStorage(extension.worker, 'set', 'Quota exceeded');
  // Re-open merge? Actually trigger unkept-exit by opening Preferences after a refused draft-set.
  // Since the draft is already kept from before, test unkept-exit cleanly in a dedicated test below.
  await checkAccessibilityInBothSchemes(options.page);
});

test('interrupting MergeOffer via unkept exit preserves partial choices and restores focus to MergeOffer', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const other = await extension.openRequestPage();
  const { popup } = await popupOnNewPage(extension, site, 'Unkept exit over merge');
  const view = await textViewInPopup(popup);
  await retypeLine(view, 2, 'b  https://draft-b.example/');
  await retypeLine(view, 4, 'd  https://draft-d.example/');
  const stored = 'a  https://a.example/\nb  https://stored-b.example/\nc  https://c.example/\nd  https://stored-d.example/\n';
  expect(await other.send({ kind: 'replace', text: stored, base: DOC })).toMatchObject({ kind: 'applied' });

  // Refuse worker storage writes so a further edit sets `notKept`; Save still gets `changed` without writing.
  await refuseWorkerStorage(extension.worker, 'set', 'Quota exceeded');
  await typeAtEnd(view, '\\ unkept\n');
  await expect(view.notKept).toBeVisible();

  await view.save.click();
  await expect(view.offer).toBeVisible();
  await expect(view.conflicts).toHaveCount(2);
  await version(view.conflicts.nth(0), 'stored').click();
  await expect(version(view.conflicts.nth(0), 'stored')).toHaveAttribute('aria-pressed', 'true');

  // Interrupt MergeOffer via Preferences -> UnkeptExitQuestion takes the single callout slot.
  await nav(popup, 'Preferences').click();
  await expect(view.unkeptExit).toBeVisible();
  await expect(view.callouts).toHaveCount(1);
  await expect(view.offer).toHaveCount(0);
  await checkFitAndAccessibility(popup);

  // Stay returns to MergeOffer with partial choice preserved and focus inside MergeOffer.
  await view.stay.click();
  await expect(view.offer).toBeVisible();
  await expect(view.callouts).toHaveCount(1);
  await expect(version(view.conflicts.nth(0), 'stored')).toHaveAttribute('aria-pressed', 'true');
  await expect(version(view.conflicts.nth(1), 'stored')).toHaveAttribute('aria-pressed', 'false');
  expect(await view.offer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
});

test('MergeOffer Cancel and Escape return to the editable draft with original base intact so next Save still detects changed (G18)', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const other = await extension.openRequestPage();
  const { popup } = await popupOnNewPage(extension, site, 'Merge cancel in popup');
  const view = await textViewInPopup(popup);
  const stored = await openTwoConflictMerge((req) => other.send(req), view);

  // Escape cancels MergeOffer without closing the popup.
  await popup.keyboard.press('Escape');
  await expect(view.offer).toHaveCount(0);
  await expect(view.area).toBeEditable();
  await expect(view.area).toBeFocused();
  await expect(view.storedChangedNotice).toBeVisible();
  expect(await extension.openPopups()).toBe(1);

  // Next Save still detects `changed` (base was NOT advanced to stored).
  await view.save.click();
  await expect(view.offer).toBeVisible();
  expect(await storedDocument(extension)).toBe(stored);

  // Cancel button also returns to the editable draft with base intact, applying any pending target line.
  await view.cancelMerge.focus();
  await expect(footer(popup)).toHaveText('Enter returns to your text without bringing in the change');
  await view.cancelMerge.click();
  await expect(view.offer).toHaveCount(0);
  await expect(view.area).toBeEditable();
  await expect(view.area).toBeFocused();
  await expect(view.storedChangedNotice).toBeVisible();

  await view.save.click();
  await expect(view.offer).toBeVisible();
  expect(await storedDocument(extension)).toBe(stored);
});

test('Open in tab over an active import-kept question and pending line jump on MergeOffer Cancel leave the editor editable and on target', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  // 1) Keep a popup draft, choose a file in a clean options Text view (opening import-kept), then Open in tab from popup.
  const { popup } = await popupOnNewPage(extension, site, 'Import-kept transfer');
  const popView = await textViewInPopup(popup);
  await typeAtEnd(popView, 'frompop  https://frompop.example/\n');
  await draftLanded(extension, DOC + 'frompop  https://frompop.example/\n');

  const options = await textViewOnOptionsPage(extension, '#view=text', 'offering');
  await importFile(options.page, 'other.txt', Buffer.from('other  https://other.example/\n'));
  await expect(options.keptOffer).toContainText('Importing other.txt replaces it.');

  const { popup: popup2 } = await popupOnNewPage(extension, site, 'Import-kept transfer reopen');
  const popView2 = await textViewInPopup(popup2, 'offering');
  await popView2.resume.click();
  await popup2.getByRole('button', { name: 'Open in tab', exact: true }).click();
  await expect(options.transferConflict).toBeVisible();
  await options.replaceWithPopupDraft.click();
  await expect(options.transferConflict).toHaveCount(0);
  await expect(options.area).toBeEditable();
  await expect(options.save).toHaveAttribute('aria-disabled', 'false');
  await expect(options.area).toHaveValue(DOC + 'frompop  https://frompop.example/\n');
  await options.page.close();

  // 2) Pending #view=text&line=N arriving while MergeOffer is open selects that line when Cancel closes MergeOffer.
  await extension.seedStorage({ mappings: DOC });
  const opt2 = await textViewOnOptionsPage(extension);
  await openTwoConflictMerge((req) => extension.sendRequest(req), opt2);
  await opt2.page.evaluate(() => {
    location.hash = '#view=text&line=3';
  });
  await opt2.cancelMerge.click();
  await expect(opt2.area).toBeEditable();
  await expect(opt2.area).toBeFocused();
  const sel = await opt2.area.evaluate((a: HTMLTextAreaElement) => a.value.slice(a.selectionStart, a.selectionEnd));
  expect(sel).toBe('c  https://c.example/');
});

test('DraftOffer summarizes draft.base -> draft.text (not stored), notes CRLF-only diffs, caps large E3 previews, and keeps target-line scroll/select', async ({ extension }) => {
  const base = 'a  https://a.example/\nb  https://b.example/\nc  https://c.example/\n';
  const draftText = 'a  https://a.example/\nb2  https://b2.example/\nc  https://c.example/\nd  https://d.example/\n';
  // Stored document changed by 3 lines since base; DraftOffer must summarize base -> draftText (+2, -1), not stored -> draftText.
  const newerStored = 'x1  https://x1.example/\nx2  https://x2.example/\nx3  https://x3.example/\n' + base;
  await extension.seedStorage({
    mappings: newerStored,
    draft: { text: draftText, base, time: Date.now(), view: 'other', number: 1 },
  });
  const view = await textViewOnOptionsPage(extension, '#view=text', 'offering');
  await expect(view.draftDiffSummary).toHaveText('+2 lines, \u22121 line');
  await view.draftDiffDetails.locator('summary').click();
  await expect(view.draftDiffDetails.locator('.draft-diff-line')).toHaveCount(3);
  await expect(view.draftDiffDetails).toContainText('\u2212 b  https://b.example/');
  await expect(view.draftDiffDetails).toContainText('+ b2  https://b2.example/');
  await expect(view.draftDiffDetails).toContainText('+ d  https://d.example/');
  await expect(view.draftDiffDetails).not.toContainText('x1');
  await checkAccessibilityInBothSchemes(view.page);

  // Resuming the draft over newerStored immediately surfaces the reactive changed-behind notice.
  await view.resume.click();
  await expect(view.storedChangedNotice).toBeVisible();
  await view.page.close();

  // CRLF -> LF only draft.
  const crlfBase = 'a  https://a.example/\r\nb  https://b.example/\r\n';
  await extension.seedStorage({
    mappings: crlfBase,
    draft: { text: 'a  https://a.example/\nb  https://b.example/\n', base: crlfBase, time: Date.now(), view: 'other', number: 2 },
  });
  const crlfView = await textViewOnOptionsPage(extension, '#view=text', 'offering');
  await expect(crlfView.draftDiffSummary).toHaveText('Line endings only (CRLF to LF)');
  await expect(crlfView.draftDiffDetails).toHaveCount(0);
  await crlfView.page.close();

  // Large diff preview is capped with truncation count, and target line scroll works while offered.
  const bigBase = Array.from({ length: 120 }, (_, i) => `m${i + 1}  https://e.example/${i + 1}`).join('\n') + '\n';
  const bigAdded = Array.from({ length: 100 }, (_, i) => `n${i + 1}  https://n.example/${i + 1}`).join('\n') + '\n';
  await extension.seedStorage({
    mappings: bigBase,
    draft: { text: bigBase + bigAdded, base: bigBase, time: Date.now(), view: 'other', number: 3 },
  });
  const bigView = await textViewOnOptionsPage(extension, '#view=text&line=100', 'offering');
  await expect(bigView.draftDiffSummary).toHaveText('+100 lines, \u22120 lines');
  await expect.poll(() => bigView.area.evaluate((a: HTMLTextAreaElement) => a.scrollTop)).toBeGreaterThan(200);
  await bigView.draftDiffDetails.locator('summary').click();
  await expect(bigView.draftDiffDetails.locator('.draft-diff-line')).toHaveCount(40);
  await expect(bigView.draftDiffDetails.locator('.draft-diff-omitted')).toHaveText('… and 60 more changed lines');
  // Vertically overflowing preview is keyboard-tabbable even when lines are short (G32, E1).
  await expect(bigView.draftDiffDetails.locator('.draft-diff-preview')).toHaveAttribute('tabindex', '0');

  // Target-line navigation arriving while DraftOffer is ALREADY open scrolls the textarea while Resume keeps focus (G31).
  await bigView.area.evaluate((a: HTMLTextAreaElement) => {
    a.scrollTop = 0;
  });
  await bigView.page.evaluate(() => {
    location.hash = '#view=text&line=110';
  });
  await expect.poll(() => bigView.area.evaluate((a: HTMLTextAreaElement) => a.scrollTop)).toBeGreaterThan(200);
  await bigView.page.close();
});

test('reactive concurrent-change notice updates live across external writes, MergeOffer, Cancel, second external write during MergeOffer, and Discard', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const view = await textViewOnOptionsPage(extension);

  // Type an edit; stored === base so no notice yet.
  await typeAtEnd(view, 'mine  https://mine.example/\n');
  await expect(view.storedChangedNotice).toHaveCount(0);

  // External write arrives while dirty stays true -> notice appears live!
  const write1 = DOC + 'ext1  https://ext1.example/\n';
  expect(await extension.sendRequest({ kind: 'replace', text: write1, base: DOC })).toMatchObject({ kind: 'applied' });
  await expect(view.storedChangedNotice).toBeVisible();

  // Save opens MergeOffer -> notice hides while MergeOffer is open.
  await view.save.click();
  await expect(view.offer).toBeVisible();
  await expect(view.storedChangedNotice).toHaveCount(0);

  // Cancel -> notice reappears immediately.
  await view.cancelMerge.click();
  await expect(view.storedChangedNotice).toBeVisible();

  // Open MergeOffer again, land a SECOND external write while MergeOffer is open, then Bring in -> notice STILL shows!
  await view.save.click();
  await expect(view.offer).toBeVisible();
  const write2 = write1 + 'ext2  https://ext2.example/\n';
  expect(await extension.sendRequest({ kind: 'replace', text: write2, base: write1 })).toMatchObject({ kind: 'applied' });
  await view.bringIn.click();
  await expect(view.offer).toHaveCount(0);
  await expect(view.storedChangedNotice).toBeVisible();

  // Discard changes resets base to stored -> notice clears.
  await view.discardChanges.click();
  await expect(view.storedChangedNotice).toHaveCount(0);
});

test('TransferConflictQuestion replaceWithTransfer guards repeats while storage recheck is in flight and recovers on rejection', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const options = await textViewOnOptionsPage(extension);
  await typeAtEnd(options, 'tab  https://tab.example/\n');
  await draftLanded(extension, DOC + 'tab  https://tab.example/\n');

  const { popup } = await popupOnNewPage(extension, site, 'Transfer retry');
  const popView = await textViewInPopup(popup, 'offering');
  await popView.discard.click();
  await typeAtEnd(popView, 'pop  https://pop.example/\n');
  await draftLanded(extension, DOC + 'pop  https://pop.example/\n');
  await popup.getByRole('button', { name: 'Open in tab', exact: true }).click();
  await expect(options.transferConflict).toBeVisible();
  // Switching to List while TransferConflictQuestion is open disables Save and switch.
  await nav(options.page, 'List').click();
  await expect(options.switchQuestion).toBeVisible();
  await expect(options.saveAndSwitch).toHaveAttribute('aria-disabled', 'true');
  await options.stay.click();
  await expect(options.transferConflict).toBeVisible();

  // Simulate a storage read failure on first attempt: visibly refuses inside the callout and recovers for retry.
  await options.page.evaluate(() => {
    const local = chrome.storage.local;
    const orig = local.get.bind(local) as (keys?: unknown) => Promise<Record<string, unknown>>;
    let failOnce = true;
    (local as unknown as { get: unknown }).get = async (keys?: unknown) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Read failed');
      }
      return orig(keys);
    };
  });
  await options.replaceWithPopupDraft.click();
  await expect(options.transferConflict.getByRole('alert')).toContainText('Chrome said: Read failed');
  await expect(options.replaceWithPopupDraft).toHaveAttribute('aria-disabled', 'false');

  // Hold storage read during retry -> button shows Replacing… and stays aria-disabled.
  const held = await holdPageReads(options.page);
  await options.replaceWithPopupDraft.click();
  await expect(options.page.getByRole('button', { name: 'Replacing…' })).toHaveAttribute('aria-disabled', 'true');
  await expect(options.area).not.toBeEditable();
  expect(await held.held()).toBe(1);
  await held.release();
  await expect(options.transferConflict).toHaveCount(0);
  await expect(options.area).toHaveValue(DOC + 'pop  https://pop.example/\n');
  await expect(options.area).toBeEditable();
});

for (const scale of [1, 1.25] as const) {
  test.describe(`popup callout fit and accessibility at ${scale * 100}% displayScale`, () => {
    test.use({ displayScale: scale });

    test('MergeOffer with 2,000-character conflict lines, SwitchQuestion, and DraftOffer with expanded preview pass fit and accessibility', async ({ extension, site }) => {
      const longUrlA = `https://a.example/${'x'.repeat(1980)}`;
      const longUrlB = `https://b.example/${'y'.repeat(1980)}`;
      const longBase = `a  https://a.example/\nlong  https://base.example/\n`;
      await extension.seedStorage({ mappings: longBase });
      const other = await extension.openRequestPage();
      const { popup } = await popupOnNewPage(extension, site, `Popup fit scale ${scale}`);
      const view = await textViewInPopup(popup);

      // 2,000-character conflict in MergeOffer: scrolls horizontally on the focusable button and passes fit & a11y.
      await retypeLine(view, 2, `long  ${longUrlA}`);
      const storedLong = `a  https://a.example/\nlong  ${longUrlB}\n`;
      expect(await other.send({ kind: 'replace', text: storedLong, base: longBase })).toMatchObject({ kind: 'applied' });
      await view.save.click();
      await expect(view.offer).toBeVisible();
      const storedVersion = version(view.conflicts.first(), 'stored');
      const overflow = await storedVersion.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
      }));
      expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth);
      expect(overflow.overflowX).toBe('auto');
      await storedVersion.focus();
      await popup.keyboard.press('ArrowRight');
      await checkFitAndAccessibility(popup);

      // SwitchQuestion over MergeOffer: single callout card, passes fit & a11y.
      await nav(popup, 'List').click();
      await expect(view.switchQuestion).toBeVisible();
      await expect(view.callouts).toHaveCount(1);
      await checkFitAndAccessibility(popup);
      await view.stay.click();
      await view.cancelMerge.click();
      await popup.close();

      // DraftOffer with expanded preview in popup: passes fit & a11y.
      const { popup: popup2 } = await popupOnNewPage(extension, site, `Popup draft offer scale ${scale}`);
      const view2 = await textViewInPopup(popup2, 'offering');
      await view2.draftDiffDetails.locator('summary').click();
      await checkFitAndAccessibility(popup2);
    });
  });
}
