// Plain-language messages, error provenance, non-blocking javascript:/blob: warnings, first-run Cancel/Back
// footers, and guided Search empty states for comment-only and unreadable-only documents (E7, G4, G6, G7, G8,
// G21, G25, G27, G30, G32, L2).
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  expect,
  nameForm,
  popupOnNewPage,
  restartWorker,
  test,
  watchRequests,
} from './extension.ts';

const footer = (popup: import('@playwright/test').Page) => popup.locator('footer');

test('NameForm warns without blocking Save on javascript: and blob: URLs, suggests %5C on backslashes, and translates javascript: jump refusals into plain English', async ({
  extension,
  site,
}) => {
  await extension.seedStorage({ mappings: 'home  https://home.example/\n' });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);

  // Backslash refusal suggests %5C; missing prefix uses plain words.
  await form.name.fill('jslink');
  await form.url.fill('https://example.com/?q=a\\b');
  await expect(form.problem).toHaveText('Line 2: a URL cannot contain a backslash (\\), which starts a comment. Use %5C instead.');
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');

  await form.url.fill('example.com');
  await expect(form.problem).toHaveText('Line 2: a URL must start with a web address prefix such as https:');
  await expect(form.save).toHaveAttribute('aria-disabled', 'true');

  // javascript: URL warns non-blockingly, keeps Save enabled, passes fit & a11y, and saves cleanly.
  await form.url.fill('javascript:void(0)');
  await expect(form.problem).toHaveText('');
  const warning = popup.locator('.form-warning');
  await expect(warning).toHaveText('Chrome does not allow extensions to open javascript: links. You can still save it.');
  await expect(form.save).toHaveAttribute('aria-disabled', 'false');
  await checkFitAndAccessibility(popup);
  await form.save.click();
  await expect(popup.getByRole('combobox')).toBeVisible();

  // blob: URL warns non-blockingly, keeps Save enabled, passes fit & a11y, and saves cleanly.
  await popup.getByRole('button', { name: 'Name this page' }).click();
  await form.name.fill('bloblink');
  await form.url.fill('blob:https://example.com/1234-5678');
  await expect(form.problem).toHaveText('');
  await expect(warning).toHaveText('blob: links stop working once their tab closes. You can still save it.');
  await expect(form.save).toHaveAttribute('aria-disabled', 'false');
  await checkFitAndAccessibility(popup);
  await form.save.click();
  await expect(popup.getByRole('combobox')).toBeVisible();

  // Jumping to the saved javascript: mapping translates Chrome's developer message into plain English naming the mapping.
  await popup.keyboard.type('jslink');
  await popup.keyboard.press('Enter');
  const alert = popup.getByRole('alert');
  await expect(alert).toHaveText('Could not open "jslink": Chrome does not allow extensions to open javascript: links.');
  await expect(alert).not.toContainText('Chrome said:');
  await expect(alert).not.toContainText('executeScript');
  await checkFitAndAccessibility(popup);
});

test('a refused jump still names the failed mapping after typing a new query, overlong URLs omit "Chrome said:", and a lost worker reply never claims "Not opened"', async ({
  extension,
  site,
}) => {
  await extension.seedStorage({
    mappings: `crash  chrome://crash/\nmail   ${site.pageUrl('Mail')}\n`,
  });

  // Overlong URL refusal carries by: 'urljumper' so surfaces omit "Chrome said:".
  const overlong = await extension.sendRequest({
    kind: 'jump',
    name: 'huge',
    url: 'https://example.com/%s',
    argument: 'a'.repeat(2_097_200),
    mode: 'new-tab',
    active: true,
  });
  expect(overlong).toEqual({ kind: 'failed', message: 'This address is longer than Chrome opens.', by: 'urljumper' });

  // Open the helper tab before the popup (opening a tab later closes the popup).
  const other = await extension.openRequestPage();
  const wake = () => other.send({ kind: 'load-example' });

  // Delay tabs.create so the user can type a new query before the refusal returns.
  await extension.worker.evaluate(() => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    (chrome.tabs as unknown as { create: unknown }).create = async (props: chrome.tabs.CreateProperties) => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return create(props);
    };
  });

  const { popup } = await popupOnNewPage(extension, site);
  await popup.keyboard.type('crash');
  await popup.keyboard.press('Enter');
  // User immediately replaces the search box with a different query while jump is pending.
  await popup.getByRole('combobox').fill('mail');
  const alert = popup.getByRole('alert');
  await expect(alert).toContainText('Could not open "crash". Chrome said:');
  await expect(alert).not.toContainText('"mail"');
  await checkFitAndAccessibility(popup);

  // Stopping the worker during a background jump that already opened a tab yields a noReply alert without "Chrome said:" or "Not opened".
  await extension.worker.evaluate(() => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    (chrome.tabs as unknown as { create: unknown }).create = async (props: chrome.tabs.CreateProperties) => {
      const tab = await create(props);
      // Stall after the tab has opened so stopping the worker drops only the reply channel.
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      return tab;
    };
  });
  const jumps = await watchRequests(extension.worker, 'jump');
  const tabsBefore = (await extension.tabUrls()).length;
  await popup.getByRole('combobox').fill('mail');
  await popup.keyboard.press('Control+Enter');
  await expect.poll(jumps).toHaveLength(1);
  await expect.poll(async () => (await extension.tabUrls()).length).toBeGreaterThan(tabsBefore);
  await restartWorker(extension.context, extension.worker, wake);

  await expect(alert).toHaveText('URLJumper did not get a reply after trying to open "mail".');
  await expect(alert).not.toContainText('Chrome said:');
  await expect(alert).not.toContainText('Not opened');
  await expect(alert).not.toContainText('asynchronous response');
  await checkFitAndAccessibility(popup);
});

