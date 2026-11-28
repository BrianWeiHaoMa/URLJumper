// Popup fit under height clamping and Name form ergonomics (G7, G8, G9, G14, G32, F13, P2, L2):
// clamped 125%-scale fit across Search, Text, Preferences, and Name form; bounded section lists with
// duplicate (line N) labels; 1-line keyboard-scrollable preview; neutral pristine empty fields vs touched
// or attempted invalid fields; SectionChoice Enter advancing focus to Save without submitting; and URL
// edge-whitespace trimming while inner whitespace stays refused.
import type { Page } from '@playwright/test';
import {
  boxEdgeDrawnWhole,
  checkFit,
  checkFitAndAccessibility,
  exampleFromSpecification,
  expect,
  listViewInPopup,
  nameForm,
  popupOnNewPage,
  rowEditor,
  test,
  textAreaEdgeDrawnWhole,
  textViewInPopup,
} from './extension.ts';

const footer = (popup: Page) => popup.locator('footer');

test.describe('at a display scale of 1.25', () => {
  test.use({ displayScale: 1.25 });

  test('Search 7th row, Text Save/status/errors with stacked marks, Preferences, and Name form fit cleanly above the visible footer', async ({ extension, site }) => {
    test.slow();
    // Search: 10 rows so 7 are in the window and a cue sits below; ArrowDown reveals the 7th row whole above footer.
    const tenRows = Array.from({ length: 10 }, (_, i) => `item${i + 1}  https://item${i + 1}.example/path`).join('\n') + '\n';
    await extension.seedStorage({ mappings: tenRows });
    const { popup: searchPopup } = await popupOnNewPage(extension, site, 'Search at 125%');
    await checkFitAndAccessibility(searchPopup);
    for (let i = 0; i < 7; i++) await searchPopup.keyboard.press('ArrowDown');
    const seventh = searchPopup.locator('[role="option"]').nth(6);
    await expect(seventh).toHaveAttribute('aria-selected', 'true');
    const searchFit = await searchPopup.evaluate(() => {
      const row = document.querySelectorAll<HTMLElement>('[role="option"]')[6]!;
      const name = row.querySelector<HTMLElement>('.row-name')!.getBoundingClientRect();
      const url = row.querySelector<HTMLElement>('.row-url')!.getBoundingClientRect();
      const view = document.querySelector<HTMLElement>('.view')!.getBoundingClientRect();
      const foot = document.querySelector<HTMLElement>('footer')!.getBoundingClientRect();
      return {
        nameWhole: name.top >= view.top - 0.5 && name.bottom <= view.bottom + 0.5,
        urlWhole: url.top >= view.top - 0.5 && url.bottom <= view.bottom + 0.5,
        aboveFooter: url.bottom <= foot.top + 0.5,
        footerInView: foot.top >= 0 && foot.bottom <= innerHeight + 0.5,
      };
    });
    expect(searchFit).toEqual({ nameWhole: true, urlWhole: true, aboveFooter: true, footerInView: true });
    await checkFitAndAccessibility(searchPopup);
    await searchPopup.close();

    // Text view: stacked marks on first and last lines stay whole; Save, status, and errors stay reachable above footer.
    const middle = Array.from({ length: 38 }, (_, i) => `m${i + 1}  https://m${i + 1}.example/`);
    const stackedDoc = ['ปั้้้  https://above.example/', ...middle, 'ปุุุ  https://below.example/'].join('\n');
    await extension.seedStorage({ mappings: stackedDoc });
    const { popup: textPopup } = await popupOnNewPage(extension, site, 'Text at 125%');
    const textView = await textViewInPopup(textPopup);
    await expect(textView.save).toBeVisible();
    expect(await textAreaEdgeDrawnWhole(textPopup, textView.area, 'top')).toBe(true);
    expect(await textAreaEdgeDrawnWhole(textPopup, textView.area, 'bottom')).toBe(true);
    await checkFitAndAccessibility(textPopup);
    await textView.area.fill(`broken\n${stackedDoc}`);
    await textView.save.click();
    await expect(textView.status).toHaveText('Not saved: 1 error');
    await expect(textView.errors).toHaveText(['Line 1: expected a name and a URL']);
    await textView.errors.first().scrollIntoViewIfNeeded();
    const textBoxes = await textPopup.evaluate(() => {
      const foot = document.querySelector('footer')!.getBoundingClientRect();
      const view = document.querySelector('.view')!.getBoundingClientRect();
      const err = document.querySelector('.text-error')!.getBoundingClientRect();
      return {
        footerInView: foot.top >= 0 && foot.bottom <= innerHeight + 0.5,
        errorAboveFooter: err.top >= view.top - 0.5 && err.bottom <= foot.top + 0.5,
      };
    });
    expect(textBoxes).toEqual({ footerInView: true, errorAboveFooter: true });
    await checkFitAndAccessibility(textPopup);
    await textPopup.close();

    // Preferences: fits and passes accessibility; bottom control is revealable above visible footer.
    const { popup: prefPopup } = await popupOnNewPage(extension, site, 'Preferences at 125%');
    await prefPopup.getByRole('button', { name: 'Settings' }).click();
    const shortcutsBtn = prefPopup.getByRole('button', { name: 'Change shortcuts in Chrome' });
    await shortcutsBtn.scrollIntoViewIfNeeded();
    await expect(shortcutsBtn).toBeInViewport();
    await checkFitAndAccessibility(prefPopup);
    await prefPopup.close();

    // Name form: 3-section and 18-section documents fit at 125% scale.
    await extension.seedStorage({ mappings: exampleFromSpecification() });
    const { popup: name3Popup } = await popupOnNewPage(extension, site, 'Name 3 sections at 125%');
    await name3Popup.getByRole('button', { name: 'Name this page' }).click();
    await expect(nameForm(name3Popup).sections).toBeVisible();
    await checkFitAndAccessibility(name3Popup);
    await name3Popup.close();

    const eighteen = Array.from({ length: 18 }, (_, i) => `\\ Section ${i + 1}\nm${i + 1}  https://m${i + 1}.example/\n`).join('\n');
    await extension.seedStorage({ mappings: eighteen });
    const { popup: name18Popup } = await popupOnNewPage(extension, site, 'Name 18 sections at 125%');
    await name18Popup.getByRole('button', { name: 'Name this page' }).click();
    await expect(nameForm(name18Popup).sections).toBeVisible();
    await checkFitAndAccessibility(name18Popup);
    await name18Popup.close();
  });
});

