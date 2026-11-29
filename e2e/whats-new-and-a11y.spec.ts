// What's new actions, retry-safe post-open upgrade notice removal and one-time polite announcement,
// second-pass heading hierarchy, mapping-keyed search option IDs, and strengthened accessibility checks
// (In use: Preferences, E4, G3, G7, G25, G31, G32, P2, R6, R7).
import type { Page } from '@playwright/test';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  closingPopup,
  expect,
  expectFocusTransition,
  expectLiveAnnouncement,
  expectNoNotice,
  listViewIn,
  popupOnNewPage,
  rowEditor,
  selectedRow,
  SETTINGS_HOSTS,
  test,
  upgradeNotice,
  watchPolicy,
  type LoadedExtension,
} from './extension.ts';

const DOC =
  '\\ Mail\n' +
  'mailbox              https://mailbox.example.com/\n' +
  'mail                 https://mail.example.com/\n' +
  '\n' +
  '\\ Other\n' +
  'cal                  https://cal.example.com/\n';

const WHATS_NEW = 'whats-new.html';
const SHORTCUTS_PAGE = 'chrome://extensions/shortcuts';

async function updateFrom1x(extension: LoadedExtension, stored: Record<string, unknown>) {
  await extension.seedStorage(stored);
  await extension.dispatchEvent('runtime.onInstalled', { reason: 'update', previousVersion: '1.3.0' });
  await expect.poll(() => extension.readStorage()).toEqual({ ...stored, upgradeNotice: 'pending' });
}

test("Preferences opens whats-new.html from both hosts, reports tabs.create rejections, and preserves an unseen upgradeNotice when visited before the first popup", async ({
  extension,
  site,
}) => {
  await updateFrom1x(extension, { mappings: DOC });

  // Visiting What's new from OptionsPage Preferences before any popup opens must keep upgradeNotice pending (G25, State).
  const options = await extension.context.newPage();
  await options.goto(extension.url('options.html#view=preferences'));
  const whatsNewButton = options.getByRole('button', { name: "What's new", exact: true });
  await expect(whatsNewButton).toBeVisible();
  await checkAccessibilityInBothSchemes(options);

  const openedFromOptions = extension.context.waitForEvent('page', { predicate: (tab) => tab.url() === extension.url(WHATS_NEW) });
  await whatsNewButton.click();
  const whatsNewFromOptions = await openedFromOptions;
  await expect(whatsNewFromOptions).toHaveTitle("What's new in URLJumper");
  await whatsNewFromOptions.close();
  expect(await extension.readStorage()).toEqual({ mappings: DOC, upgradeNotice: 'pending' });

  // Forced tabs.create rejection surfaces visibly on OptionsPage Preferences.
  await options.evaluate(() => {
    const orig = chrome.tabs.create.bind(chrome.tabs);
    (window as unknown as { __origCreate?: typeof orig }).__origCreate = orig;
    chrome.tabs.create = (() => Promise.reject(new Error('Tab limit reached'))) as typeof chrome.tabs.create;
  });
  await expectLiveAnnouncement(
    options,
    () => whatsNewButton.click(),
    /What's new did not open in a tab\. Chrome said: Tab limit reached/,
    'assertive',
  );
  await options.close();

  // First popup still shows the pending notice because Preferences did not consume it.
  const { popup } = await popupOnNewPage(extension, site);
  await expect(upgradeNotice(popup).notice).toBeVisible();
  await popup.getByRole('button', { name: 'Settings' }).click();
  const popupWhatsNew = popup.getByRole('button', { name: "What's new", exact: true });
  await expect(popupWhatsNew).toBeVisible();
  await popupWhatsNew.focus();
  await expect(popup.locator('footer')).toHaveText("Enter opens what's new in a new tab");
  await checkFitAndAccessibility(popup);

  // Forced tabs.create rejection in popup Preferences surfaces visibly too.
  await popup.evaluate(() => {
    const orig = chrome.tabs.create.bind(chrome.tabs);
    (window as unknown as { __origCreate?: typeof orig }).__origCreate = orig;
    chrome.tabs.create = (() => Promise.reject(new Error('Popup tab failed'))) as typeof chrome.tabs.create;
  });
  await expectLiveAnnouncement(
    popup,
    () => popupWhatsNew.click(),
    /What's new did not open in a tab\. Chrome said: Popup tab failed/,
    'assertive',
  );
  await popup.evaluate(() => {
    const orig = (window as unknown as { __origCreate?: typeof chrome.tabs.create }).__origCreate;
    if (orig) chrome.tabs.create = orig;
  });
  const openedFromPopup = extension.context.waitForEvent('page', { predicate: (tab) => tab.url() === extension.url(WHATS_NEW) });
  await closingPopup(popup, () => popupWhatsNew.click());
  const whatsNewFromPopup = await openedFromPopup;
  await expect(whatsNewFromPopup).toHaveTitle("What's new in URLJumper");
});

