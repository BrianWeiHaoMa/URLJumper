// Text view ergonomics and merge/refresh safety (G7, G16, G17, G18, G19, G20, G21, G32, F10):
// Ctrl/Cmd+S saving, live debounced error revalidation with counted status and aria-invalid,
// dirty/import indicator with observable conditional Discard changes, dirty Export notice,
// live "Line N, Col M" readout, whole-line jump selection, and silent-overwrite / unmounted-save guards.
import {
  caret,
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  draftLanded,
  expect,
  exportFile,
  holdPageRequests,
  importFile,
  popupOnNewPage,
  refuseWorkerStorage,
  SETTINGS_HOSTS,
  storedDraft,
  test,
  textView,
  textViewIn,
  textViewInPopup,
  textViewOnOptionsPage,
  typeAtEnd,
} from './extension.ts';

const DOC = 'mail  https://mail.example/\ncal  https://cal.example/\n';

for (const host of SETTINGS_HOSTS) {
  test(`in the ${host}, Ctrl+S and Cmd+S save while Alt/Shift/composing chords do not`, async ({ extension, site }) => {
    const { page, view, check } = await textViewIn(host, extension, site, { mappings: DOC });
    await expect(view.save).toHaveAttribute('title', /^Save \((Ctrl\+S|⌘S)\)$/);
    await typeAtEnd(view, 'news  https://news.example/\n');

    // Alt+Ctrl+S, Shift+Ctrl+S, and IME-composing Ctrl+S must not save.
    await page.keyboard.press('Control+Shift+KeyS');
    await page.keyboard.press('Control+Alt+KeyS');
    await view.area.evaluate((area) => {
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true }));
    });
    expect((await extension.readStorage()).mappings).toBe(DOC);
    await expect(view.dirtyLabel).toHaveText('Unsaved changes');

    // Plain Ctrl+S saves.
    await page.keyboard.press('Control+KeyS');
    await expect(view.status).toHaveText('Saved');
    expect((await extension.readStorage()).mappings).toBe(`${DOC}news  https://news.example/\n`);
    await expect(view.dirtyLabel).toHaveCount(0);

    // Plain Meta+S also saves.
    await typeAtEnd(view, 'wiki  https://wiki.example/\n');
    await view.area.evaluate((area) => {
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true }));
    });
    await expect(view.status).toHaveText('Saved');
    expect((await extension.readStorage()).mappings).toBe(`${DOC}news  https://news.example/\nwiki  https://wiki.example/\n`);
    await check();
  });
}