test('Name form caps section lists on 3-section and 18-section documents and labels duplicate headings with line numbers', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: exampleFromSpecification() });
  const { popup } = await popupOnNewPage(extension, site, 'Three sections');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await expect(form.sections).toBeVisible();
  const threeHeight = await form.sections.evaluate((el) => el.getBoundingClientRect().height);
  expect(threeHeight).toBeLessThanOrEqual(115);
  await checkFitAndAccessibility(popup);
  await popup.close();

  const eighteen = Array.from({ length: 18 }, (_, i) => `\\ Section ${i + 1}\nm${i + 1}  https://m${i + 1}.example/\n`).join('\n');
  await extension.seedStorage({ mappings: eighteen });
  const { popup: p18 } = await popupOnNewPage(extension, site, 'Eighteen sections');
  await p18.getByRole('button', { name: 'Name this page' }).click();
  const form18 = nameForm(p18);
  const metrics18 = await form18.sections.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    scrolls: el.scrollHeight > el.clientHeight,
  }));
  expect(metrics18.height).toBeLessThanOrEqual(115);
  expect(metrics18.scrolls).toBe(true);
  await checkFitAndAccessibility(p18);
  await p18.close();

  // Duplicate section names get (line N) while unique ones stay plain; choosing a duplicate writes to that exact section.
  const dupDoc = '\\ Work\nw1  https://w1.example/\n\n\\ Home\nh1  https://h1.example/\n\n\\ Work\nw2  https://w2.example/\n';
  await extension.seedStorage({ mappings: dupDoc });
  const { page, popup: dupPopup } = await popupOnNewPage(extension, site, 'Duplicate headings');
  await dupPopup.getByRole('button', { name: 'Name this page' }).click();
  const dupForm = nameForm(dupPopup);
  await expect(dupForm.sections.getByRole('option')).toHaveText(['End of document', 'Work (line 1)', 'Home', 'Work (line 7)']);
  await dupForm.name.fill('second-work');
  await dupForm.section('Work (line 7)').click();
  await expect(dupForm.where).toHaveText('Line 9, at the end of the section "Work (line 7)"');
  await dupForm.save.click();
  await expect(dupPopup.getByRole('status')).toHaveText('Saved "second-work" as line 9');
  expect((await extension.readStorage()).mappings).toBe(`${dupDoc}second-work ${page.url()}\n`);
});

