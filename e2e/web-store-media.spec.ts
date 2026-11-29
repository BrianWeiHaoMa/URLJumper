import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertContainedInBox,
  INSET_BOXES,
  marqueeHtml,
  SAMPLE_DOCUMENT,
  SCREENSHOTS,
  type Region,
} from '../scripts/web-store-media-frames.ts';
import { checkFit, expect, test } from './extension.ts';

const root = path.resolve(import.meta.dirname, '..');
const webStoreDir = path.join(root, 'web-store');
const iconPath = path.join(root, 'public', 'icons', 'icon128.png');

const EXPECTED_MEDIA: { file: string; width: number; height: number }[] = [
  { file: 'screenshot-1-jump.png', width: 1280, height: 800 },
  { file: 'screenshot-2-name-this-page.png', width: 1280, height: 800 },
  { file: 'screenshot-3-search-through-a-name.png', width: 1280, height: 800 },
  { file: 'screenshot-4-your-document.png', width: 1280, height: 800 },
  { file: 'screenshot-5-list-view-dark.png', width: 1280, height: 800 },
  { file: 'screenshot-6-address-bar.png', width: 1280, height: 800 },
  { file: 'promo-small.png', width: 440, height: 280 },
  { file: 'promo-marquee.png', width: 1400, height: 560 },
];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngHeader(filePath: string): {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  hasTrns: boolean;
  hasIdat: boolean;
  hasIendAtEof: boolean;
  dateMetadataChunks: string[];
} {
  const bytes = fs.readFileSync(filePath);
  expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE), `${path.basename(filePath)} PNG signature`).toBe(true);
  expect(bytes.subarray(12, 16).toString('ascii'), `${path.basename(filePath)} IHDR chunk`).toBe('IHDR');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const bitDepth = bytes.readUInt8(24);
  const colorType = bytes.readUInt8(25);

  let hasTrns = false;
  let hasIdat = false;
  let hasIendAtEof = false;
  const dateMetadataChunks: string[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    if (offset + 12 + length > bytes.length) break;
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'tRNS') hasTrns = true;
    if (type === 'IDAT' && length > 0) hasIdat = true;
    if (type === 'tIME') dateMetadataChunks.push('tIME');
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const nul = data.indexOf(0);
      const keyword = (nul >= 0 ? data.subarray(0, nul) : data).toString('latin1');
      if (/^date:/i.test(keyword)) dateMetadataChunks.push(`${type}:${keyword}`);
    }
    offset += 12 + length;
    if (type === 'IEND') {
      hasIendAtEof = length === 0 && offset === bytes.length;
      break;
    }
  }
  return { width, height, bitDepth, colorType, hasTrns, hasIdat, hasIendAtEof, dateMetadataChunks };
}

function pasteableDescription(listingMarkdown: string): string {
  const match = listingMarkdown.match(/```\n([\s\S]*?)\n```/);
  if (!match) throw new Error('web-store/listing.md is missing its fenced store description block');
  return match[1]!;
}

