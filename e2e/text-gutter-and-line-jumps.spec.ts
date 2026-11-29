// Scroll-synced Text view line-number gutter and draft-aware line-jump handoffs
// (G7, G16, G17, G19, G31, G32, L2, S14; Composition, "Settings views").
import type { Locator, Page } from '@playwright/test';
import type { Draft } from '../src/draft.ts';
import {
  caret,
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  closingPopup,
  draftLanded,
  editSelectedRow,
  expect,
  holdPageReads,
  listView,
  popupOnNewPage,
  test,
  textAreaEdgeDrawnWhole,
  textView,
  textViewInPopup,
  textViewOnOptionsPage,
  typeAtEnd,
} from './extension.ts';

function numberedDoc(count: number, extraLastLine = ''): string {
  const lines = Array.from({ length: count }, (_, i) => `m${i + 1}  https://m${i + 1}.example/`);
  if (extraLastLine !== '') lines[count - 1] = extraLastLine;
  return lines.join('\n') + '\n';
}

function foreignDraft(text: string, base: string, number = 1): Draft {
  return { text, base, time: 1_700_000_000_000, view: 'foreign-view', number };
}

async function gutterGeometry(page: Page) {
  return page.evaluate(() => {
    const gutter = document.querySelector<HTMLTextAreaElement>('.text-view-gutter')!;
    const area = document.querySelector<HTMLTextAreaElement>('.text-view-area')!;
    const gBox = gutter.getBoundingClientRect();
    const aBox = area.getBoundingClientRect();
    const gStyle = getComputedStyle(gutter);
    const aStyle = getComputedStyle(area);
    return {
      ariaHidden: gutter.getAttribute('aria-hidden'),
      disabled: gutter.disabled,
      tabIndex: gutter.tabIndex,
      topDiff: Math.abs(gBox.top - aBox.top),
      heightDiff: Math.abs(gBox.height - aBox.height),
      scrollTopDiff: Math.abs(gutter.scrollTop - area.scrollTop),
      gutterScrollTop: gutter.scrollTop,
      areaScrollTop: area.scrollTop,
      gutterOffsetHeight: gutter.offsetHeight,
      areaOffsetHeight: area.offsetHeight,
      gutterScrollWidth: gutter.scrollWidth,
      gutterClientWidth: gutter.clientWidth,
      paddingTopMatch: gStyle.paddingTop === aStyle.paddingTop,
      lineHeightMatch: gStyle.lineHeight === aStyle.lineHeight,
      fontSizeMatch: gStyle.fontSize === aStyle.fontSize,
      fontFamilyMatch: gStyle.fontFamily === aStyle.fontFamily,
      gutterValue: gutter.value,
    };
  });
}

async function selectedText(area: Locator): Promise<string> {
  return area.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
}

