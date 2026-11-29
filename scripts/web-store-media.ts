// Draws the Chrome Web Store listing's media into web-store/: the screenshots (1280 by 800), the small promo
// tile (440 by 280), and the marquee promo tile (1400 by 560), each a 24-bit PNG without alpha or date:*
// metadata, as the store takes them. The screenshots are captures of the real thing: Chromium runs headed on
// an X virtual framebuffer this script starts, with dist/ loaded and a sample document stored, and ImageMagick
// captures the screen; each capture is then set in a captioned frame that headless Chromium renders, staged
// on the repository filesystem, and swapped into web-store/ atomically. Run `npm run build` first, then
// `node scripts/web-store-media.ts`, on Linux with Playwright's Chromium (README.md), Xvfb, xdotool,
// ImageMagick (`import` and `magick`), and openssl.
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
import { publishWebStoreMedia } from './web-store-publish.ts';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const outDir = path.join(root, 'web-store');
const iconPath = path.join(root, 'public', 'icons', 'icon128.png');

// Virtual screen in device pixels: tall enough for full-page TextView at 1.25x without scrolling or clipping.
const SCREEN = { width: 1280, height: 1120 };
// Chrome at this scale makes the popup's 13-pixel text legible in a screenshot the store shows smaller.
const SCALE = 1.25;

interface Launched {
  worker: Worker;
  tab: Page;
  openPopup(): Promise<Page>;
  closePopup(): Promise<void>;
  focusPage(): void;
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

async function until(check: () => boolean | Promise<boolean>, failure: string, timeoutMs = 10_000, intervalMs = 50): Promise<void> {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; ) {
    if (await check()) return;
    await sleep(intervalMs);
  }
  throw new Error(failure);
}

/** Waits for fonts and two animation frames so DOM state changes are painted to the Xvfb framebuffer. */
async function waitPainted(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))));
}