test('live error revalidation stays quiet before Save, announces counts and aria-invalid after Save, resolves stale clicks inside debounce, and clears when fixed', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const view = await textViewOnOptionsPage(extension);

  // Typing invalid text before Save must not scold mid-line.
  await view.area.fill('mail  https://mail.example/\nbroken-one\ncal  https://cal.example/\nbroken-two');
  await expect(view.errors).toHaveCount(0);
  await expect(view.area).not.toHaveAttribute('aria-invalid', 'true');

  // After Save fails, textarea is aria-invalid and status announces the count.
  await view.save.click();
  await expect(view.area).toHaveAttribute('aria-invalid', 'true');
  await expect(view.status).toHaveText('Not saved: 2 errors');
  await expect(view.errors).toHaveText(['Line 2: expected a name and a URL', 'Line 4: expected a name and a URL']);
  await checkAccessibilityInBothSchemes(view.page);

  // Insert a line above line 2 and immediately click the first error button inside the 150ms debounce:
  // synchronous revalidation updates line numbers and selects the new line 3 (whole line, no newline).
  await view.area.evaluate((area: HTMLTextAreaElement) => {
    area.setRangeText('\\ inserted heading\n', 0, 0, 'start');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await view.errors.first().click();
  await expect(view.errors).toHaveText(['Line 3: expected a name and a URL', 'Line 5: expected a name and a URL']);
  expect(await caret(view.area)).toEqual({ focused: true, line: 3, wholeLine: true, inView: true });
  await expect(view.caretReadout).toHaveText('Line 3, Col 1');

  // Fix one error: live debounce updates count to singular "1 error".
  await view.area.fill('\\ inserted heading\nmail  https://mail.example/\nfixed  https://fixed.example/\ncal  https://cal.example/\nbroken-two');
  await expect(view.status).toHaveText('Not saved: 1 error');
  await expect(view.errors).toHaveText(['Line 5: expected a name and a URL']);

  // Fix remaining error: errors, status, and aria-invalid clear automatically.
  await view.area.fill('\\ inserted heading\nmail  https://mail.example/\nfixed  https://fixed.example/\ncal  https://cal.example/\nfixed2  https://fixed2.example/');
  await expect(view.errors).toHaveCount(0);
  await expect(view.area).not.toHaveAttribute('aria-invalid', 'true');
  await expect(view.status).toHaveText('');
});

test('dirty/imported indicator and conditional Discard changes await worker discard, report refusal, and move focus cleanly', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const view = await textViewOnOptionsPage(extension);
  await expect(view.dirtyLabel).toHaveCount(0);
  await expect(view.discardChanges).toHaveCount(0);

  // Typing shows "Unsaved changes" and Discard changes; discarding removes draft and focuses textarea.
  await typeAtEnd(view, 'draft  https://draft.example/\n');
  await draftLanded(extension, `${DOC}draft  https://draft.example/\n`);
  await expect(view.dirtyLabel).toHaveText('Unsaved changes');
  await expect(view.discardChanges).toBeVisible();
  await checkAccessibilityInBothSchemes(view.page);

  await view.discardChanges.click();
  await expect(view.area).toHaveValue(DOC);
  await expect(view.area).toBeFocused();
  await expect(view.dirtyLabel).toHaveCount(0);
  await expect(view.discardChanges).toHaveCount(0);
  expect(await storedDraft(extension.worker)).toBeUndefined();

  // Importing a file shows "Imported <file> — not saved" and Discard changes.
  await importFile(view.page, 'backup.txt', Buffer.from('imported  https://imported.example/\n'));
  await expect(view.dirtyLabel).toHaveText('Imported backup.txt — not saved');
  await draftLanded(extension, 'imported  https://imported.example/\n');

  // If Chrome refuses draft-discard, surface the alert and keep the text intact.
  await refuseWorkerStorage(extension.worker, 'remove', 'Storage remove refused');
  await view.discardChanges.click();
  await expect(view.page.getByRole('alert')).toContainText('Storage remove refused');
  await expect(view.area).toHaveValue('imported  https://imported.example/\n');
  await expect(view.dirtyLabel).toHaveText('Imported backup.txt — not saved');
});

test('Export reports when unsaved edits are excluded while downloading exact stored CRLF bytes, and stays quiet when clean', async ({ extension }) => {
  const crlf = 'mail  https://mail.example/\r\ncal  https://cal.example/\r\n';
  await extension.seedStorage({ mappings: crlf });
  const view = await textViewOnOptionsPage(extension);

  // Clean export: exact bytes, no unsaved-edits caveat.
  expect(await exportFile(view.page)).toEqual({ name: 'URLJumperMappings.txt', bytes: Buffer.from(crlf, 'utf8') });
  await expect(view.exportNotice).toHaveCount(0);

  // Dirty export: exact stored CRLF bytes and honest status notice.
  await typeAtEnd(view, 'unsaved  https://unsaved.example/\n');
  expect(await exportFile(view.page)).toEqual({ name: 'URLJumperMappings.txt', bytes: Buffer.from(crlf, 'utf8') });
  await expect(view.exportNotice).toHaveText('Exported saved mappings (unsaved edits not included)');
  await checkAccessibilityInBothSchemes(view.page);
});

test('live "Line N, Col M" readout tracks caret movement and #view=text&line=N selects whole line while plain #view=text keeps [0, 0]', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const plain = await textViewOnOptionsPage(extension, '#view=text');
  await expect(plain.caretReadout).toHaveText('Line 1, Col 1');
  expect(await plain.area.evaluate((area: HTMLTextAreaElement) => [area.selectionStart, area.selectionEnd])).toEqual([0, 0]);
  await plain.area.focus();
  await plain.page.keyboard.press('ArrowRight');
  await plain.page.keyboard.press('ArrowRight');
  await expect(plain.caretReadout).toHaveText('Line 1, Col 3');
  await plain.page.keyboard.press('ArrowDown');
  await expect(plain.caretReadout).toHaveText('Line 2, Col 3');
  await plain.page.close();

  const jumped = await textViewOnOptionsPage(extension, '#view=text&line=2');
  expect(await caret(jumped.area)).toEqual({ focused: true, line: 2, wholeLine: true, inView: true });
  await expect(jumped.caretReadout).toHaveText('Line 2, Col 1');
  await jumped.page.close();
});