test('line-number gutter aligns with textarea across 1,000+ line scrolling, horizontal scrollbar, typing, and options vertical resize while staying hidden from AT and Tab', async ({ extension }) => {
  // Include one very wide line so the unwrapped textarea also renders a horizontal scrollbar.
  const wideLine = `wide  https://wide.example/${'segment/'.repeat(40)}`;
  const stored = numberedDoc(1200, wideLine);
  await extension.seedStorage({ mappings: stored });
  const view = await textViewOnOptionsPage(extension);

  // Initial alignment, AT/Tab exclusion, and 4-digit width without horizontal clipping.
  const initial = await gutterGeometry(view.page);
  expect(initial.ariaHidden).toBe('true');
  expect(initial.disabled).toBe(true);
  expect(initial.tabIndex).toBe(-1);
  expect(initial.topDiff).toBeLessThanOrEqual(0.5);
  expect(initial.heightDiff).toBeLessThanOrEqual(0.5);
  expect(initial.scrollTopDiff).toBe(0);
  expect(initial.gutterScrollWidth).toBeLessThanOrEqual(initial.gutterClientWidth);
  expect(initial.paddingTopMatch).toBe(true);
  expect(initial.lineHeightMatch).toBe(true);
  expect(initial.fontSizeMatch).toBe(true);
  expect(initial.fontFamilyMatch).toBe(true);
  expect(initial.gutterValue.split('\n')).toHaveLength(1201);

  // Scroll past line 1,050 and to the very bottom (with horizontal scrollbar active).
  await view.area.evaluate((area: HTMLTextAreaElement) => {
    area.scrollTop = 1050 * 16;
  });
  await expect.poll(async () => (await gutterGeometry(view.page)).scrollTopDiff).toBeLessThanOrEqual(1);
  expect((await gutterGeometry(view.page)).gutterScrollTop).toBeGreaterThan(15_000);

  await view.area.evaluate((area: HTMLTextAreaElement) => {
    area.scrollTop = area.scrollHeight;
  });
  await expect.poll(async () => (await gutterGeometry(view.page)).scrollTopDiff).toBeLessThanOrEqual(1);

  // Typing a new line increments the gutter line count.
  await typeAtEnd(view, 'added  https://added.example/\n');
  await expect.poll(async () => (await gutterGeometry(view.page)).gutterValue.split('\n').length).toBe(1202);

  // Vertical resize on options.html keeps gutter height and scroll offset synced.
  await view.area.evaluate((area: HTMLTextAreaElement) => {
    area.style.height = '620px';
  });
  await expect.poll(async () => (await gutterGeometry(view.page)).gutterOffsetHeight).toBe(620);
  const resized = await gutterGeometry(view.page);
  expect(resized.heightDiff).toBeLessThanOrEqual(0.5);
  expect(resized.scrollTopDiff).toBeLessThanOrEqual(1);

  await checkAccessibilityInBothSchemes(view.page);
});

test('clean lone-CR continuation rows stay blank in the gutter to match stored line numbers, and renumber once edited (S14)', async ({ extension }) => {
  const loneCrDoc = 'mail  https://mail.example/ \\ note\rcontinued\ncal  https://cal.example/\ndocs  https://docs.example/\n';
  await extension.seedStorage({ mappings: loneCrDoc });
  const view = await textViewOnOptionsPage(extension);

  expect((await gutterGeometry(view.page)).gutterValue).toBe('1\n \n2\n3\n4');

  // Once edited, the textarea value is LF-normalized and every visual line gets its own number.
  await typeAtEnd(view, 'extra  https://extra.example/');
  await expect.poll(async () => (await gutterGeometry(view.page)).gutterValue).toBe('1\n2\n3\n4\n5');
  await view.discardChanges.click();
  await expect(view.dirtyLabel).toHaveCount(0);
  await view.page.close();

  // Pressing Save on an unedited lone-CR document with errors switches the gutter to match textarea error line numbers.
  const loneCrInvalid = 'mail  https://mail.example/ \\ note\rcontinued\ncal  https://cal.example/\nbroken';
  await extension.seedStorage({ mappings: loneCrInvalid });
  const invalidView = await textViewOnOptionsPage(extension);
  expect((await gutterGeometry(invalidView.page)).gutterValue).toBe('1\n \n2\n3');
  await invalidView.save.click();
  await expect(invalidView.errors).toHaveCount(2);
  await expect.poll(async () => (await gutterGeometry(invalidView.page)).gutterValue).toBe('1\n2\n3\n4');
});