// Starts Xvfb on the first free display from :90 and returns its name and how to stop it.
function startDisplay(): { display: string; stop(): void } {
  let number = 90;
  while (fs.existsSync(`/tmp/.X${number}-lock`)) number += 1;
  const display = `:${number}`;
  const xvfb = spawn('Xvfb', [display, '-screen', '0', `${SCREEN.width}x${SCREEN.height}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
  const stop = () => {
    if (xvfb.exitCode === null) xvfb.kill('SIGTERM');
  };
  try {
    const ready = Date.now() + 10_000;
    while (spawnSync('xdotool', ['getdisplaygeometry'], { env: { ...process.env, DISPLAY: display }, stdio: 'ignore' }).status !== 0) {
      if (Date.now() > ready || xvfb.exitCode !== null) {
        throw new Error(`Xvfb did not come up on ${display}`);
      }
      spawnSync('sleep', ['0.1']);
    }
    return { display, stop };
  } catch (error) {
    stop();
    throw error;
  }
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
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => (server.off('error', reject), resolve()));
  });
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
  size: { width: number; height: number };
  dark: boolean;
  sitePort: number;
  spki: string;
}

async function launch({ display, size, dark, sitePort, spki }: LaunchOptions): Promise<Launched> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'urljumper-media-'));
  const env = { ...process.env, DISPLAY: display };
  const connections: Browser[] = [];
  let context: BrowserContext | undefined;
  const closeAll = async () => {
    for (const connection of connections) await connection.close().catch(() => {});
    if (context) await context.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    context = await chromium.launchPersistentContext(profile, {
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
    await until(() => worker.evaluate(async () => 'searchOrder' in (await chrome.storage.local.get('searchOrder'))), 'the install wrote no search order');
    await worker.evaluate((items) => chrome.storage.local.set(items), { mappings: SAMPLE_DOCUMENT, ...(dark ? { themePref: 'dark' } : {}) });
    const tab = context.pages()[0] ?? (await context.newPage());
    const openPopups = () => worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length);
    const portFile = path.join(profile, 'DevToolsActivePort');
    await until(() => fs.existsSync(portFile), 'Chrome wrote no debugging port');
    const debuggingPort = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const launchedContext = context;

    return {
      worker,
      tab,
      openPopup: () => openPopup(launchedContext, id, tab, debuggingPort, connections),
      closePopup: async () => {
        await until(async () => {
          if ((await openPopups()) === 0) return true;
          execFileSync('xdotool', ['key', 'Escape'], { env });
          return (await openPopups()) === 0;
        }, 'the popup did not close', 10_000, 150);
      },
      focusPage: () => {
        execFileSync('xdotool', ['mousemove', '12', String(size.height - 12), 'click', '1', 'mousemove', String(size.width - 2), String(size.height - 2)], { env });
      },
      toolbarHeight: async () => Math.round((await tab.evaluate(() => window.outerHeight - window.innerHeight)) * SCALE),
      close: closeAll,
    };
  } catch (error) {
    await closeAll();
    throw error;
  }
}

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
      await page.waitForFunction(() => document.hasFocus(), undefined, { polling: 20, timeout: 10_000 });
      return page;
    }
    throw new Error('the popup Chrome opened is not reachable over CDP');
  } finally {
    await cdp.detach();
  }
}

async function popupRegion(popup: Page): Promise<Region> {
  const [left, top, width, height] = await popup.evaluate(() => [window.screenX, window.screenY, window.outerWidth, window.outerHeight]);
  return { left: Math.round(left! * SCALE), top: Math.round(top! * SCALE), width: Math.round(width! * SCALE), height: Math.round(height! * SCALE) };
}

async function screenRect(page: Page, selector: string, origin: { left: number; top: number }): Promise<Region> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`element not visible for geometric check: ${selector}`);
  return { left: origin.left + box.x * SCALE, top: origin.top + box.y * SCALE, width: box.width * SCALE, height: box.height * SCALE };
}

function captureScreen(display: string, file: string): void {
  execFileSync('import', ['-display', display, '-window', 'root', file]);
}

function captureRegionPixels(display: string, region: Region): Buffer {
  const crop = `${region.width}x${region.height}+${region.left}+${region.top}`;
  return execFileSync('import', ['-display', display, '-window', 'root', '-crop', crop, '+repage', 'rgb:-'], { maxBuffer: 16 * 1024 * 1024 });
}

type RecordCapture = (name: string, region: Region) => void;

async function captureLightShots(
  display: string,
  site: { port: number; spki: string },
  capture: RecordCapture,
  captures: Record<string, Capture>,
): Promise<void> {
  const lightSize = { width: 1280, height: 1060 };
  const popupSide: Region = { left: lightSize.width - 800, top: 0, width: 800, height: INSET_BOXES.side.height };
  const light = await launch({ display, size: lightSize, dark: false, sitePort: site.port, spki: site.spki });
  try {
    await light.tab.goto(`https://${SITE_HOST}/handbook`);
    let popup = await light.openPopup();
    await popup.keyboard.type('ma', { delay: 40 });
    await popup.locator('[role="option"][aria-selected="true"] .row-name').waitFor({ state: 'visible' });
    await waitPainted(popup);
    capture('jump', popupSide);
    captures.popupAlone = { file: captures.jump!.file, region: await popupRegion(popup) };
    await light.closePopup();

    popup = await light.openPopup();
    await popup.keyboard.type('yt lo-fi beats', { delay: 40 });
    await popup.locator('[role="option"] .row-url', { hasText: 'lo-fi%20beats' }).waitFor({ state: 'visible' });
    await waitPainted(popup);
    capture('argument', popupSide);
    await light.closePopup();

    await light.tab.goto(`https://${SITE_HOST}/benefits`);
    popup = await light.openPopup();
    await popup.getByRole('button', { name: 'Name this page' }).click();
    await popup.getByRole('textbox', { name: 'Name' }).waitFor({ state: 'visible' });
    await popup.keyboard.type('benefits', { delay: 40 });
    await popup.locator('.preview-line', { hasText: 'benefits' }).waitFor({ state: 'visible' });
    await waitPainted(popup);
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

    // Full-page TextView: verify gutter, sample lines without overflow, and Save fit whole.
    await light.tab.goto(`chrome-extension://${new URL(light.worker.url()).host}/options.html#view=text`);
    light.focusPage();
    await light.tab.waitForFunction(() => {
      const area = document.querySelector<HTMLTextAreaElement>('.text-view-area');
      const gutter = document.querySelector<HTMLTextAreaElement>('.text-view-gutter');
      return Boolean(area && area.value.length > 0 && gutter && gutter.value.startsWith('1'));
    });
    await waitPainted(light.tab);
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
      ['screenshot-4 gutter', '.text-view-gutter'],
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
  const env = { ...process.env, DISPLAY: display };
  const darkSize = { width: 1280, height: 900 };
  const dark = await launch({ display, size: darkSize, dark: true, sitePort: site.port, spki: site.spki });
  try {
    await dark.tab.goto(`chrome-extension://${new URL(dark.worker.url()).host}/options.html#view=list`);
    dark.focusPage();
    await dark.tab.locator('.list-filter-bar').waitFor({ state: 'visible' });
    await dark.tab.locator('.list-row-mapping').first().waitFor({ state: 'visible' });
    await waitPainted(dark.tab);
    const toolbar = await dark.toolbarHeight();
    const listOverflow = await dark.tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (listOverflow > 0) throw new Error(`screenshot-5 ListView overflows horizontally by ${listOverflow}px`);
    const listRegion: Region = { left: 0, top: toolbar, width: darkSize.width, height: Math.round(darkSize.width * (INSET_BOXES.top.height / INSET_BOXES.top.width)) };
    for (const [label, sel] of [
      ['screenshot-5 Add mapping', 'button:has-text("Add mapping")'],
      ['screenshot-5 header', '.options-header'],
      ['screenshot-5 filter bar', '.list-filter-bar'],
      ['screenshot-5 first row', '.list-row-mapping'],
    ] as const) {
      assertContainedInBox(label, await screenRect(dark.tab, sel, { left: 0, top: toolbar }), listRegion, INSET_BOXES.top);
    }
    capture('listDark', listRegion);

    await dark.tab.goto(`https://${SITE_HOST}/handbook`);
    await waitPainted(dark.tab);
    dark.focusPage();
    const addressBarRegion: Region = { left: 0, top: 0, width: 1120, height: INSET_BOXES.top.height };
    const dropdownRegion: Region = { left: 0, top: toolbar, width: 1120, height: Math.max(200, INSET_BOXES.top.height - toolbar) };
    const beforeDropdown = captureRegionPixels(display, dropdownRegion);
    const beforeToolbar = captureRegionPixels(display, { left: 0, top: 0, width: 1120, height: toolbar });

    execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+l'], { env });
    await until(
      () => !captureRegionPixels(display, { left: 0, top: 0, width: 1120, height: toolbar }).equals(beforeToolbar),
      'Chrome address bar did not focus after Ctrl+L',
      5_000,
      50,
    );
    execFileSync('xdotool', ['type', '--delay', '120', 'uj ma'], { env });

    // Wait for the extension worker to compute and store the `ma` omnibox suggestions before checking pixels.
    await until(
      () =>
        dark.worker.evaluate(async () => {
          const { omnibox } = (await chrome.storage.local.get('omnibox')) as { omnibox?: { typed?: string; rows?: unknown[] } };
          return omnibox?.typed?.trim() === 'ma' && Array.isArray(omnibox.rows) && omnibox.rows.length > 0;
        }),
      'extension worker did not publish omnibox suggestions for "ma"',
    );

    // Wait for Chrome's native omnibox dropdown to paint below the toolbar and stabilize across two samples.
    let previousSample: Buffer | null = null;
    await until(
      () => {
        const current = captureRegionPixels(display, dropdownRegion);
        if (current.equals(beforeDropdown)) {
          previousSample = null;
          return false;
        }
        const stable = previousSample !== null && current.equals(previousSample);
        previousSample = current;
        return stable;
      },
      'Chrome omnibox dropdown did not paint and settle',
      10_000,
      150,
    );
    capture('addressBar', addressBarRegion);
  } finally {
    await dark.close();
  }
}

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

// Renders each piece's HTML at its size and writes a stripped 24-bit PNG without alpha into `stageDir`.
async function render(pieces: { file: string; width: number; height: number; html: string }[], scratch: string, stageDir: string): Promise<void> {
  const { DISPLAY: _display, ...headlessEnv } = process.env;
  const browser = await chromium.launch({ channel: 'chromium', headless: true, env: headlessEnv });
  try {
    for (const piece of pieces) {
      const page = await browser.newPage({ viewport: { width: piece.width, height: piece.height } });
      await page.setContent(piece.html);
      await page.evaluate(() => document.fonts.ready);
      const rendered = path.join(scratch, `rendered-${piece.file}`);
      fs.writeFileSync(rendered, await page.screenshot());
      await page.close();
      execFileSync('magick', [rendered, '-alpha', 'off', '-strip', `PNG24:${path.join(stageDir, piece.file)}`]);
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
  const shots = Object.entries(SCREENSHOTS).map(([name, shot]) => {
    const capture = captures[name];
    if (!capture) throw new Error(`no capture for ${name}`);
    return { file: shot.file, width: 1280, height: 800, html: screenshotHtml(shot, capture) };
  });
  const pieces = [
    ...shots,
    { file: 'promo-small.png', width: 440, height: 280, html: smallTileHtml(iconPath) },
    { file: 'promo-marquee.png', width: 1400, height: 560, html: marqueeHtml(iconPath, captures.popupAlone!) },
  ];
  await publishWebStoreMedia({
    outDir,
    expectedFiles: pieces.map((piece) => piece.file),
    writeAssets: (stageDir) => render(pieces, scratch, stageDir),
  });
  console.log(`${path.relative(root, outDir)}/: ${shots.length} screenshots and 2 promo tiles`);
} finally {
  screen?.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