test('untouched empty required fields stay neutral; editing and clearing or attempting Save shows alert border and problem text', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'a  https://a.example/\n' });
  const { popup } = await popupOnNewPage(extension, site, 'Pristine form');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await expect(form.name).toHaveAttribute('aria-invalid', 'false');
  await expect(form.problem).toHaveText('');
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');
  const neutralBorder = await form.name.evaluate((el) => getComputedStyle(el).borderColor);

  // Attempting Save on pristine empty field reveals invalid state and alert border without storing.
  await form.name.press('Enter');
  await expect(form.name).toHaveAttribute('aria-invalid', 'true');
  await expect(form.problem).toHaveText('Line 2 needs a name.');
  const alertBorder = await form.name.evaluate((el) => getComputedStyle(el).borderColor);
  expect(alertBorder).not.toBe(neutralBorder);
  await checkFitAndAccessibility(popup);
  await popup.close();

  // Touching and clearing Name also reveals invalid state.
  const { popup: touchedPopup } = await popupOnNewPage(extension, site, 'Touched form');
  await touchedPopup.getByRole('button', { name: 'Name this page' }).click();
  const touchedForm = nameForm(touchedPopup);
  await touchedForm.name.fill('x');
  await touchedForm.name.fill('');
  await expect(touchedForm.name).toHaveAttribute('aria-invalid', 'true');
  await expect(touchedForm.problem).toHaveText('Line 2 needs a name.');
  await touchedPopup.close();

  // Add mapping: both Name and URL start pristine empty; typing a taken name still names its line while URL stays neutral.
  const { popup: listPopup } = await popupOnNewPage(extension, site, 'Add mapping pristine');
  const list = await listViewInPopup(listPopup);
  await list.addMapping.click();
  const addForm = nameForm(listPopup);
  await expect(addForm.name).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.url).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.problem).toHaveText('');
  await addForm.name.fill('A');
  await expect(addForm.name).toHaveAttribute('aria-invalid', 'true');
  await expect(addForm.url).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.problem).toHaveText('Line 1 already has the name "a".');
  await addForm.name.fill('fresh');
  await expect(addForm.name).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.url).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.problem).toHaveText('');
  await addForm.name.press('Enter');
  await expect(addForm.url).toHaveAttribute('aria-invalid', 'true');
  await expect(addForm.problem).toHaveText('Line 2 needs a URL.');
  await checkFitAndAccessibility(listPopup);
});

test('long URL preview stays on one keyboard-scrollable line; fitProblems still rejects non-focusable horizontal overflow', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'a  https://a.example/\n' });
  const { popup } = await popupOnNewPage(extension, site, 'Preview scroll');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await form.name.fill('short');
  await form.url.fill('https://a.example/');
  await expect(form.previewLine).toHaveAttribute('tabindex', '-1');

  const longUrl = `https://example.com/${'segment/'.repeat(60)}`;
  await form.url.fill(longUrl);
  const metrics = await form.previewLine.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    scrolls: el.scrollWidth > el.clientWidth,
    tabIndex: el.tabIndex,
    label: el.getAttribute('aria-label'),
  }));
  expect(metrics.height).toBeLessThanOrEqual(40);
  expect(metrics.scrolls).toBe(true);
  expect(metrics.tabIndex).toBe(0);
  expect(metrics.label).toBe('Line preview');
  await form.previewLine.focus();
  await expect(footer(popup)).toHaveText('Enter does nothing');
  await popup.keyboard.press('ArrowRight');
  await expect.poll(() => form.previewLine.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await checkFitAndAccessibility(popup);

  // Removing tabIndex from overflowing preview must fail checkFit (allowance is scoped to keyboard-focusable .preview-line).
  await form.previewLine.evaluate((el) => (el.tabIndex = -1));
  const previewFailure = await checkFit(popup).then(
    () => 'fits',
    (err: Error) => err.message,
  );
  expect(previewFailure).toContain('cut across: pre.preview-line');
});