for (const scale of [1, 1.25] as const) {
  test.describe(`popup gutter at display scale ${scale}`, () => {
    if (scale !== 1) test.use({ displayScale: scale });

    test('aligns with the textarea, passes fit and accessibility, and keeps stacked marks whole at top and bottom (G7)', async ({ extension, site }) => {
      const tall = `a${'\u0301'.repeat(2)}${'\u0323'.repeat(2)}`;
      const lines = [
        `${tall}  https://top.example/`,
        ...Array.from({ length: 18 }, (_, i) => `m${i + 2}  https://m${i + 2}.example/`),
        `${tall}z  https://bottom.example/`,
      ];
      await extension.seedStorage({ mappings: lines.join('\n') });
      const { popup } = await popupOnNewPage(extension, site);
      const view = await textViewInPopup(popup);

      const geom = await gutterGeometry(popup);
      expect(geom.topDiff).toBeLessThanOrEqual(0.5);
      expect(geom.heightDiff).toBeLessThanOrEqual(0.5);
      expect(geom.scrollTopDiff).toBe(0);
      expect(geom.gutterValue.split('\n')).toHaveLength(20);

      await checkFitAndAccessibility(popup);
      expect(await textAreaEdgeDrawnWhole(popup, view.area, 'top')).toBe(true);
      expect(await textAreaEdgeDrawnWhole(popup, view.area, 'bottom')).toBe(true);
    });
  });
}

test('DraftOffer scrolls the target line into view while keeping focus on Resume, and dismissal or withdrawal with focus elsewhere selects the target without stealing focus', async ({ extension }) => {
  const stored = numberedDoc(60);
  const prepended = 'p1  https://p1.example/\np2  https://p2.example/\np3  https://p3.example/\np4  https://p4.example/\n';
  const draft = foreignDraft(`${prepended}${stored}`, stored);
  await extension.seedStorage({ mappings: stored, draft });

  // 1. Arrival on line 45 scrolls line 45 into view while Resume holds focus.
  const view = await textViewOnOptionsPage(extension, '#view=text&line=45', 'offering');
  await expect(view.resume).toBeFocused();
  const duringOffer = await gutterGeometry(view.page);
  expect(duringOffer.areaScrollTop).toBeGreaterThan(200);
  expect(duringOffer.scrollTopDiff).toBeLessThanOrEqual(1);
  // Line 45 is visible inside the read-only textarea viewport.
  const line45InView = await view.area.evaluate((area: HTMLTextAreaElement) => {
    const style = getComputedStyle(area);
    const lh = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + 44 * lh - area.scrollTop;
    return top >= 0 && top + lh <= area.clientHeight;
  });
  expect(line45InView).toBe(true);

  // Move focus outside DraftOffer to Import…, then externally withdraw the offer by saving the draft.
  const importButton = view.page.getByRole('button', { name: 'Import…' });
  await importButton.focus();
  await expect(importButton).toBeFocused();
  expect(await extension.sendRequest({ kind: 'replace', text: draft.text, base: stored })).toMatchObject({ kind: 'applied' });
  await expect(view.keptOffer).toHaveCount(0);
  await expect(view.area).toBeEditable();
  // Focus stays on Import…, while line 45's text (now line 49 after 4 prepended lines) is selected in view.
  await expect(importButton).toBeFocused();
  await expect.poll(() => caret(view.area)).toEqual({ focused: false, line: 49, wholeLine: true, inView: true });
  expect(await selectedText(view.area)).toBe('m45  https://m45.example/');
  await view.page.close();

  // 2. Answering Resume from inside DraftOffer focuses the textarea on the shifted target line 49.
  await extension.seedStorage({ mappings: stored, draft });
  const resumed = await textViewOnOptionsPage(extension, '#view=text&line=45', 'offering');
  await expect(resumed.resume).toBeFocused();
  await resumed.resume.click();
  await expect(resumed.keptOffer).toHaveCount(0);
  await expect.poll(() => caret(resumed.area)).toEqual({ focused: true, line: 49, wholeLine: true, inView: true });
  expect(await selectedText(resumed.area)).toBe('m45  https://m45.example/');
  await checkAccessibilityInBothSchemes(resumed.page);
});