test('first-run PopupNameForm Cancel and Back footers reflect getting started, and Preferences describes Smart order frequency and recency', async ({
  extension,
  site,
}) => {
  await extension.seedStorage({ mappings: '' });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.getByRole('button', { name: 'Name this page' }).click();
  const form = nameForm(popup);

  await form.cancel.focus();
  await expect(footer(popup)).toHaveText('Enter returns to getting started');
  await popup.getByRole('button', { name: 'Back' }).focus();
  await expect(footer(popup)).toHaveText('Enter returns to getting started');
  await form.cancel.click();
  await expect(popup.getByRole('heading', { name: 'No mappings yet' })).toBeVisible();
  await checkFitAndAccessibility(popup);

  // Non-empty document keeps "Enter returns to search".
  await extension.seedStorage({ mappings: 'a  https://a.example/\n' });
  await popup.getByRole('button', { name: 'Name this page' }).click();
  await form.cancel.focus();
  await expect(footer(popup)).toHaveText('Enter returns to search');
  await popup.getByRole('button', { name: 'Back' }).focus();
  await expect(footer(popup)).toHaveText('Enter returns to search');

  // Preferences Smart order copy reflects frequency and recency.
  const options = await extension.context.newPage();
  await options.goto(extension.url('options.html'));
  await expect(options.getByText('Smart order ranks frequently and recently used mappings first; Document order lists them as the document does.')).toBeVisible();
  await checkAccessibilityInBothSchemes(options);
});

for (const scale of [1, 1.25] as const) {
  test.describe(`Search empty state at ${scale * 100}% displayScale`, () => {
    test.use({ displayScale: scale });

    test('comment-only and unreadable-only documents show guided Search empty state without Load example mappings', async ({ extension, site }) => {
      // Comment-only document: never offers Load example mappings (G30), guides to Name this page and Open settings.
      await extension.seedStorage({ mappings: '\\ Work\n\\ Personal\n' });
      const { popup } = await popupOnNewPage(extension, site);
      await expect(popup.getByRole('button', { name: 'Load example mappings' })).toHaveCount(0);
      const empty = popup.locator('.search-empty');
      await expect(empty).toBeVisible();
      await expect(empty).toContainText('No valid mappings yet. This document only has comments.');
      await expect(footer(popup)).toHaveText('No mappings to list · Enter does nothing');
      await checkFitAndAccessibility(popup);

      // Keyboard focus on the empty-state buttons updates the footer and activates Settings and Name this page.
      const emptyName = empty.getByRole('button', { name: 'Name this page' });
      const emptySettings = empty.getByRole('button', { name: 'Open settings' });
      await emptyName.focus();
      await expect(footer(popup)).toHaveText('Enter opens the Name form');
      await emptySettings.focus();
      await expect(footer(popup)).toHaveText('Enter opens settings');
      // If another view inserts a mapping while an empty-state button is focused, focus returns to search and the footer resets (L2).
      if (scale === 1) {
        await extension.seedStorage({ mappings: `\\ Work\n\\ Personal\nhome  ${site.pageUrl('Home')}\n` });
        await expect(popup.getByRole('combobox')).toBeFocused();
        await expect(footer(popup)).toHaveText('Enter does nothing · Down selects a row');
        await extension.seedStorage({ mappings: '\\ Work\n\\ Personal\n' });
        await expect(empty).toBeVisible();
        await emptySettings.focus();
        await expect(footer(popup)).toHaveText('Enter opens settings');
      }
      await popup.keyboard.press('Enter');
      await expect(popup.getByRole('navigation', { name: 'Settings views' })).toBeVisible();
      await popup.getByRole('button', { name: 'Back' }).click();
      await emptyName.click();
      await expect(popup.getByRole('heading', { name: 'Name this page' })).toBeVisible();
      await popup.close();

      // Unreadable-only document: notes the unreadable line count and never offers Load example mappings.
      await extension.seedStorage({ mappings: '\\ Work\nnot a valid mapping\nanother broken line\n' });
      const { popup: unreadablePopup } = await popupOnNewPage(extension, site);
      await expect(unreadablePopup.getByRole('button', { name: 'Load example mappings' })).toHaveCount(0);
      const unreadableEmpty = unreadablePopup.locator('.search-empty');
      await expect(unreadableEmpty).toContainText('No valid mappings yet. This document has 2 unreadable lines you can fix in Settings.');
      await checkFitAndAccessibility(unreadablePopup);
      await unreadableEmpty.getByRole('button', { name: 'Open settings' }).click();
      await expect(unreadablePopup.getByRole('navigation', { name: 'Settings views' })).toBeVisible();
    });
  });
}
