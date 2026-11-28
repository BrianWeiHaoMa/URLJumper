// Sample content, copy, and frame HTML for scripts/web-store-media.ts.
import fs from 'node:fs';

export const SITE_HOST = 'wiki.example.com';

export const SAMPLE_DOCUMENT = [
  '\\ Work',
  'mail              https://mail.google.com/',
  'cal               https://calendar.google.com/',
  'standup           https://meet.google.com/abc-defg-hij  \\ 9:30 every weekday',
  'handbook          https://wiki.example.com/handbook',
  'tickets           https://jira.example.com/browse/WEB',
  'dash              http://192.168.1.136:8083/            \\ the home server',
  '',
  '\\ Search: type the name, a space, then what to look for',
  'g                 https://www.google.com/search?q=%s',
  'yt                https://www.youtube.com/results?search_query=%s',
  'wiki              https://en.wikipedia.org/w/index.php?search=%s',
  'maps              https://www.google.com/maps/search/%s',
  '',
  '\\ Reading',
  'news              https://news.ycombinator.com/',
  'markets           https://finance.yahoo.com/',
  'mdn               https://developer.mozilla.org/',
  '',
].join('\n');

export const SITE_PAGES: Record<string, { title: string; heading: string }> = {
  '/handbook': { title: 'Team handbook', heading: 'Team handbook' },
  '/benefits': { title: 'Benefits enrollment · Team handbook', heading: 'Benefits enrollment' },
};