test("UpgradeNotice announces politely once on open without moving searchBox focus, keeps Open/Close and pending state on tabs.create rejection, and retries cleanly", async ({
  extension,
  site,
}) => {
  await updateFrom1x(extension, { mappings: DOC });
  const { page, popup } = await popupOnNewPage(extension, site);
  const { notice, open, close } = upgradeNotice(popup);
  await expect(notice).toBeVisible();
  await expect(popup.getByRole('combobox')).toBeFocused();
  // One-time polite announcement rendered in SR-only role="status" node without stealing focus.
  const live = popup.locator('.upgrade-notice-live');
  await expect(live).toHaveAttribute('role', 'status');
  await expect(live).toHaveText("URLJumper 2.0 is here: see what's new");

  // Switching to Settings and returning does not re-announce the notice.
  await popup.getByRole('button', { name: 'Settings' }).click();
  await popup.getByRole('button', { name: 'Back' }).click();
  await expect(notice).toBeVisible();
  await expect(live).toHaveText('');

  // Forced tabs.create rejection keeps upgradeNotice pending and keeps Open + Close rendered alongside the alert.
  await popup.evaluate(() => {
    const orig = chrome.tabs.create.bind(chrome.tabs);
    (window as unknown as { __origCreate?: typeof orig }).__origCreate = orig;
    chrome.tabs.create = (() => Promise.reject(new Error('No active window'))) as typeof chrome.tabs.create;
  });
  await expectLiveAnnouncement(
    popup,
    () => open.click(),
    /What's new did not open in a tab\. Chrome said: No active window/,
    'assertive',
  );
  await expect(notice).toBeVisible();
  await expect(open).toBeVisible();
  await expect(close).toBeVisible();
  expect(await extension.readStorage()).toEqual({ mappings: DOC, upgradeNotice: 'pending' });
  await checkFitAndAccessibility(popup);

  // Restoring tabs.create lets the user retry from the same popup, opening whats-new.html and clearing upgradeNotice.
  await popup.evaluate(() => {
    const orig = (window as unknown as { __origCreate?: typeof chrome.tabs.create }).__origCreate;
    if (orig) chrome.tabs.create = orig;
  });
  const opened = extension.context.waitForEvent('page', { predicate: (tab) => tab.url() === extension.url(WHATS_NEW) });
  await closingPopup(popup, () => open.click());
  const whatsNew = await opened;
  await expect(whatsNew).toHaveTitle("What's new in URLJumper");
  await expect.poll(() => extension.readStorage()).toEqual({ mappings: DOC });

  // Next popup shows no notice.
  const next = await extension.clickToolbarButton(page);
  await expectNoNotice(next);
});

