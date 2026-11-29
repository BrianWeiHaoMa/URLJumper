// Draws the extension's icons, public/icons/icon16.png, icon48.png, and icon128.png: an indigo rounded
// square holding a white arrow that jumps up and to the right. The PNGs change only through this script
// (`node scripts/icons.ts`), which renders pixel-snapped 16×16 geometry for icon16.png and the 24×24
// drawing for 48 and 128 in Playwright's Chromium.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const iconsDir = path.resolve(import.meta.dirname, '..', 'public', 'icons');

const drawing16 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <rect x="0.5" y="0.5" width="15" height="15" rx="3.5" fill="#4b55d1"/>
  <g fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5.5 10.5L11.5 4.5"/>
    <path d="M7.5 4.5h4v4"/>
    <circle cx="4.25" cy="11.75" r="1.25" fill="#fff" stroke="none"/>
  </g>
</svg>`;

const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect x="1" y="1" width="22" height="22" rx="6" fill="#4b55d1"/>
  <g fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" transform="translate(2.4 2.4) scale(.8)">
    <path d="M8 16L17 7"/><path d="M10 7h7v7"/><circle cx="6.6" cy="17.4" r="1.7" fill="#fff" stroke="none"/>
  </g>
</svg>`;

const { DISPLAY: _display, ...headlessEnv } = process.env;
const browser = await chromium.launch({ channel: 'chromium', headless: true, env: headlessEnv });
try {
  for (const size of [16, 48, 128]) {
    const svg = size === 16 ? drawing16 : drawing;
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>html, body { margin: 0 } svg { display: block; width: ${size}px; height: ${size}px }</style>${svg}`);
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), await page.screenshot({ omitBackground: true }));
    await page.close();
  }
} finally {
  await browser.close();
}