test('Fix line N in text locates the shifted unreadable line across a concurrent prepend and across a resumed modified draft, keeping the hash numeric-only', async ({ extension }) => {
  const baseDoc = [
    '\\ Top',
    'm1  https://m1.example/',
    '\\ Rest',
    'broken-entry-without-url',
    'm5  https://m5.example/',
    '',
  ].join('\n');
  const prepended = 'new1  https://n1.example/\nnew2  https://n2.example/\nnew3  https://n3.example/\n';

  // 1. Concurrent single-line inserts into the top section while ListView still renders its snapshot of line 4.
  await extension.seedStorage({ mappings: baseDoc });
  const page = await extension.context.newPage();
  await page.goto(extension.url('options.html#view=list'));
  await expect(listView(page).rows).toHaveCount(3);
  const held = await holdPageReads(page);
  const topHeading = { texts: ['\\ Top'], before: 0 };
  expect(await extension.sendRequest({ kind: 'insert', name: 'new1', url: 'https://n1.example/', note: '', heading: topHeading })).toMatchObject({ kind: 'applied' });
  expect(await extension.sendRequest({ kind: 'insert', name: 'new2', url: 'https://n2.example/', note: '', heading: topHeading })).toMatchObject({ kind: 'applied' });
  await expect.poll(held.held).toBeGreaterThanOrEqual(1);
  // Click Fix line 4 in text while ListView still displays line 4, then release reads.
  await page.getByRole('button', { name: 'Fix line 4 in text' }).click();
  while ((await held.held()) > 0) await held.release();
  await expect(page).toHaveURL(extension.url('options.html#view=text&line=4'));
  const view = textView(page);
  await expect(view.area).toBeEditable();
  await expect.poll(() => caret(view.area)).toMatchObject({ focused: true, line: 6, wholeLine: true });
  expect(await selectedText(view.area)).toBe('broken-entry-without-url');
  await page.close();

  // 2. Fix line 4 in text into an offered modified draft with 3 lines prepended.
  const draft = foreignDraft(`${prepended}${baseDoc}`, baseDoc);
  await extension.seedStorage({ mappings: baseDoc, draft });
  const page2 = await extension.context.newPage();
  await page2.goto(extension.url('options.html#view=list'));
  await page2.getByRole('button', { name: 'Fix line 4 in text' }).click();
  await expect(page2).toHaveURL(extension.url('options.html#view=text&line=4'));
  const view2 = textView(page2);
  await expect(view2.keptOffer).toBeVisible();
  await view2.resume.click();
  await expect.poll(() => caret(view2.area)).toMatchObject({ focused: true, line: 7, wholeLine: true });
  expect(await selectedText(view2.area)).toBe('broken-entry-without-url');
  expect(page2.url()).toBe(extension.url('options.html#view=text&line=4'));
});