test("whats-new.html stays static with zero network requests, opens Chrome shortcuts and Preferences (reusing an open tab), and reports rejections", async ({
  extension,
}) => {
  await extension.seedStorage({ mappings: DOC });
  const page = await extension.context.newPage();
  const policy = await watchPolicy(page, extension);
  await page.goto(extension.url(WHATS_NEW));

  const shortcutsBtn = page.getByRole('button', { name: 'Open Chrome shortcuts', exact: true });
  const prefsBtn = page.getByRole('button', { name: 'Open Preferences', exact: true });
  await expect(shortcutsBtn).toBeVisible();
  await expect(prefsBtn).toBeVisible();
  await checkAccessibilityInBothSchemes(page);

  // Open Chrome shortcuts opens chrome://extensions/shortcuts.
  const shortcutsOpened = extension.context.waitForEvent('page', { predicate: (tab) => tab.url().startsWith(SHORTCUTS_PAGE) });
  await shortcutsBtn.click();
  const shortcutsTab = await shortcutsOpened;
  expect(shortcutsTab.url()).toBe(SHORTCUTS_PAGE);
  await shortcutsTab.close();

  // Open Preferences opens options.html#view=preferences and reuses an already-open options tab in the same window.
  await page.bringToFront();
  const prefsOpened = extension.context.waitForEvent('page', { predicate: (tab) => tab.url().startsWith(extension.url('options.html')) });
  await prefsBtn.click();
  const prefsTab = await prefsOpened;
  await expect(prefsTab.getByRole('listbox', { name: 'Search order' })).toBeVisible();
  expect(prefsTab.url()).toBe(extension.url('options.html#view=preferences'));

  await page.bringToFront();
  const optionsCountBefore = (await extension.tabUrls()).filter((url) => url.startsWith(extension.url('options.html'))).length;
  await prefsBtn.click();
  await expect.poll(async () => (await extension.tabUrls()).filter((url) => url.startsWith(extension.url('options.html'))).length).toBe(optionsCountBefore);
  await prefsTab.close();

  // Rejected navigation surfaces visibly in the page's alert.
  await page.bringToFront();
  await page.evaluate(() => {
    chrome.tabs.create = (() => Promise.reject(new Error('Blocked by policy'))) as typeof chrome.tabs.create;
  });
  await expectLiveAnnouncement(
    page,
    () => shortcutsBtn.click(),
    /Chrome's shortcuts page did not open\. Chrome said: Blocked by policy/,
    'assertive',
  );
  await expectLiveAnnouncement(
    page,
    () => prefsBtn.click(),
    /Preferences did not open\. Chrome said: Blocked by policy/,
    'assertive',
  );

  expect(policy.offPackage).toEqual([]);
  expect(await policy.violations()).toEqual([]);
});

test('PopupSettings and inline RowEditor expose proper heading hierarchy passing fit and accessibility in both hosts', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  await popup.getByRole('button', { name: 'Settings' }).click();

  // PopupSettings has an in-bounds SR-only <h1> preceding <h2> headings across Preferences, List, and Text.
  await expect(popup.getByRole('heading', { level: 1, name: 'URLJumper settings' })).toBeAttached();
  await checkFitAndAccessibility(popup);
  await popup.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'List', exact: true }).click();
  await expect(popup.getByRole('heading', { level: 1, name: 'URLJumper settings' })).toBeAttached();
  await checkFitAndAccessibility(popup);
  await popup.getByRole('navigation', { name: 'Settings views' }).getByRole('button', { name: 'Text', exact: true }).click();
  await expect(popup.getByRole('heading', { level: 1, name: 'URLJumper settings' })).toBeAttached();
  await checkFitAndAccessibility(popup);
  await popup.close();

  // Inline RowEditor in ListView exposes a level-2 heading in both popup and options page.
  for (const host of SETTINGS_HOSTS) {
    const { page, view, check } = await listViewIn(host, extension, site, { mappings: DOC });
    await expectFocusTransition(page, () => view.pencil('mailbox').click(), rowEditor(page).name);
    await expect(view.editor.getByRole('heading', { level: 2, name: 'Editing line 2' })).toBeVisible();
    await check();
    await page.close();
  }
});

test('typing mailbox then mail updates aria-activedescendant to the new top option ID', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: DOC });
  const { popup } = await popupOnNewPage(extension, site);
  const box = popup.getByRole('combobox');

  await popup.keyboard.type('ma');
  await expect(selectedRow(popup).locator('.row-name')).toHaveText('mailbox');
  const firstId = await box.getAttribute('aria-activedescendant');
  expect(firstId).toBeTruthy();
  expect(firstId).toBe(await selectedRow(popup).getAttribute('id'));

  await popup.keyboard.type('il');
  await expect(selectedRow(popup).locator('.row-name')).toHaveText('mail');
  const secondId = await box.getAttribute('aria-activedescendant');
  expect(secondId).toBeTruthy();
  expect(secondId).toBe(await selectedRow(popup).getAttribute('id'));
  expect(secondId).not.toBe(firstId);
  await checkFitAndAccessibility(popup);
});

test.describe('125% display scale fit with SR-only headings and What\'s new', () => {
  test.use({ displayScale: 1.25 });

  test('PopupSettings Preferences and UpgradeNotice pass fit and accessibility at 125% scale', async ({ extension, site }) => {
    await updateFrom1x(extension, { mappings: DOC });
    const { popup } = await popupOnNewPage(extension, site);
    await expect(upgradeNotice(popup).notice).toBeVisible();
    await checkFitAndAccessibility(popup);
    await popup.getByRole('button', { name: 'Settings' }).click();
    await expect(popup.getByRole('button', { name: "What's new", exact: true })).toBeVisible();
    await checkFitAndAccessibility(popup);
  });
});