test('editing back to base after another tab saved X does not silently overwrite with Y when that tab saves Y', async ({ extension }) => {
  const P = 'p  https://p.example/\n';
  const X = 'x  https://x.example/\n';
  const Y = 'y  https://y.example/\n';
  await extension.seedStorage({ mappings: P });
  const tabA = await textViewOnOptionsPage(extension);
  const tabB = await textViewOnOptionsPage(extension);

  // Tab A edits P -> P + edit.
  await typeAtEnd(tabA, 'temp  https://temp.example/\n');
  await draftLanded(extension, `${P}temp  https://temp.example/\n`);

  // Tab B saves X.
  await tabB.area.fill(X);
  await tabB.save.click();
  await expect(tabB.status).toHaveText('Saved');

  // Tab A edits back to P (matching its original base P, but NOT stored X).
  await tabA.area.fill(P);
  await draftLanded(extension, P);

  // Tab B saves Y: Tab A must NOT silently overwrite its textarea with Y or discard its draft.
  await tabB.area.fill(Y);
  await tabB.save.click();
  await expect(tabB.status).toHaveText('Saved');

  await expect(tabA.area).toHaveValue(P);
  await expect(tabA.dirtyLabel).toHaveText('Unsaved changes');
  await draftLanded(extension, P);
});

test('a slow Save finishing after leaving Text for Preferences does not yank the user back to List', async ({ extension }) => {
  await extension.seedStorage({ mappings: DOC });
  const view = await textViewOnOptionsPage(extension);
  const held = await holdPageRequests(view.page, 'replace');

  await typeAtEnd(view, 'slow  https://slow.example/\n');
  await view.save.click();
  await expect.poll(() => held.held()).toBe(1);

  // Click List (opens switch question while Save is in flight), then switch to Preferences (unmounts Text).
  const nav = view.page.getByRole('navigation', { name: 'Settings views' });
  await nav.getByRole('button', { name: 'List', exact: true }).click();
  await expect(view.switchQuestion).toBeVisible();
  await nav.getByRole('button', { name: 'Preferences', exact: true }).click();
  await expect(nav.getByRole('button', { name: 'Preferences', exact: true })).toHaveAttribute('aria-current', 'page');

  // Release the held Save: once it resolves, the page must stay on Preferences.
  await held.release();
  await expect.poll(async () => (await extension.readStorage()).mappings).toBe(`${DOC}slow  https://slow.example/\n`);
  await expect(nav.getByRole('button', { name: 'Preferences', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(view.page.getByRole('listbox', { name: 'Search order' })).toBeVisible();
});

for (const scale of [1, 1.25] as const) {
  test.describe(`popup Text view ergonomics at ${scale * 100}% displayScale`, () => {
    test.use({ displayScale: scale });

    test('fits cleanly and passes accessibility with caret readout, dirty bar, Discard changes, and live errors', async ({ extension, site }) => {
      await extension.seedStorage({ mappings: DOC });
      const { popup } = await popupOnNewPage(extension, site);
      const view = await textViewInPopup(popup);
      await expect(view.caretReadout).toHaveText('Line 1, Col 1');
      await checkFitAndAccessibility(popup);

      await typeAtEnd(view, 'broken');
      await expect(view.dirtyLabel).toHaveText('Unsaved changes');
      await expect(view.discardChanges).toBeVisible();
      await checkFitAndAccessibility(popup);

      await view.save.click();
      await expect(view.status).toHaveText('Not saved: 1 error');
      await expect(view.area).toHaveAttribute('aria-invalid', 'true');
      await checkFitAndAccessibility(popup);
    });
  });
}