test('Open in text into offered and auto-resumed modified drafts locates shifted, nearest-repeated, and edited-fallback targets', async ({ extension, site }) => {
  const stored = numberedDoc(15);

  // 1. Repeated text in draft: m10 appears at line 2 and shifted line 12 (nearest to stored line 10 -> line 12).
  const repeatedDraft = foreignDraft(
    `top  https://top.example/\nm10  https://m10.example/\n${stored}`,
    stored,
  );
  await extension.seedStorage({ mappings: stored, draft: repeatedDraft });
  const options = await extension.context.newPage();
  await options.goto(extension.url('options.html#view=preferences'));
  const { popup: p1 } = await popupOnNewPage(extension, site, 'Repeated draft page');
  await p1.keyboard.type('m10');
  const ed1 = await editSelectedRow(p1);
  await closingPopup(p1, () => ed1.openInText.click());
  await expect(options).toHaveURL(extension.url('options.html#view=text&line=10'));
  const optView = textView(options);
  await expect(optView.keptOffer).toBeVisible();
  await optView.resume.click();
  await expect.poll(() => caret(optView.area)).toMatchObject({ focused: true, line: 12, wholeLine: true });
  expect(await selectedText(optView.area)).toBe('m10  https://m10.example/');

  // 2. Auto-resumed same-session modified draft: prepend 3 lines in options Text view, switch to Preferences,
  //    then Open in text for m5 -> auto-resumes and lands on shifted line 8 (not 5).
  await optView.discardChanges.click();
  await expect(optView.area).toHaveValue(stored);
  const autoPrepended = `a1  https://a1.example/\na2  https://a2.example/\na3  https://a3.example/\n${stored}`;
  await optView.area.fill(autoPrepended);
  await draftLanded(extension, autoPrepended);
  await options.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'Preferences', exact: true }).click();
  await expect(options.getByRole('listbox', { name: 'Search order' })).toBeVisible();

  const { popup: p2 } = await popupOnNewPage(extension, site, 'Auto-resumed page');
  await p2.keyboard.type('m5');
  const ed2 = await editSelectedRow(p2);
  await closingPopup(p2, () => ed2.openInText.click());
  await expect(options).toHaveURL(extension.url('options.html#view=text&line=5'));
  await expect(optView.keptOffer).toHaveCount(0);
  await expect(optView.dirtyLabel).toHaveText('Unsaved draft restored');
  await expect.poll(() => caret(optView.area)).toMatchObject({ focused: true, line: 8, wholeLine: true });
  expect(await selectedText(optView.area)).toBe('m5  https://m5.example/');

  // 3. Edited target fallback: replace m5's text in the draft, switch to Preferences, then Open in text for m5 -> falls back to line 5.
  const editedDraft = autoPrepended.replace('m5  https://m5.example/', 'm5-renamed  https://m5.example/');
  await optView.area.fill(editedDraft);
  await draftLanded(extension, editedDraft);
  await options.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'Preferences', exact: true }).click();
  const { popup: p3 } = await popupOnNewPage(extension, site, 'Fallback page');
  await p3.keyboard.type('m5');
  const ed3 = await editSelectedRow(p3);
  await closingPopup(p3, () => ed3.openInText.click());
  await expect(options).toHaveURL(extension.url('options.html#view=text&line=5'));
  await expect.poll(() => caret(optView.area)).toMatchObject({ focused: true, line: 5, wholeLine: true });
});

test('dirty Open in tab transfer lands on the exact draft coordinate instead of re-resolving against stored text', async ({ extension, site }) => {
  const stored = ['a  https://a.example/', 'b  https://b.example/', 'c  https://c.example/', ''].join('\n');
  await extension.seedStorage({ mappings: stored });
  const { popup } = await popupOnNewPage(extension, site, 'Dirty transfer page');
  const view = await textViewInPopup(popup);

  // Prepend 3 new lines so stored line 2 ('b') moves to draft line 5, and put caret on draft line 2 ('n2').
  const dirtyText = `n1  https://n1.example/\nn2  https://n2.example/\nn3  https://n3.example/\n${stored}`;
  await view.area.fill(dirtyText);
  await view.area.evaluate((area: HTMLTextAreaElement) => {
    const pos = area.value.indexOf('n2');
    area.focus();
    area.setSelectionRange(pos, pos);
  });

  const opened = extension.context.waitForEvent('page', { predicate: (p) => p.url().startsWith(extension.url('options.html')) });
  await closingPopup(popup, () => popup.getByRole('button', { name: 'Open in tab' }).click());
  const options = await opened;
  await expect(options).toHaveURL(extension.url('options.html#view=text&line=2'));
  const optView = textView(options);
  await expect(optView.area).toBeEditable();
  await expect(optView.keptOffer).toHaveCount(0);
  await expect(optView.dirtyLabel).toHaveText('Unsaved draft restored');
  // Must stay on draft line 2 ('n2'), NOT jump to line 5 ('b').
  await expect.poll(() => caret(optView.area)).toMatchObject({ focused: true, line: 2, wholeLine: true });
  expect(await selectedText(optView.area)).toBe('n2  https://n2.example/');
});