test('Enter in SectionChoice chooses the section and moves focus to Save without submitting; concurrent heading removal falls back to End of document', async ({ extension, site }) => {
  const doc = '\\ Work\nw  https://w.example/\n\n\\ Home\nh  https://h.example/\n';
  await extension.seedStorage({ mappings: doc });
  const { page, popup } = await popupOnNewPage(extension, site, 'Section Enter');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);

  // With empty Name (Save aria-disabled), Enter in SectionChoice still chooses section and focuses Save without submitting.
  await form.sections.focus();
  await expect(footer(popup)).toHaveText('Enter chooses this section and moves to Save');
  await popup.keyboard.press('ArrowDown');
  await popup.keyboard.press('Enter');
  await expect(form.save).toBeFocused();
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');
  await expect(form.where).toHaveText('Line 3, at the end of the section "Work"');
  expect((await extension.readStorage()).mappings).toBe(doc);

  // With valid Name, Enter in SectionChoice chooses Home and focuses Save without submitting; Enter on Save submits.
  await form.name.fill('myhome');
  await form.sections.focus();
  await popup.keyboard.press('ArrowDown');
  await expect(form.sections.getByRole('option', { selected: true })).toHaveText('Home');
  await popup.keyboard.press('Enter');
  await expect(form.save).toBeFocused();
  await expect(footer(popup)).toHaveText('Enter saves it as line 6');
  expect((await extension.readStorage()).mappings).toBe(doc);

  // Enter on .view outside text inputs does not submit.
  await popup.evaluate(() => {
    const view = document.querySelector<HTMLElement>('.view')!;
    view.tabIndex = 0;
    view.focus();
  });
  await expect(footer(popup)).toHaveText('Enter does nothing');
  await popup.keyboard.press('Enter');
  expect((await extension.readStorage()).mappings).toBe(doc);

  // Concurrent storage redraw removes the chosen heading (Home) while SectionChoice is focused: Enter falls back to End of document.
  await extension.seedStorage({ mappings: '\\ Work\nw  https://w.example/\n' });
  await expect(form.sections.getByRole('option')).toHaveText(['End of document', 'Work']);
  await form.sections.focus();
  await expect(footer(popup)).toHaveText('Enter chooses End of document and moves to Save');
  await popup.keyboard.press('Enter');
  await expect(form.save).toBeFocused();
  await expect(form.where).toHaveText('Line 3, at the end of the document');
  await popup.keyboard.press('Enter');
  await expect(popup.getByRole('status')).toHaveText('Saved "myhome" as line 3');
  expect((await extension.readStorage()).mappings).toBe(`\\ Work\nw  https://w.example/\nmyhome ${page.url()}\n`);
});

test('URL leading and trailing whitespace is trimmed in NameForm and RowEditor while inner whitespace stays refused', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'a  https://a.example/\n' });
  const { popup } = await popupOnNewPage(extension, site, 'URL trim');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await form.name.fill('trimmed');
  await form.url.fill('https://example.com/a b');
  await expect(form.url).toHaveAttribute('aria-invalid', 'true');
  await expect(form.problem).toHaveText('Line 2: a URL cannot contain spaces or other whitespace.');
  await form.url.fill('  https://example.com/clean  ');
  await expect(form.url).toHaveAttribute('aria-invalid', 'false');
  await expect(form.problem).toHaveText('');
  await expect(form.previewLine).toHaveText('trimmed https://example.com/clean');
  await form.url.press('Enter');
  await expect(popup.getByRole('status')).toHaveText('Saved "trimmed" as line 2');
  expect((await extension.readStorage()).mappings).toBe('a  https://a.example/\ntrimmed https://example.com/clean\n');

  // RowEditor also trims edge whitespace and refuses inner whitespace.
  await popup.getByRole('button', { name: 'Edit "a"' }).click();
  const editor = rowEditor(popup);
  await editor.url.fill('https://a.example/x y');
  await expect(editor.url).toHaveAttribute('aria-invalid', 'true');
  await editor.url.fill('\thttps://a.example/updated  ');
  await expect(editor.url).toHaveAttribute('aria-invalid', 'false');
  await editor.url.press('Enter');
  await expect(popup.getByRole('status')).toHaveText('Changed "a" on line 1');
  expect((await extension.readStorage()).mappings).toBe('a  https://a.example/updated\ntrimmed https://example.com/clean\n');
});