/** A region of a screen capture, in device pixels. */
export interface Region {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A box inside a rendered frame, in CSS pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type ScreenshotId = 'jump' | 'name' | 'argument' | 'document' | 'listDark' | 'addressBar';

export interface Screenshot {
  file: string;
  title: string;
  text: string;
  /** `side`: the caption at the left and the region at the right, full height; `top`: the caption above the region. */
  layout: 'side' | 'top';
  insetBackground: string;
}

export const SCREENSHOTS: Record<ScreenshotId, Screenshot> = {
  jump: {
    file: 'screenshot-1-jump.png',
    title: 'Type a name, press Enter, arrive.',
    text: 'Alt+N opens URLJumper on any page. Type part of a name, and Enter opens the match in a new tab; Shift+Enter opens it in this one.',
    layout: 'side',
    insetBackground: '#ffffff',
  },
  name: {
    file: 'screenshot-2-name-this-page.png',
    title: 'Name the page you are on.',
    text: 'Click + in the popup or right-click a page or link — or use suggested Alt+Shift+N (Chrome reserves it on Windows and Linux). Type a name, press Enter, and the line is in your document.',
    layout: 'side',
    insetBackground: '#ffffff',
  },
  argument: {
    file: 'screenshot-3-search-through-a-name.png',
    title: 'Search through a name.',
    text: 'Put %s in a URL, and what you type after the name goes there: “yt lo-fi beats” searches YouTube for lo-fi beats.',
    layout: 'side',
    insetBackground: '#ffffff',
  },
  document: {
    file: 'screenshot-4-your-document.png',
    title: 'Your mappings are one plain-text document.',
    text: 'Comment lines as headings, a note after a mapping, your own spacing: all kept. Edit it as text or line by line, and export it as a .txt file.',
    layout: 'top',
    insetBackground: '#ffffff',
  },
  listDark: {
    file: 'screenshot-5-list-view-dark.png',
    title: 'Edit line by line, in light or dark.',
    text: 'The List view shows the same document as rows under their headings: rename, delete, or move, each change saved at once with Undo.',
    layout: 'top',
    insetBackground: '#1a1a1f',
  },
  addressBar: {
    file: 'screenshot-6-address-bar.png',
    title: 'Or jump from the address bar.',
    text: 'Type uj, a space, and a name: Chrome suggests your mappings in the order the popup would, and Enter opens the top one.',
    layout: 'top',
    insetBackground: '#1a1a1f',
  },
};

export const TAGLINE = 'Type a name, press Enter, arrive.';

export const INSET_BOXES: Record<Screenshot['layout'], Box> = {
  side: { left: 456, top: 28, width: 800, height: 772 },
  top: { left: 80, top: 160, width: 1120, height: 640 },
};

/** A capture and the region of it a frame shows. */
export interface Capture {
  file: string;
  region: Region;
}

/** Uniformly fits `region` inside `box` without upscaling, top-aligned and horizontally centered. */
export function fitRegionInBox(region: Region, box: Box): { scale: number; offsetLeft: number; offsetTop: number } {
  const scale = Math.min(box.width / region.width, box.height / region.height, 1);
  const drawnWidth = region.width * scale;
  return {
    scale,
    offsetLeft: (box.width - drawnWidth) / 2,
    offsetTop: 0,
  };
}

/** Maps a device-pixel rectangle on the screen into final frame coordinates. */
export function mapScreenRectToFrame(rect: Region, region: Region, box: Box): Region {
  const { scale, offsetLeft, offsetTop } = fitRegionInBox(region, box);
  return {
    left: box.left + offsetLeft + (rect.left - region.left) * scale,
    top: box.top + offsetTop + (rect.top - region.top) * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

/** Throws when a screen-space element rectangle would be clipped by the source crop or final inset box. */
export function assertContainedInBox(label: string, rect: Region, region: Region, box: Box): void {
  const eps = 0.5;
  const regionRight = region.left + region.width;
  const regionBottom = region.top + region.height;
  if (
    rect.left < region.left - eps ||
    rect.top < region.top - eps ||
    rect.left + rect.width > regionRight + eps ||
    rect.top + rect.height > regionBottom + eps
  ) {
    throw new Error(
      `${label} is clipped by source crop: rect=${JSON.stringify(rect)} outside region=${JSON.stringify(region)}`,
    );
  }
  const mapped = mapScreenRectToFrame(rect, region, box);
  const boxRight = box.left + box.width;
  const boxBottom = box.top + box.height;
  if (
    mapped.left < box.left - eps ||
    mapped.top < box.top - eps ||
    mapped.left + mapped.width > boxRight + eps ||
    mapped.top + mapped.height > boxBottom + eps
  ) {
    throw new Error(
      `${label} is clipped by inset box: mapped=${JSON.stringify(mapped)} outside box=${JSON.stringify(box)}`,
    );
  }
}

// A page the popup can sit on: a plain internal wiki, tinted so the popup's own background stands off it, and
// narrow, so that what the popup shots show of it beside the popup is its card's edge and no cut text.
export function sitePage({ title, heading }: { title: string; heading: string }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
  html { overflow: hidden; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #f3f4f8; color: #1f2330; }
  header { background: #fff; border-bottom: 1px solid #e2e4ec; padding: 14px 48px; display: flex; gap: 28px; align-items: center; font-size: 14px; color: #5a6072; }
  header b { color: #1f2330; font-size: 16px; margin-right: 12px; }
  main { width: 280px; margin: 40px 48px; background: #fff; border: 1px solid #e2e4ec; border-radius: 10px; padding: 36px 44px; }
  h1 { font-size: 30px; margin: 0 0 8px; }
  .meta { font-size: 13px; color: #7a8092; margin-bottom: 22px; }
  p { font-size: 16px; line-height: 26px; color: #3b4152; margin: 0 0 16px; }
</style></head><body>
<header><b>Team handbook</b></header>
<main><h1>${heading}</h1><div class="meta">Updated last week · Maintained by People Ops</div>
<p>This handbook is the one place for how the team works: how we plan, review, ship, and look after each other. Every page is kept by the people who do the work it describes.</p>
<p>New here? Start with onboarding, then the engineering pages. Anything out of date is a pull request away.</p></main>
</body></html>`;
}

function dataUri(file: string): string {
  return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
}

// The brand surface every piece shares: the icon's indigo, deepened toward one corner.
const FRAME_STYLE = `
  html, body { margin: 0; }
  .frame { position: relative; overflow: hidden; background: linear-gradient(135deg, #2f3799 0%, #4b55d1 100%); color: #fff; font-family: Inter, system-ui, sans-serif; }
  h1 { margin: 0; font-weight: 700; letter-spacing: -0.015em; }
  p { margin: 0; opacity: 0.88; }
  .inset { position: absolute; overflow: hidden; border-radius: 12px; box-shadow: 0 24px 64px rgba(10, 12, 50, 0.45); }
  .inset img { position: absolute; display: block; }
`;

/** The region of a capture, fitted cleanly into an inset box with pixels outside `region` clipped. */
function insetHtml({ file, region }: Capture, box: Box, background: string): string {
  const size = fs.readFileSync(file);
  // The PNG's size, from its IHDR chunk.
  const width = size.readUInt32BE(16);
  const height = size.readUInt32BE(20);
  const { scale, offsetLeft, offsetTop } = fitRegionInBox(region, box);
  const clipWidth = (region.width * scale).toFixed(3);
  const clipHeight = (region.height * scale).toFixed(3);
  const imgWidth = (width * scale).toFixed(3);
  const imgHeight = (height * scale).toFixed(3);
  const imgLeft = (-region.left * scale).toFixed(3);
  const imgTop = (-region.top * scale).toFixed(3);
  return `<div class="inset" style="left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px; background: ${background}">
    <div style="position: absolute; overflow: hidden; left: ${offsetLeft.toFixed(3)}px; top: ${offsetTop.toFixed(3)}px; width: ${clipWidth}px; height: ${clipHeight}px">
      <img src="${dataUri(file)}" style="width: ${imgWidth}px; height: ${imgHeight}px; left: ${imgLeft}px; top: ${imgTop}px" alt="">
    </div></div>`;
}

export function screenshotHtml(shot: Screenshot, capture: Capture): string {
  const side = shot.layout === 'side';
  const caption = side
    ? `.caption { position: absolute; left: 72px; top: 72px; width: 336px; } h1 { font-size: 40px; line-height: 48px; } p { margin-top: 18px; font-size: 19px; line-height: 29px; }`
    : `.caption { position: absolute; left: 80px; top: 38px; width: 1120px; } h1 { font-size: 36px; line-height: 44px; } p { margin-top: 8px; font-size: 18px; line-height: 26px; max-width: 1000px; }`;
  const box = INSET_BOXES[shot.layout];
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FRAME_STYLE} .frame { width: 1280px; height: 800px; } ${caption}</style></head>
<body><div class="frame"><div class="caption"><h1>${shot.title}</h1><p>${shot.text}</p></div>${insetHtml(capture, box, shot.insetBackground)}</div></body></html>`;
}

export function smallTileHtml(iconPath: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FRAME_STYLE}
  .frame { width: 440px; height: 280px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
  img { width: 72px; height: 72px; border-radius: 16px; box-shadow: 0 10px 30px rgba(10, 12, 50, 0.4); }
  h1 { margin-top: 18px; font-size: 34px; line-height: 40px; }
  p { margin-top: 6px; font-size: 16px; line-height: 22px; }
</style></head><body><div class="frame">
  <img src="${dataUri(iconPath)}" alt=""><h1>URLJumper</h1><p>${TAGLINE}</p>
</div></body></html>`;
}

export function marqueeHtml(iconPath: string, popup: Capture): string {
  const { width, height } = popup.region;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${FRAME_STYLE}
  .frame { width: 1400px; height: 560px; }
  .text { position: absolute; left: 88px; top: 96px; width: 580px; }
  .brand { display: flex; align-items: center; gap: 20px; }
  .brand img { width: 64px; height: 64px; border-radius: 14px; box-shadow: 0 10px 30px rgba(10, 12, 50, 0.4); }
  h1 { font-size: 52px; line-height: 60px; }
  .tagline { margin-top: 24px; font-size: 28px; line-height: 36px; font-weight: 600; opacity: 1; }
  ul { margin: 20px 0 0; padding: 0; list-style: none; font-size: 18px; line-height: 30px; opacity: 0.9; }
  li + li { margin-top: 6px; }
</style></head><body><div class="frame">
  <div class="text">
    <div class="brand"><img src="${dataUri(iconPath)}" alt=""><h1>URLJumper</h1></div>
    <p class="tagline">${TAGLINE}</p>
    <ul>
      <li>Alt+N opens it on any page</li>
      <li>Your mappings in one plain-text document</li>
      <li>Name pages with + or right-click (suggested Alt+Shift+N; Chrome reserves it on Windows and Linux)</li>
    </ul>
  </div>
  ${insetHtml(popup, { left: 1400 - width - 80, top: Math.round((560 - height) / 2), width, height }, '#ffffff')}
</div></body></html>`;
}