test('clicking the line-number gutter leaves focus, selection, and caret unchanged in both popup and options tab', async ({ extension, site }) => {
  const stored = ['mail  https://mail.example/', 'cal  https://cal.example/', 'docs  https://docs.example/', ''].join('\n');
  await extension.seedStorage({ mappings: stored });

  const assertGutterUnselectable = async (page: Page, area: Locator, save: Locator) => {
    const gutter = page.locator('.text-view-gutter');
    const box = await gutter.boundingBox();
    expect(box).not.toBeNull();
    const clickX = box!.x + box!.width / 2;
    const clickY = box!.y + 24;

    const styles = await page.evaluate(() => {
      const g = document.querySelector<HTMLTextAreaElement>('.text-view-gutter')!;
      const a = document.querySelector<HTMLTextAreaElement>('.text-view-area')!;
      const ed = document.querySelector<HTMLDivElement>('.text-view-editor')!;
      return {
        gutterUserSelect: getComputedStyle(g).userSelect,
        gutterCaretColor: getComputedStyle(g).caretColor,
        editorUserSelect: getComputedStyle(ed).userSelect,
        editorCursor: getComputedStyle(ed).cursor,
        areaUserSelect: getComputedStyle(a).userSelect,
      };
    });
    expect(styles).toEqual({
      gutterUserSelect: 'none',
      gutterCaretColor: 'rgba(0, 0, 0, 0)',
      editorUserSelect: 'none',
      editorCursor: 'default',
      areaUserSelect: 'text',
    });

    // Click and double-click the gutter while the textarea holds a caret: focus and textarea selection stay intact.
    await area.click();
    await area.evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(2, 4);
    });
    await page.mouse.click(clickX, clickY);
    await page.mouse.dblclick(clickX, clickY);
    const afterFromArea = await page.evaluate(() => {
      const a = document.querySelector<HTMLTextAreaElement>('.text-view-area')!;
      return {
        activeClass: document.activeElement?.className ?? '',
        selectionStart: a.selectionStart,
        selectionEnd: a.selectionEnd,
      };
    });
    expect(afterFromArea).toEqual({
      activeClass: 'text-view-area',
      selectionStart: 2,
      selectionEnd: 4,
    });

    // Click and double-click the gutter while Save is focused: focus stays on Save and no DOM selection/caret lands on the editor or gutter.
    await save.focus();
    await page.evaluate(() => {
      window.getSelection()?.removeAllRanges();
    });
    await page.mouse.click(clickX, clickY);
    await page.mouse.dblclick(clickX, clickY);
    const afterFromSave = await page.evaluate(
      () =>
        new Promise<{ activeTag: string; activeClass: string; selType: string; selText: string }>((resolve) => {
          requestAnimationFrame(() => {
            const sel = window.getSelection();
            resolve({
              activeTag: document.activeElement?.tagName ?? '',
              activeClass: document.activeElement?.className ?? '',
              selType: sel?.type ?? 'None',
              selText: sel?.toString() ?? '',
            });
          });
        }),
    );
    expect(afterFromSave.activeTag).toBe('BUTTON');
    expect(afterFromSave.activeClass).toContain('settings-button-primary');
    expect(afterFromSave.selType).toBe('None');
    expect(afterFromSave.selText).toBe('');

    // Clicking and selecting inside the actual textarea still works normally.
    await area.click();
    await expect(area).toBeFocused();
    await area.evaluate((el: HTMLTextAreaElement) => {
      el.setSelectionRange(0, 4);
    });
    expect(await selectedText(area)).toBe('mail');
  };

  const { popup } = await popupOnNewPage(extension, site, 'Gutter click popup');
  const popView = await textViewInPopup(popup);
  await assertGutterUnselectable(popup, popView.area, popView.save);

  const optView = await textViewOnOptionsPage(extension);
  await assertGutterUnselectable(optView.page, optView.area, optView.save);
});