test.describe('Chrome Web Store media and listing', () => {
  test('all 8 web-store PNGs exist with exact store dimensions and complete 24-bit non-alpha RGB data', () => {
    const hashes = new Set<string>();
    for (const expected of EXPECTED_MEDIA) {
      const filePath = path.join(webStoreDir, expected.file);
      expect(fs.existsSync(filePath), `${expected.file} exists`).toBe(true);
      const header = readPngHeader(filePath);
      expect(header, `${expected.file} PNG header`).toEqual({
        width: expected.width,
        height: expected.height,
        bitDepth: 8,
        colorType: 2,
        hasTrns: false,
        hasIdat: true,
        hasIendAtEof: true,
        dateMetadataChunks: [],
      });
      hashes.add(createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'));
    }
    expect(hashes.size, 'all 8 web-store PNGs are distinct images').toBe(EXPECTED_MEDIA.length);
  });

  test('screenshot-2 and promo-marquee copy lead with + and right-click and state Chrome reserves Alt+Shift+N on Windows and Linux', () => {
    const nameCopy = SCREENSHOTS.name.text;
    expect(nameCopy).toMatch(/\+/);
    expect(nameCopy).toMatch(/right-click/i);
    expect(nameCopy).toMatch(/suggested\s+Alt\+Shift\+N/i);
    expect(nameCopy).toMatch(/Chrome reserves it on Windows and Linux/i);
    expect(nameCopy.indexOf('+')).toBeLessThan(nameCopy.indexOf('Alt+Shift+N'));
    expect(nameCopy.toLowerCase().indexOf('right-click')).toBeLessThan(nameCopy.indexOf('Alt+Shift+N'));

    const marquee = marqueeHtml(iconPath, {
      file: path.join(webStoreDir, 'screenshot-1-jump.png'),
      region: { left: 0, top: 0, width: 575, height: 390 },
    });
    expect(marquee).toMatch(/\+.*right-click.*suggested\s+Alt\+Shift\+N.*Chrome reserves it on Windows and Linux/i);
  });

  test('inset containment check accepts whole elements and rejects elements clipped vertically or horizontally by the source crop', () => {
    const region: Region = { left: 0, top: 0, width: 800, height: 860 };
    expect(() =>
      assertContainedInBox('whole footer', { left: 100, top: 780, width: 500, height: 40 }, region, INSET_BOXES.side),
    ).not.toThrow();
    expect(() =>
      assertContainedInBox('clipped footer', { left: 100, top: 840, width: 500, height: 40 }, region, INSET_BOXES.side),
    ).toThrow(/clipped by source crop/i);
    // When height scaling introduces horizontal inset padding, an element extending past region.width is still clipped.
    expect(() =>
      assertContainedInBox('clipped horizontally', { left: 720, top: 100, width: 100, height: 40 }, region, INSET_BOXES.side),
    ).toThrow(/clipped by source crop/i);
  });

  test('web-store/listing.md and README.md accurately state Chrome 127, shortcuts, and product behavior', () => {
    const listing = fs.readFileSync(path.join(webStoreDir, 'listing.md'), 'utf8');
    const description = pasteableDescription(listing);
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

    expect(description).toContain('Chrome 127 or later');
    expect(readme).toContain('Chrome 127 or later');

    expect(description).toMatch(/\+ button beside Settings/i);
    expect(description).toMatch(/suggested\s+Alt\+Shift\+N/i);
    expect(description).toMatch(/Chrome reserves Alt\+Shift\+N on Windows and Linux/i);
    expect(description).toMatch(/Where Chrome itself or another program already uses a key/i);

    expect(description).toContain('Load example mappings');
    expect(description).toContain('Open in tab');
    expect(description).toContain('Popup settings open on');
    expect(description).toMatch(/nonblank text matches nothing.*default search engine/i);
    expect(description).toMatch(/Import….*UTF-8.*unsaved draft.*Save/i);
    expect(description).toMatch(/Export….*stored UTF-8 document unchanged.*URLJumperMappings\.txt/i);
  });

  test('built extension keeps screenshot-2 NameForm, screenshot-4 TextView, and screenshot-5 dark ListView unclipped', async ({
    extension,
    site,
  }) => {
    await extension.seedStorage({ mappings: SAMPLE_DOCUMENT });

    // Screenshot 2: NameForm Save, Cancel, and footer fit whole inside the popup viewport.
    const page = await extension.context.newPage();
    await page.goto(site.pageUrl('Benefits enrollment · Team handbook'));
    const popup = await extension.clickToolbarButton(page);
    await popup.getByRole('button', { name: 'Name this page' }).click();
    await popup.getByRole('textbox', { name: 'Name' }).fill('benefits');
    // Headless Chromium caps popup height at ~510px while real Chrome allows 600px (S6): check fit here
    // and verify the unclipped content height (including Save, Cancel, and footer) fits within 600px.
    await checkFit(popup);
    const nameFit = await popup.evaluate(() => {
      const save = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save');
      const cancel = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cancel');
      const footer = document.querySelector('.footer');
      const view = document.querySelector('.view');
      const header = document.querySelector('.name-form-header, .popup-header, header');
      if (!save || !cancel || !footer || !view) return { ok: false, reason: 'missing controls' };
      const fullHeight =
        (header ? header.getBoundingClientRect().height : 0) +
        view.scrollHeight +
        footer.getBoundingClientRect().height;
      return {
        ok: fullHeight <= 600 && save.getBoundingClientRect().height > 0 && cancel.getBoundingClientRect().height > 0,
        reason: `fullHeight=${Math.round(fullHeight)} (limit 600)`,
      };
    });
    expect(nameFit.ok, nameFit.reason).toBe(true);
    await popup.close();

    // Screenshot 4: TextView shows sample lines/notes without horizontal/vertical clipping, labeled Import…/Export…, and Save.
    const options = await extension.context.newPage();
    await options.setViewportSize({ width: 1024, height: 860 });
    await options.goto(`chrome-extension://${extension.id}/options.html#view=text`);
    await expect(options.getByRole('button', { name: 'Import…' })).toBeVisible();
    await expect(options.getByRole('button', { name: 'Export…' })).toBeVisible();
    await expect(options.getByRole('button', { name: 'Save' })).toBeVisible();
    const textFit = await options.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>('.text-view-area');
      const save = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save');
      if (!area || !save) return { ok: false, reason: 'missing textarea or Save' };
      const r = save.getBoundingClientRect();
      return {
        ok: area.scrollWidth <= area.clientWidth && area.scrollHeight <= area.clientHeight && r.bottom <= window.innerHeight,
        reason: `scrollX=${area.scrollWidth}/${area.clientWidth} scrollY=${area.scrollHeight}/${area.clientHeight} saveBottom=${r.bottom}/${window.innerHeight}`,
      };
    });
    expect(textFit.ok, textFit.reason).toBe(true);

    // Screenshot 5: widened dark ListView fits without horizontal overflow and shows labeled Add mapping.
    await extension.worker.evaluate(() => chrome.storage.local.set({ themePref: 'dark' }));
    await options.goto(`chrome-extension://${extension.id}/options.html#view=list`);
    await expect(options.getByRole('button', { name: 'Add mapping' })).toBeVisible();
    const listFit = await options.evaluate(() => {
      const pageEl = document.querySelector('.options-page');
      if (!pageEl) return { ok: false, reason: 'missing .options-page' };
      const width = pageEl.getBoundingClientRect().width;
      const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return { ok: width >= 900 && overflow <= 0, reason: `width=${width} overflow=${overflow}` };
    });
    expect(listFit.ok, listFit.reason).toBe(true);
    await options.close();
    await page.close();
  });
});
