// Draws the Chrome Web Store listing's media into web-store/: the screenshots (1280 by 800), the small promo
// tile (440 by 280), and the marquee promo tile (1400 by 560), each a 24-bit PNG without alpha, as the store
// takes them. The screenshots are captures of the real thing: Chromium runs headed on an X virtual framebuffer
// this script starts, with dist/ loaded and a sample document stored, and ImageMagick captures the screen; each
// capture is then set in a captioned frame that headless Chromium renders. Run `npm run build` first, then
// `node scripts/web-store-media.ts`, on Linux with Playwright's Chromium (README.md), Xvfb, xdotool (which
// types into Chrome's own address bar), ImageMagick (`import` and `magick`), and openssl (the sample site's
// certificate). The captures use the system's default sans-serif and monospace fonts, so another machine
// draws them with its own.
import { chromium, type Browser, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {
  assertContainedInBox,
  INSET_BOXES,
  marqueeHtml,
  SAMPLE_DOCUMENT,
  SCREENSHOTS,
  screenshotHtml,
  SITE_HOST,
  SITE_PAGES,
  sitePage,
  smallTileHtml,
  type Capture,
  type Region,
} from './web-store-media-frames.ts';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const outDir = path.join(root, 'web-store');
const iconPath = path.join(root, 'public', 'icons', 'icon128.png');

// Virtual screen in device pixels: tall enough for full-page TextView at 1.25x without scrolling or clipping.
const SCREEN = { width: 1280, height: 1120 };
// Chrome at this scale makes the popup's 13-pixel text legible in a screenshot the store shows smaller.
const SCALE = 1.25;

/** A fresh profile with dist/ loaded, in a window of `window` device pixels at the screen's corner. */
interface Launched {
  worker: Worker;
  tab: Page;
  /** Opens the real action popup on `tab` by the toolbar button, returned once Chrome has given it the keyboard. */
  openPopup(): Promise<Page>;
  /** Closes the popup, when one is open. */
  closePopup(): Promise<void>;
  /** Moves the keyboard focus from Chrome's toolbar into the page, as a click on the page does. */
  focusPage(): void;
  /** The height of Chrome's tab strip and toolbar above the page, in device pixels. */
  toolbarHeight(): Promise<number>;
  close(): Promise<void>;
}

function toolOnPath(tool: string): boolean {
  return spawnSync('sh', ['-c', `command -v ${tool}`], { stdio: 'ignore' }).status === 0;
}

function checkPrerequisites(): void {
  if (!fs.existsSync(path.join(distDir, 'manifest.json'))) throw new Error('dist/manifest.json is missing: run `npm run build` first');
  for (const tool of ['Xvfb', 'xdotool', 'import', 'magick', 'openssl']) {
    if (!toolOnPath(tool)) throw new Error(`${tool} is not on PATH; this script needs Xvfb, xdotool, ImageMagick, and openssl`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function until(check: () => boolean | Promise<boolean>, failure: string, timeoutMs = 10_000): Promise<void> {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; ) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error(failure);
}

// Starts Xvfb on the first free display from :90 and returns its name and how to stop it.
function startDisplay(): { display: string; stop(): void } {
  let number = 90;
  while (fs.existsSync(`/tmp/.X${number}-lock`)) number += 1;
  const display = `:${number}`;
  const xvfb = spawn('Xvfb', [display, '-screen', '0', `${SCREEN.width}x${SCREEN.height}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
  const ready = Date.now() + 10_000;
  while (spawnSync('xdotool', ['getdisplaygeometry'], { env: { ...process.env, DISPLAY: display }, stdio: 'ignore' }).status !== 0) {
    if (Date.now() > ready || xvfb.exitCode !== null) {
      if (xvfb.exitCode === null) xvfb.kill('SIGTERM');
      throw new Error(`Xvfb did not come up on ${display}`);
    }
    spawnSync('sleep', ['0.1']);
  }
  return { display, stop: () => void xvfb.kill('SIGTERM') };
}

// The sample site over HTTPS with a certificate made here; Chrome trusts the key by its SPKI hash (`spki`).
async function startSite(scratch: string): Promise<{ port: number; spki: string; close(): Promise<void> }> {
  const key = path.join(scratch, 'key.pem');
  const cert = path.join(scratch, 'cert.pem');
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', `/CN=${SITE_HOST}`, '-addext', `subjectAltName=DNS:${SITE_HOST}`, '-days', '2'],
    { stdio: 'ignore' },
  );
  const publicKey = execFileSync('openssl', ['x509', '-in', cert, '-pubkey', '-noout']);
  const spkiDer = execFileSync('openssl', ['pkey', '-pubin', '-outform', 'der'], { input: publicKey });
  const spki = createHash('sha256').update(spkiDer).digest('base64');

  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (request, response) => {
    const page = SITE_PAGES[request.url ?? ''];
    response.statusCode = page ? 200 : 404;
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(page ? sitePage(page) : '<!doctype html><title>Not found</title>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the sample site has no port');
  return {
    port: address.port,
    spki,
    close: async () => {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

interface LaunchOptions {
  display: string;
  /** The window's size, in device pixels. */
  size: { width: number; height: number };
  dark: boolean;
  sitePort: number;
  spki: string;
}

async function launch({ display, size, dark, sitePort, spki }: LaunchOptions): Promise<Launched> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'urljumper-media-'));
  const env = { ...process.env, DISPLAY: display };
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: false,
    viewport: null,
    env,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      `--disable-extensions-except=${distDir}`,
      `--load-extension=${distDir}`,
      '--enable-unsafe-extension-debugging',
      '--remote-debugging-port=0',
      `--force-device-scale-factor=${SCALE}`,
      // Chrome takes the window's size in CSS pixels.
      `--window-size=${Math.round(size.width / SCALE)},${Math.round(size.height / SCALE)}`,
      '--window-position=0,0',
      `--host-rules=MAP ${SITE_HOST} 127.0.0.1:${sitePort}`,
      `--ignore-certificate-errors-spki-list=${spki}`,
      '--no-first-run',
      '--no-default-browser-check',
      ...(dark ? ['--force-dark-mode'] : []),
    ],
  });
  const isExtension = (worker: Worker) => worker.url().startsWith('chrome-extension://');
  const worker = context.serviceWorkers().find(isExtension) ?? (await context.waitForEvent('serviceworker', { predicate: isExtension }));
  const id = new URL(worker.url()).host;
  // The install's own write lands first, so the sample document is not overwritten by it.
  await until(() => worker.evaluate(async () => 'searchOrder' in (await chrome.storage.local.get('searchOrder'))), 'the install wrote no search order');
  // Chrome's flag darkens its own UI only; the page's dark theme is the extension's own preference (F3).
  await worker.evaluate((items) => chrome.storage.local.set(items), { mappings: SAMPLE_DOCUMENT, ...(dark ? { themePref: 'dark' } : {}) });
  const tab = context.pages()[0] ?? (await context.newPage());
  const openPopups = () => worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length);
  // Chrome writes the port it chose to the profile once it listens.
  const portFile = path.join(profile, 'DevToolsActivePort');
  await until(() => fs.existsSync(portFile), 'Chrome wrote no debugging port');
  const debuggingPort = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
  const connections: Browser[] = [];

  return {
    worker,
    tab,
    openPopup: () => openPopup(context, id, tab, debuggingPort, connections),
    closePopup: async () => {
      await until(async () => {
        if ((await openPopups()) === 0) return true;
        // First Escape cancels an edited sub-view (such as NameForm); the next closes the popup.
        execFileSync('xdotool', ['key', 'Escape'], { env });
        await sleep(150);
        return (await openPopups()) === 0;
      }, 'the popup did not close');
    },
    focusPage: () => {
      // The bottom-left corner of the page, where no page here has a control; then the pointer leaves it.
      execFileSync('xdotool', ['mousemove', '12', String(size.height - 12), 'click', '1', 'mousemove', String(size.width - 2), String(size.height - 2)], { env });
    },
    toolbarHeight: async () => Math.round((await tab.evaluate(() => window.outerHeight - window.innerHeight)) * SCALE),
    close: async () => {
      for (const connection of connections) await connection.close();
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

// The real action popup, found as the popup.html target the toolbar button opened and reached over a
// connection made after it opened: a connection made before never lists it.
async function openPopup(context: BrowserContext, id: string, tab: Page, debuggingPort: number, connections: Browser[]): Promise<Page> {
  const popupUrl = `chrome-extension://${id}/popup.html`;
  await tab.bringToFront();
  const cdp = await context.browser()!.newBrowserCDPSession();
  try {
    const targets = async (type: 'page' | 'tab') => (await cdp.send('Target.getTargets', { filter: [{ type }] })).targetInfos;
    const popupTargets = async () => (await targets('page')).filter((target) => target.url === popupUrl).map((target) => target.targetId);
    const before = new Set(await popupTargets());
    const tabTarget = (await targets('tab')).find((target) => target.url === tab.url());
    if (!tabTarget) throw new Error(`no tab at ${tab.url()}`);
    await cdp.send('Extensions.triggerAction', { id, targetId: tabTarget.targetId });
    let opened: string | undefined;
    await until(async () => (opened = (await popupTargets()).find((target) => !before.has(target))) !== undefined, 'no popup opened');

    const connection = await chromium.connectOverCDP(`http://127.0.0.1:${debuggingPort}`);
    connections.push(connection);
    for (const page of connection.contexts().flatMap((c) => c.pages())) {
      if (page.url() !== popupUrl) continue;
      const session = await page.context().newCDPSession(page);
      const { targetInfo } = await session.send('Target.getTargetInfo');
      await session.detach();
      if (targetInfo.targetId !== opened) continue;
      // Chrome shows the popup and gives it the keyboard once its load completes.
      await page.waitForFunction(() => document.hasFocus(), undefined, { polling: 20, timeout: 10_000 });
      return page;
    }
    throw new Error('the popup Chrome opened is not reachable over CDP');
  } finally {
    await cdp.detach();
  }
}

/** Where the popup sits on the screen, in device pixels, from its own window's position and size. */
async function popupRegion(popup: Page): Promise<Region> {
  const [left, top, width, height] = await popup.evaluate(() => [window.screenX, window.screenY, window.outerWidth, window.outerHeight]);
  return { left: Math.round(left! * SCALE), top: Math.round(top! * SCALE), width: Math.round(width! * SCALE), height: Math.round(height! * SCALE) };
}

/** Screen-space device-pixel rectangle of an element inside a page or popup. */
async function screenRect(page: Page, selector: string, origin: { left: number; top: number }): Promise<Region> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`element not visible for geometric check: ${selector}`);
  return {
    left: origin.left + box.x * SCALE,
    top: origin.top + box.y * SCALE,
    width: box.width * SCALE,
    height: box.height * SCALE,
  };
}

// The whole screen's pixels, as ImageMagick reads them off the virtual framebuffer.
function captureScreen(display: string, file: string): void {
  execFileSync('import', ['-display', display, '-window', 'root', file]);
}

type RecordCapture = (name: string, region: Region) => void;

async function captureLightShots(
  display: string,
  site: { port: number; spki: string },
  capture: RecordCapture,
  captures: Record<string, Capture>,
): Promise<void> {
  const settle = () => sleep(700);
  // Light window: 1280x1060 so popup shots and full-page TextView fit without clipping.
  const lightSize = { width: 1280, height: 1060 };
  const popupSide: Region = { left: lightSize.width - 800, top: 0, width: 800, height: INSET_BOXES.side.height };
  const light = await launch({ display, size: lightSize, dark: false, sitePort: site.port, spki: site.spki });
  try {
    await light.tab.goto(`https://${SITE_HOST}/handbook`);
    let popup = await light.openPopup();
    await popup.keyboard.type('ma', { delay: 40 });
    await settle();
    capture('jump', popupSide);
    captures.popupAlone = { file: captures.jump!.file, region: await popupRegion(popup) };
    await light.closePopup();

    popup = await light.openPopup();
    await popup.keyboard.type('yt lo-fi beats', { delay: 40 });
    await settle();
    capture('argument', popupSide);
    await light.closePopup();

    await light.tab.goto(`https://${SITE_HOST}/benefits`);
    popup = await light.openPopup();
    await popup.getByRole('button', { name: 'Name this page' }).click();
    await popup.keyboard.type('benefits', { delay: 40 });
    await settle();
    const previewOverflow = await popup.evaluate(() => {
      const code = document.querySelector<HTMLElement>('.preview-line');
      if (!code) throw new Error('missing .preview-line');
      return code.scrollWidth - code.clientWidth;
    });
    if (previewOverflow > 0) throw new Error(`screenshot-2 preview overflows horizontally by ${previewOverflow}px`);
    const namePopup = await popupRegion(popup);
    const nameHeight = Math.max(INSET_BOXES.side.height, namePopup.top + namePopup.height + 24);
    const nameWidth = Math.min(lightSize.width, Math.round(nameHeight * (INSET_BOXES.side.width / INSET_BOXES.side.height)));
    const nameRegion: Region = { left: lightSize.width - nameWidth, top: 0, width: nameWidth, height: nameHeight };
    for (const [label, sel] of [
      ['screenshot-2 Save', 'button:has-text("Save")'],
      ['screenshot-2 Cancel', 'button:has-text("Cancel")'],
      ['screenshot-2 footer', '.footer'],
    ] as const) {
      assertContainedInBox(label, await screenRect(popup, sel, namePopup), nameRegion, INSET_BOXES.side);
    }
    capture('name', nameRegion);
    await light.closePopup();

    // Full-page TextView: verify sample lines have no horizontal/vertical overflow and Save fits whole.
    await light.tab.goto(`chrome-extension://${new URL(light.worker.url()).host}/options.html#view=text`);
    light.focusPage();
    await settle();
    const toolbar = await light.toolbarHeight();
    const textOverflow = await light.tab.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>('.text-view-area');
      if (!area) throw new Error('missing .text-view-area');
      return { x: area.scrollWidth - area.clientWidth, y: area.scrollHeight - area.clientHeight };
    });
    if (textOverflow.x > 0 || textOverflow.y > 0) {
      throw new Error(`screenshot-4 textarea overflows its box: ${JSON.stringify(textOverflow)}`);
    }
    const saveRect = await screenRect(light.tab, 'button:has-text("Save")', { left: 0, top: toolbar });
    const docHeight = Math.max(INSET_BOXES.top.height, Math.ceil(saveRect.top + saveRect.height - toolbar + 28));
    const docRegion: Region = { left: 0, top: toolbar, width: lightSize.width, height: docHeight };
    for (const [label, sel] of [
      ['screenshot-4 Import', 'button:has-text("Import…")'],
      ['screenshot-4 Export', 'button:has-text("Export…")'],
      ['screenshot-4 textarea', '.text-view-area'],
      ['screenshot-4 Save', 'button:has-text("Save")'],
    ] as const) {
      assertContainedInBox(label, await screenRect(light.tab, sel, { left: 0, top: toolbar }), docRegion, INSET_BOXES.top);
    }
    capture('document', docRegion);
  } finally {
    await light.close();
  }
}

async function captureDarkShots(display: string, site: { port: number; spki: string }, capture: RecordCapture): Promise<void> {
  const settle = () => sleep(700);
  const env = { ...process.env, DISPLAY: display };
  // Dark window: 1280 wide so widened 960px ListView renders at full desktop width without clipping.
  const darkSize = { width: 1280, height: 900 };
  const dark = await launch({ display, size: darkSize, dark: true, sitePort: site.port, spki: site.spki });
  try {
    await dark.tab.goto(`chrome-extension://${new URL(dark.worker.url()).host}/options.html#view=list`);
    dark.focusPage();
    await settle();
    const toolbar = await dark.toolbarHeight();
    const listOverflow = await dark.tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (listOverflow > 0) throw new Error(`screenshot-5 ListView overflows horizontally by ${listOverflow}px`);
    const listRegion: Region = { left: 0, top: toolbar, width: darkSize.width, height: Math.round(darkSize.width * (INSET_BOXES.top.height / INSET_BOXES.top.width)) };
    for (const [label, sel] of [
      ['screenshot-5 Add mapping', 'button:has-text("Add mapping")'],
      ['screenshot-5 header', '.options-header'],
      ['screenshot-5 first row', '.list-row-mapping'],
    ] as const) {
      assertContainedInBox(label, await screenRect(dark.tab, sel, { left: 0, top: toolbar }), listRegion, INSET_BOXES.top);
    }
    capture('listDark', listRegion);

    await dark.tab.goto(`https://${SITE_HOST}/handbook`);
    dark.focusPage();
    execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+l'], { env });
    await sleep(300);
    execFileSync('xdotool', ['type', '--delay', '120', 'uj '], { env });
    await sleep(500);
    execFileSync('xdotool', ['type', '--delay', '120', 'ma'], { env });
    await sleep(1500);
    capture('addressBar', { left: 0, top: 0, width: 1120, height: INSET_BOXES.top.height });
  } finally {
    await dark.close();
  }
}

/** Every capture the frames show, by the screenshot it feeds, and `popupAlone`, the popup's own pixels for the marquee. */
async function captureAll(display: string, site: { port: number; spki: string }, scratch: string): Promise<Record<string, Capture>> {
  const captures: Record<string, Capture> = {};
  const capture: RecordCapture = (name, region) => {
    const file = path.join(scratch, `${name}.png`);
    captureScreen(display, file);
    captures[name] = { file, region };
  };
  await captureLightShots(display, site, capture, captures);
  await captureDarkShots(display, site, capture);
  return captures;
}

// Renders each piece's HTML at its size and writes it as a 24-bit PNG without alpha.
async function render(pieces: { file: string; width: number; height: number; html: string }[], scratch: string): Promise<void> {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    for (const piece of pieces) {
      const page = await browser.newPage({ viewport: { width: piece.width, height: piece.height } });
      await page.setContent(piece.html);
      await page.evaluate(() => document.fonts.ready);
      const rendered = path.join(scratch, `rendered-${piece.file}`);
      fs.writeFileSync(rendered, await page.screenshot());
      await page.close();
      execFileSync('magick', [rendered, '-alpha', 'off', `PNG24:${path.join(outDir, piece.file)}`]);
    }
  } finally {
    await browser.close();
  }
}

checkPrerequisites();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'urljumper-web-store-'));
let screen: { display: string; stop(): void } | undefined;
try {
  screen = startDisplay();
  const site = await startSite(scratch);
  let captures: Record<string, Capture>;
  try {
    captures = await captureAll(screen.display, site, scratch);
  } finally {
    await site.close();
  }
  fs.mkdirSync(outDir, { recursive: true });
  const shots = Object.entries(SCREENSHOTS).map(([name, shot]) => {
    const capture = captures[name];
    if (!capture) throw new Error(`no capture for ${name}`);
    return { file: shot.file, width: 1280, height: 800, html: screenshotHtml(shot, capture) };
  });
  await render(
    [
      ...shots,
      { file: 'promo-small.png', width: 440, height: 280, html: smallTileHtml(iconPath) },
      { file: 'promo-marquee.png', width: 1400, height: 560, html: marqueeHtml(iconPath, captures.popupAlone!) },
    ],
    scratch,
  );
  console.log(`${path.relative(root, outDir)}/: ${shots.length} screenshots and 2 promo tiles`);
} finally {
  screen?.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
