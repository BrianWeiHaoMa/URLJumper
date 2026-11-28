// Search match highlights and note search in the popup and address bar `uj` (G1, G2, G6, G7, G28, G32, R7, S7).
import { addressBar, checkFitAndAccessibility, expect, popupOnNewPage, selectedRow, test } from './extension.ts';

test('popup searches notes after contains and before address, shows notes only on note matches, and keeps the Name row last', async ({ extension, site }) => {
  const now = Date.now();
  const document = [
    'my pay https://a.example/ \\ hidden on name match',
    'hr https://hr.example/ \\ payroll portal',
    'ops https://ops.example/ \\ payroll backup',
    'bank https://pay.example/ \\ hidden on address match',
    'yt https://y.example/?q=%s \\ yt beta search',
  ].join('\n');
  await extension.seedStorage({
    mappings: document,
    usage: { 'ops\nhttps://ops.example/': [now - 60_000] },
    searchOrder: 'smart',
  });
  const { popup } = await popupOnNewPage(extension, site);
  const search = popup.getByRole('combobox', { name: 'Search mappings by name, note, or address' });

  // Blank box: no row shows a note.
  await expect(popup.locator('.row-note')).toHaveCount(0);

  // `pay`: contains (`my pay`), then Smart-ordered note matches (`ops`, `hr`), then address (`bank`).
  await search.fill('pay');
  const rows = popup.getByRole('option');
  await expect(rows).toHaveCount(4);
  await expect(rows.locator('.row-name')).toHaveText(['my pay', 'ops', 'hr', 'bank']);
  await expect(rows.nth(0).locator('.row-note')).toHaveCount(0);
  await expect(rows.nth(1).locator('.row-note')).toHaveText('payroll backup');
  await expect(rows.nth(2).locator('.row-note')).toHaveText('payroll portal');
  await expect(rows.nth(3).locator('.row-note')).toHaveCount(0);
  await expect(rows.nth(3).locator('.row-tag')).toHaveText('address match');

  // Match spans highlight the matched field with weight/underline and transparent fill; no extra `<mark>`.
  await expect(rows.nth(0).locator('.row-name .row-match')).toHaveText('pay');
  await expect(rows.nth(1).locator('.row-note .row-match')).toHaveText('pay');
  await expect(rows.nth(3).locator('.row-url .row-match')).toHaveText('pay');
  for (const match of [rows.nth(0).locator('.row-match'), rows.nth(1).locator('.row-match'), rows.nth(3).locator('.row-match')]) {
    const style = await match.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, weight: Number(cs.fontWeight), deco: cs.textDecorationLine };
    });
    expect(style.bg).toBe('rgba(0, 0, 0, 0)');
    expect(style.weight).toBeGreaterThanOrEqual(700);
    expect(style.deco).toContain('underline');
  }
  await checkFitAndAccessibility(popup);

  // When (a)-(d) are empty and only note matches exist, the Name row stays last and Down reaches it.
  await search.fill('payroll');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).locator('.row-name')).toHaveText('ops');
  await expect(rows.nth(1).locator('.row-name')).toHaveText('hr');
  await expect(rows.nth(2)).toHaveAccessibleName('Name "payroll" for this page');
  await popup.keyboard.press('ArrowDown');
  await popup.keyboard.press('ArrowDown');
  await expect(selectedRow(popup)).toHaveAccessibleName('Name "payroll" for this page');

  // An argument alias whose note also contains the multi-word query appears once as (c), not again in (g),
  // and highlights its matched alias token.
  await search.fill('yt beta');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('.row-name.row-match')).toHaveText('yt');
  await expect(rows.first().locator('.row-argument')).toHaveText('→ beta');
  await expect(rows.first().locator('.row-note')).toHaveCount(0);
  await checkFitAndAccessibility(popup);
});

test('a note match on a row whose name and %s hint already fill the line steals zero width from .row-name', async ({ extension, site }) => {
  await extension.seedStorage({
    mappings: 'Internal Payroll Operations Handbook https://pay.example/?q=%s \\ ledger\n',
  });
  const { popup } = await popupOnNewPage(extension, site);
  const nameEl = popup.getByRole('option').first().locator('.row-name');
  const blankWidths = await nameEl.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth }));
  expect(blankWidths.client).toBe(blankWidths.scroll);

  await popup.getByRole('combobox').fill('ledger');
  await expect(popup.getByRole('option').first().locator('.row-name')).toHaveText('Internal Payroll Operations Handbook');
  const noteWidths = await nameEl.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth }));
  expect(noteWidths.client).toBe(blankWidths.client);
  expect(noteWidths.client).toBe(noteWidths.scroll);
});

