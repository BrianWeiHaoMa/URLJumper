// Focus-retry and open-popup concurrency checks (G5, G29, S2, S4): commands while a popup is already open
// clear their intent instead of arming a reopen on Escape, overlapping focus events never delete an opening
// popup's mode or open a ghost popup while `remove-intent` is queued, and an inactive-window retry survives
// a service-worker restart before window focus returns.
import type { Page } from '@playwright/test';
import { closingPopup, expect, restartWorker, slowWorkerReads, test } from './extension.ts';

const windowOf = (popup: Page) => popup.evaluate(async () => (await chrome.windows.getCurrent()).id);
const settle = () => new Promise((resolve) => setTimeout(resolve, 800));
const NOTHING = { kind: 'remove-intent', windowId: -1, time: 0 } as const;

test('pressing a command while a popup is already open clears openIntent and never reopens after Escape', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'mail  https://mail.example.com/\n' });
  const page = await extension.context.newPage();
  await page.goto(site.pageUrl('Already open'));
  const tab = await extension.frontTab(page);
  const shown = await extension.clickToolbarButton(page);
  await expect(shown.locator('footer')).not.toHaveText(/until the popup is ready/);

  const changes = await extension.watchStorage();
  await extension.dispatchEvent('commands.onCommand', 'open-same-tab', tab);
  await expect.poll(async () => (await changes()).length).toBe(2);
  expect('openIntent' in (await extension.readStorage())).toBe(false);
  expect(await extension.openPopups()).toBe(1);

  await closingPopup(shown, () => shown.keyboard.press('Escape'));
  await expect.poll(() => extension.openPopups()).toBe(0);
  await extension.dispatchEvent('windows.onFocusChanged', tab.windowId);
  await settle();
  expect(await extension.openPopups()).toBe(0);
});

test('a focus event arriving while open-same-tab is opening preserves This tab mode', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'mail  https://mail.example.com/\n' });
  const page = await extension.context.newPage();
  await page.goto(site.pageUrl('Focus churn'));
  const tab = await extension.frontTab(page);

  const popup = await extension.popupOpenedBy(async () => {
    await extension.dispatchEvent('commands.onCommand', 'open-same-tab', tab);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await extension.dispatchEvent('windows.onFocusChanged', tab.windowId);
  });
  await expect(popup.locator('footer')).not.toHaveText(/until the popup is ready/);
  await expect(popup.locator('.chip')).toHaveText('This tab');
  expect(await extension.openPopups()).toBe(1);
});

test('a focus event arriving while remove-intent is queued behind slow storage opens no ghost popup', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'mail  https://mail.example.com/\n' });
  const requests = await extension.openRequestPage();
  const page = await extension.context.newPage();
  await page.goto(site.pageUrl('Queued removal'));
  const tab = await extension.frontTab(page);

  const intent = { kind: 'this-tab' as const, windowId: tab.windowId!, time: Date.now(), pendingRetry: true as const };
  await extension.seedStorage({ openIntent: intent });
  await slowWorkerReads(extension.worker, 'openIntent', 350);

  const removal = requests.send({ kind: 'remove-intent', windowId: intent.windowId, time: intent.time });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await extension.dispatchEvent('windows.onFocusChanged', tab.windowId);
  expect(await removal).toEqual({ kind: 'done' });
  await settle();
  expect(await extension.openPopups()).toBe(0);
  expect('openIntent' in (await extension.readStorage())).toBe(false);
});

test('an inactive-window retry survives a service-worker restart and opens the popup in the requested mode on focus', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'mail  https://mail.example.com/\n' });
  const requests = await extension.openRequestPage();
  const focusedPage = await extension.context.newPage();
  await focusedPage.goto(site.pageUrl('Focused window'));
  const focusedTab = await extension.frontTab(focusedPage);
  const opened = extension.context.waitForEvent('page');
  const inactiveWindow = (await extension.worker.evaluate((url) => chrome.windows.create({ url, focused: false }), site.pageUrl('Inactive target')))!;
  const inactivePage = await opened;
  await inactivePage.waitForLoadState();
  await extension.worker.evaluate((id) => chrome.windows.update(id, { focused: true }), focusedTab.windowId!);
  const [inactiveTab] = await extension.worker.evaluate((windowId) => chrome.tabs.query({ active: true, windowId }), inactiveWindow.id!);

  await extension.dispatchEvent('commands.onCommand', 'open-same-tab', inactiveTab);
  await expect.poll(async () => (await extension.readStorage()).openIntent).toMatchObject({
    kind: 'this-tab',
    windowId: inactiveWindow.id,
    pendingRetry: true,
  });

  await restartWorker(extension.context, extension.worker, () => requests.send(NOTHING));
  await extension.worker.evaluate((id) => chrome.windows.update(id, { focused: true }), inactiveWindow.id!);
  const popup = await extension.popupOpenedBy(() => extension.dispatchEvent('windows.onFocusChanged', inactiveWindow.id!));
  expect(await windowOf(popup)).toBe(inactiveWindow.id);
  await expect(popup.locator('footer')).not.toHaveText(/until the popup is ready/);
  await expect(popup.locator('.chip')).toHaveText('This tab');
  expect('openIntent' in (await extension.readStorage())).toBe(false);
});

test('an open popup in another window does not cancel an inactive-window retry', async ({ extension, site }) => {
  await extension.seedStorage({ mappings: 'mail  https://mail.example.com/\n' });
  const pageA = await extension.context.newPage();
  await pageA.goto(site.pageUrl('Window A'));
  const tabA = await extension.frontTab(pageA);
  const openedB = extension.context.waitForEvent('page');
  const windowB = (await extension.worker.evaluate((url) => chrome.windows.create({ url, focused: false }), site.pageUrl('Window B')))!;
  const pageB = await openedB;
  await pageB.waitForLoadState();
  await extension.worker.evaluate((id) => chrome.windows.update(id, { focused: true }), tabA.windowId!);
  const [tabB] = await extension.worker.evaluate((windowId) => chrome.tabs.query({ active: true, windowId }), windowB.id!);

  const popupA = await extension.clickToolbarButton(pageA);
  await expect(popupA.locator('footer')).not.toHaveText(/until the popup is ready/);

  await extension.dispatchEvent('commands.onCommand', 'open-same-tab', tabB);
  await expect.poll(async () => (await extension.readStorage()).openIntent).toMatchObject({
    kind: 'this-tab',
    windowId: windowB.id,
    pendingRetry: true,
  });

  await closingPopup(popupA, () => popupA.keyboard.press('Escape'));
  await expect.poll(() => extension.openPopups()).toBe(0);
  await extension.worker.evaluate((id) => chrome.windows.update(id, { focused: true }), windowB.id!);
  const popupB = await extension.popupOpenedBy(() => extension.dispatchEvent('windows.onFocusChanged', windowB.id!));
  expect(await windowOf(popupB)).toBe(windowB.id);
  await expect(popupB.locator('.chip')).toHaveText('This tab');
});