test('Name form preview draws ordinary and stacked Thai marks whole without clipping while staying one scrollable line', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'a  https://a.example/\n' });
  const { popup } = await popupOnNewPage(extension, site, 'Preview marks');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  await form.url.fill('https://a.example/');

  const setPreviewTransparent = (transparent: boolean) =>
    form.previewLine.evaluate((el: HTMLElement, on) => {
      const value = on ? 'transparent' : '';
      el.style.background = value;
      const code = el.querySelector<HTMLElement>('code');
      if (code) code.style.background = value;
    }, transparent);

  for (const [label, sample] of [
    ['latin', 'gpqyÉ'],
    ['thai-normal', 'ปั้นฎฏ'],
    ['thai-stacked', 'ปั้้้ ปุุุ'],
  ] as const) {
    await form.name.fill(sample);
    await checkFitAndAccessibility(popup);
    await setPreviewTransparent(true);
    const top = await boxEdgeDrawnWhole(popup, form.previewLine, 'top');
    await setPreviewTransparent(false);
    expect(top, `${label} top`).toBe(true);
  }
  // Bottom-only stacked Thai marks also raise line-height above the 16px base so lower marks are not clipped.
  await form.name.fill('ปุุุ');
  const bottomMarksLineHeight = await form.previewLine.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(bottomMarksLineHeight).toBeGreaterThan(16);
  await checkFitAndAccessibility(popup);

  // Long URL with Thai marks stays one keyboard-scrollable line with its top marks uncut.
  await form.name.fill('ปั้นฎฏ');
  await form.url.fill(`https://example.com/${'segment/'.repeat(60)}`);
  const metrics = await form.previewLine.evaluate((el) => ({
    scrolls: el.scrollWidth > el.clientWidth,
    tabIndex: el.tabIndex,
  }));
  expect(metrics).toEqual({ scrolls: true, tabIndex: 0 });
  await checkFitAndAccessibility(popup);
  await setPreviewTransparent(true);
  expect(await boxEdgeDrawnWhole(popup, form.previewLine, 'top'), 'long thai top').toBe(true);
  await setPreviewTransparent(false);
  await popup.close();
});

test('entering an invalid URL while Name is untouched empty marks URL invalid with alert border and problem text', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'a  https://a.example/\n' });
  const { popup } = await popupOnNewPage(extension, site, 'Pristine name invalid URL');
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);
  const resolvedAlert = (page: Page) =>
    page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.borderColor = 'var(--line-alert)';
      document.body.append(probe);
      const color = getComputedStyle(probe).borderColor;
      probe.remove();
      return color;
    });
  const alertColor = await resolvedAlert(popup);
  const neutralNameBorder = await form.name.evaluate((el) => getComputedStyle(el).borderColor);

  await form.url.fill('https://example.com/a b');
  await expect(form.name).toHaveAttribute('aria-invalid', 'false');
  expect(await form.name.evaluate((el) => getComputedStyle(el).borderColor)).toBe(neutralNameBorder);
  await expect(form.url).toHaveAttribute('aria-invalid', 'true');
  expect(await form.url.evaluate((el) => getComputedStyle(el).borderColor)).toBe(alertColor);
  await expect(form.problem).toHaveText('Line 2: a URL cannot contain spaces or other whitespace.');
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');
  await checkFitAndAccessibility(popup);

  // Attempting Save reveals Name's problem while keeping URL's alert border and explanation too.
  await form.url.press('Enter');
  await expect(form.name).toHaveAttribute('aria-invalid', 'true');
  await expect(form.url).toHaveAttribute('aria-invalid', 'true');
  await expect(form.problem).toHaveText('Line 2 needs a name. Line 2: a URL cannot contain spaces or other whitespace.');
  await popup.close();

  // Clearing URL while Name is untouched empty marks URL invalid and names the missing URL.
  const { popup: clearPopup } = await popupOnNewPage(extension, site, 'Pristine name cleared URL');
  await clearPopup.getByRole('button', { name: 'Name this page' }).click();
  const clearForm = nameForm(clearPopup);
  await clearForm.url.fill('');
  await expect(clearForm.name).toHaveAttribute('aria-invalid', 'false');
  await expect(clearForm.url).toHaveAttribute('aria-invalid', 'true');
  await expect(clearForm.problem).toHaveText('Line 2 needs a URL.');
  await clearPopup.close();

  // Add mapping: typing an invalid URL or clearing it while Name stays untouched empty marks URL invalid.
  const { popup: listPopup } = await popupOnNewPage(extension, site, 'Add mapping invalid URL');
  const list = await listViewInPopup(listPopup);
  await list.addMapping.click();
  const addForm = nameForm(listPopup);
  const addAlertColor = await resolvedAlert(listPopup);
  await addForm.url.fill('not-a-url');
  await expect(addForm.name).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.url).toHaveAttribute('aria-invalid', 'true');
  expect(await addForm.url.evaluate((el) => getComputedStyle(el).borderColor)).toBe(addAlertColor);
  await expect(addForm.save).toHaveAttribute('aria-disabled', 'true');
  await expect(addForm.problem).toHaveText('Line 2: a URL must start with a web address prefix such as https:');
  await addForm.url.fill('');
  await expect(addForm.name).toHaveAttribute('aria-invalid', 'false');
  await expect(addForm.url).toHaveAttribute('aria-invalid', 'true');
  await expect(addForm.problem).toHaveText('Line 2 needs a URL.');
  await checkFitAndAccessibility(listPopup);
  await listPopup.close();
});
