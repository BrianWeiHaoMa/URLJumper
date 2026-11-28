import { checkFitAndAccessibility, exampleFromSpecification, expect, popupOnNewPage, test, textViewIn } from './extension.ts';

const EXAMPLE_KEYS = [
  'mail\nhttps://mail.google.com/',
  'cal\nhttps://calendar.google.com/',
  'news\nhttps://news.ycombinator.com/',
  'g\nhttps://www.google.com/search?q=%s',
  'yt\nhttps://www.youtube.com/results?search_query=%s',
  'wiki\nhttps://en.wikipedia.org/w/index.php?search=%s',
  'team calendar\nhttps://calendar.google.com/calendar/u/0/r/week',
];

test("load example stores F11's text into an absent document, each example mapping created with one use at one time", async ({ extension }) => {
  const example = exampleFromSpecification();
  await extension.seedStorage({ usage: { 'old\nhttps://o.example/': [1_700_000_000_000] } });
  const changes = await extension.watchStorage();

  const before = Date.now();
  expect(await extension.sendRequest({ kind: 'load-example' })).toEqual({ kind: 'applied', text: example, first: 1, last: 12, former: '' });
  const after = Date.now();
  const { mappings, usage } = await extension.readStorage();
  expect(mappings).toBe(example);
  const times = usage as Record<string, number[]>;
  expect(Object.keys(times).sort()).toEqual([...EXAMPLE_KEYS].sort());
  const [time] = times[EXAMPLE_KEYS[0]!]!;
  expect(time).toBeGreaterThanOrEqual(before);
  expect(time).toBeLessThanOrEqual(after);
  for (const key of EXAMPLE_KEYS) expect(times[key]).toEqual([time]);
  await expect.poll(async () => (await changes()).map((change) => Object.keys(change).sort())).toEqual([['mappings', 'usage']]);
});

test('load example replaces a document of whitespace alone and reports the verbatim former string', async ({ extension }) => {
  await extension.seedStorage({ mappings: ' \n\t\n' });
  expect(await extension.sendRequest({ kind: 'load-example' })).toMatchObject({ kind: 'applied', first: 1, last: 12, former: ' \n\t\n' });
  expect((await extension.readStorage()).mappings).toBe(exampleFromSpecification());
});

test('load example is refused, writing nothing, once the document holds anything but whitespace', async ({ extension }) => {
  for (const mappings of ['\\ notes\n', 'mine  https://m.example/\n']) {
    await extension.seedStorage({ mappings, usage: { 'mine\nhttps://m.example/': [1_700_000_000_000] } });
    const before = await extension.readStorage();
    const changes = await extension.watchStorage();

    expect(await extension.sendRequest({ kind: 'load-example' })).toEqual({ kind: 'not-empty' });
    expect(await extension.readStorage()).toEqual(before);
    // Events arrive in order: had the refusal written, its change would come before this insert's.
    expect(await extension.sendRequest({ kind: 'insert', name: 'fence', url: 'https://f.example/', note: '', heading: null })).toMatchObject({ kind: 'applied' });
    await expect.poll(async () => (await changes()).length).toBe(1);
  }
});

test('popup Load example mappings confirms with docked Undo that atomically restores empty or whitespace document and clears usage', async ({ extension, site }) => {
  for (const [label, initial, expectedRestored] of [
    ['absent', {}, ''],
    ['whitespace', { mappings: '  \n\t\n' }, '  \n\t\n'],
  ] as const) {
    await extension.seedStorage(initial);
    const { popup } = await popupOnNewPage(extension, site, `Example undo ${label}`);
    await popup.getByRole('button', { name: 'Load example mappings' }).click();

    await expect(popup.locator('[role=option] .row-name')).toHaveText(['mail', 'cal', 'news', 'g', 'yt', 'wiki', 'team calendar']);
    await expect(popup.getByRole('status')).toHaveText('Loaded 7 example mappings');
    const undo = popup.locator('.confirmation').getByRole('button', { name: 'Undo loading example mappings' });
    await expect(undo).toBeVisible();
    await undo.focus();
    await expect(popup.locator('footer')).toHaveText('Enter undoes loading example mappings');
    await checkFitAndAccessibility(popup);

    const changes = await extension.watchStorage();
    await undo.click();
    await expect(popup.getByRole('heading', { name: 'No mappings yet' })).toBeVisible();
    await expect(popup.getByRole('status')).toHaveText('Removed example mappings');
    await expect(popup.locator('.confirmation button')).toHaveCount(0);
    await expect(popup.getByRole('button', { name: 'Name this page' })).toBeFocused();
    const after = await extension.readStorage();
    expect(after.mappings).toBe(expectedRestored);
    expect(after.usage).toEqual({});
    await expect.poll(async () => (await changes()).map((change) => Object.keys(change).sort())).toEqual([['mappings', 'usage']]);
    await popup.close();
  }
});

test('example-load Undo refuses without writing after a live OptionsPage edit, and worker rejects non-whitespace former', async ({ extension, site }) => {
  await extension.seedStorage({});
  // Open OptionsPage before the popup so it never steals focus from the popup.
  const { page: options, view } = await textViewIn('options page', extension, site, {});
  const { popup } = await popupOnNewPage(extension, site, 'Live edit handoff');

  await popup.getByRole('button', { name: 'Load example mappings' }).click();
  await expect(popup.getByRole('status')).toHaveText('Loaded 7 example mappings');

  // Edit and save the document live in OptionsPage before the popup attempts Undo.
  const edited = `${exampleFromSpecification()}live                 https://live.example/\n`;
  await view.area.fill(edited);
  await view.save.click();
  await expect(view.status).toContainText('Saved');
  expect((await extension.readStorage()).mappings).toBe(edited);

  // Clicking Undo in the popup must refuse without overwriting the OptionsPage edit.
  const changes = await extension.watchStorage();
  await popup.locator('.confirmation').getByRole('button', { name: 'Undo loading example mappings' }).click();
  await expect(popup.getByRole('status')).toHaveText('Not undone: the document was changed since. Nothing was stored.');
  await expect(popup.locator('.confirmation button')).toHaveCount(0);
  expect((await extension.readStorage()).mappings).toBe(edited);
  expect(await changes()).toEqual([]);

  // Worker seam rejects a non-whitespace former string without replying or touching storage.
  const rejected = await extension.sendRequest({ kind: 'undo', act: 'unload-example', former: 'bad  https://bad.example/' } as never);
  expect(rejected).toBeUndefined();
  expect((await extension.readStorage()).mappings).toBe(edited);
  await options.close();
});