test('popup highlights Unicode case-expanding matches accurately, preserves %s tint on address-matched aliases, and truncates long notes before .row-name', async ({
  extension,
  site,
}) => {
  const longNote = `prefix ${'n'.repeat(120)} needle ${'z'.repeat(120)}`;
  const document = [
    'İSTANBUL https://tr.example/',
    'yt https://youtube.com/search?q=%s \\ video search',
    `pay https://p.example/?q=%s \\ ${longNote}`,
    `plain https://plain.example/ \\ ${longNote}`,
  ].join('\n');
  await extension.seedStorage({ mappings: document });
  const { popup } = await popupOnNewPage(extension, site);
  const search = popup.getByRole('combobox');

  // Unicode İ expansion highlights `TAN`, not shifted characters.
  await search.fill('tan');
  await expect(popup.getByRole('option').first().locator('.row-name .row-match')).toHaveText('TAN');

  // Address-matched unfilled `%s` alias keeps `<mark class="slot">%s</mark>` tinted while `.row-match` stays transparent.
  await search.fill('youtube');
  const alias = popup.getByRole('option').first();
  await expect(alias.locator('.row-url .row-match')).toHaveText('youtube');
  await expect(alias.locator('mark.slot')).toHaveText('%s');
  const slotBg = await alias.locator('mark.slot').evaluate((el) => getComputedStyle(el).backgroundColor);
  const matchBg = await alias.locator('.row-match').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(slotBg).not.toBe('rgba(0, 0, 0, 0)');
  expect(matchBg).toBe('rgba(0, 0, 0, 0)');

  // Long note truncates before `.row-name` shrinks, both alone and beside `Space + text → %s`.
  await search.fill('needle');
  const rows = popup.getByRole('option');
  await expect(rows).toHaveCount(3); // `pay`, `plain`, and Name row
  for (const i of [0, 1]) {
    const nameEl = rows.nth(i).locator('.row-name');
    const noteEl = rows.nth(i).locator('.row-note');
    expect(await nameEl.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await noteEl.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  }
  await expect(rows.nth(0).locator('.row-tag')).toHaveText('Space + text → %s');
  await checkFitAndAccessibility(popup);
});

test.describe('at 125% display scale', () => {
  test.use({ displayScale: 1.25 });

  test('long note-matched rows with %s hint and match highlights fit cleanly at 125% scale', async ({ extension, site }) => {
    const longNote = `notes ${'w'.repeat(180)} target`;
    await extension.seedStorage({
      mappings: `search https://s.example/?q=%s \\ ${longNote}\ndocs https://d.example/ \\ ${longNote}\n`,
    });
    const { popup } = await popupOnNewPage(extension, site);
    await popup.getByRole('combobox').fill('target');
    await expect(popup.getByRole('option')).toHaveCount(3);
    await expect(popup.getByRole('option').first().locator('.row-tag')).toHaveText('Space + text → %s');
    await checkFitAndAccessibility(popup);
  });
});

test('address bar `uj` emits valid XML <match> and <dim> cues, keeps notes out of stored omnibox rows, and opens note-matched suggestions', async ({
  extension,
  site,
}) => {
  const firstUrl = site.pageUrl('Payroll Primary');
  const secondUrl = site.pageUrl('Payroll Secondary');
  const lines = [
    `pay1 ${firstUrl} \\ payroll <alpha> & ops`,
    `pay2 ${secondUrl} \\ payroll backup`,
    'yt%s https://y.example/?q=%s \\ unused note',
    'dev https://dev.example/payroll',
  ];
  await extension.seedStorage({ mappings: lines.join('\n') });
  const bar = addressBar(extension.worker, await extension.openRequestPage());

  const shown = await bar.type('payroll');
  expect(shown.defaultDescription).toContain('<dim>· <match>payroll</match> &lt;alpha&gt; &amp; ops</dim>');
  expect(shown.suggestions[0]!.description).toContain('<dim>· <match>payroll</match> backup</dim>');
  expect(shown.suggestions[1]!.description).toContain('<match>payroll</match>');
  expect(shown.suggestions[1]!.description).toContain('<dim>· address match</dim>');

  // Every emitted description passes Chrome's real `setDefaultSuggestion` XML parser (S7).
  for (const desc of [shown.defaultDescription!, ...shown.suggestions.map((s) => s.description)]) {
    await extension.worker.evaluate((d) => chrome.omnibox.setDefaultSuggestion({ description: d }), desc);
  }

  // Default `%s` shielding stays intact even when `<match>` ends at `%`.
  const pct = await bar.type('yt%');
  expect(pct.defaultDescription).toContain('<match>yt%\u2060</match>s');
  expect(pct.defaultDescription).toContain('Space + text → %\u2060s');
  await extension.worker.evaluate((d) => chrome.omnibox.setDefaultSuggestion({ description: d }), pct.defaultDescription!);

  // `chrome.storage.local.omnibox` stores 4-tuple rows with no `note` field.
  await bar.type('payroll');
  const stored = (await extension.readStorage()).omnibox as { rows: unknown[][] };
  expect(stored.rows.every((row) => row.length === 4)).toBe(true);

  // Enter dispatches to a note-matched secondary suggestion and to a note-matched default suggestion.
  await bar.enter('pay2', 'newForegroundTab');
  await expect.poll(() => extension.tabUrls()).toContain(secondUrl);

  await bar.type('payroll');
  await bar.enter('payroll', 'newForegroundTab');
  await expect.poll(() => extension.tabUrls()).toContain(firstUrl);
});
