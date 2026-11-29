// Visual finish and release hardening checks (F1, F2, F5-F8, G7, G32, L1, L2, R6-R8):
// uniform whole-pixel header control heights, square icon-only buttons, unified SVG icon strokes,
// crisp pixel-snapped 16x16 toolbar icon, pre-replace release zip allowlist and duplicate rejection,
// dynamic manifest version reading, hardened CI/release workflows, and atomic Web Store media staging.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { buildReleaseZip, validatePackagePaths } from '../scripts/release-zip.ts';
import { validateRelease } from '../scripts/validate-release.ts';
import { publishWebStoreMedia } from '../scripts/web-store-publish.ts';
import {
  checkAccessibilityInBothSchemes,
  checkFitAndAccessibility,
  distDir,
  expect,
  manifestVersion,
  popupOnNewPage,
  test,
} from './extension.ts';

const root = path.resolve(import.meta.dirname, '..');

/** Decodes an 8-bit RGBA PNG without external tools (supporting standard PNG filters 0-4). */
function decodeRgbaPng(filePath: string): { width: number; height: number; pixels: Uint8Array } {
  const bytes = fs.readFileSync(filePath);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const bitDepth = bytes.readUInt8(24);
  const colorType = bytes.readUInt8(25);
  expect(bitDepth, '8-bit PNG').toBe(8);
  expect(colorType, 'RGBA PNG').toBe(6);

  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idatChunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  const raw = inflateSync(Buffer.concat(idatChunks));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? pixels[rowOut + x - bpp]! : 0;
      const b = y > 0 ? pixels[rowOut - stride + x]! : 0;
      const c = x >= bpp && y > 0 ? pixels[rowOut - stride + x - bpp]! : 0;
      let recon = raw[rowIn + x]!;
      if (filter === 1) recon += a;
      else if (filter === 2) recon += b;
      else if (filter === 3) recon += Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        recon += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[rowOut + x] = recon & 0xff;
    }
  }
  return { width, height, pixels };
}

async function measureControls(page: import('@playwright/test').Page, containerSelector: string) {
  return page.evaluate((sel) => {
    const container = document.querySelector(sel);
    if (!container) return null;
    const controls = [...container.querySelectorAll<HTMLElement>('input, button')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return controls.map((el) => {
      const r = el.getBoundingClientRect();
      const iconOnly = el.classList.contains('icon-button') && !el.classList.contains('icon-button-labeled');
      return {
        tag: el.tagName.toLowerCase(),
        label: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '',
        width: r.width,
        height: r.height,
        iconOnly,
      };
    });
  }, containerSelector);
}

function assertUniformWholePixelHeader(
  name: string,
  controls: { tag: string; label: string; width: number; height: number; iconOnly: boolean }[] | null,
  expectedHeight: number,
  scale = 1,
) {
  expect(controls, `${name} controls present`).not.toBeNull();
  expect(controls!.length, `${name} has controls`).toBeGreaterThan(0);
  const firstHeight = controls![0]!.height;
  for (const c of controls!) {
    const deviceHeight = c.height * scale;
    expect(Math.abs(deviceHeight - Math.round(deviceHeight)), `${name} ${c.label} height ${c.height} is whole device pixels at ${scale}x`).toBeLessThan(0.01);
    expect(c.height, `${name} ${c.label} matches sibling height`).toBeCloseTo(firstHeight, 2);
    if (scale === 1) {
      expect(c.height, `${name} ${c.label} height at 100%`).toBe(expectedHeight);
    }
    if (c.iconOnly) {
      expect(c.width, `${name} ${c.label} icon-only button is square`).toBeCloseTo(c.height, 2);
    }
  }
}

test.describe('visual finish: uniform header heights, SVG strokes, and 16x16 icon', () => {
  for (const scale of [1, 1.25]) {
    test.describe(`at ${Math.round(scale * 100)}% displayScale`, () => {
      test.use({ displayScale: scale });

      test('popup search, form, and settings headers keep uniform whole-pixel heights and 46px row/pencil parity', async ({ extension, site }) => {
        await extension.seedStorage({ mappings: 'mail https://mail.example/\ndocs https://docs.example/\n' });
        const { popup } = await popupOnNewPage(extension, site);
        await expect(popup.getByRole('option')).toHaveCount(2);

        assertUniformWholePixelHeader('.search-bar', await measureControls(popup, '.search-bar'), 34, scale);
        const rowParity = await popup.evaluate(() => {
          const rows = [...document.querySelectorAll<HTMLElement>('.row')].map((el) => el.getBoundingClientRect().height);
          const pencils = [...document.querySelectorAll<HTMLElement>('.row-pencil-slot')].map((el) => el.getBoundingClientRect().height);
          return { rows, pencils };
        });
        expect(rowParity.rows).toEqual([46, 46]);
        expect(rowParity.pencils).toEqual([46, 46]);
        await checkFitAndAccessibility(popup);

        // Name form header
        await popup.getByRole('button', { name: 'Name this page' }).click();
        await expect(popup.locator('.form-header')).toBeVisible();
        assertUniformWholePixelHeader('.form-header', await measureControls(popup, '.form-header'), 32, scale);
        await checkFitAndAccessibility(popup);
        await popup.getByRole('button', { name: 'Back' }).click();

        // Settings bar across Preferences, List, and Text
        await popup.getByRole('button', { name: 'Settings' }).click();
        await expect(popup.locator('.settings-bar')).toBeVisible();
        assertUniformWholePixelHeader('.settings-bar', await measureControls(popup, '.settings-bar'), 28, scale);
        await checkFitAndAccessibility(popup);

        await popup.getByRole('button', { name: 'List' }).click();
        assertUniformWholePixelHeader('.settings-bar', await measureControls(popup, '.settings-bar'), 28, scale);
        await checkFitAndAccessibility(popup);

        await popup.getByRole('button', { name: 'Text' }).click();
        assertUniformWholePixelHeader('.settings-bar', await measureControls(popup, '.settings-bar'), 28, scale);
        await checkFitAndAccessibility(popup);
        await popup.close();
      });
    });
  }

  test('options-bar controls share 30px whole-pixel height and inline SVG icons share unified outline stroke weight', async ({ extension, site }) => {
    await extension.seedStorage({ mappings: 'mail https://mail.example/\ndocs https://docs.example/\n' });
    const options = await extension.context.newPage();
    await options.goto(extension.url('options.html#view=list'));
    await expect(options.locator('.options-bar')).toBeVisible();
    assertUniformWholePixelHeader('.options-bar (List)', await measureControls(options, '.options-bar'), 30);
    await checkAccessibilityInBothSchemes(options);

    // Open an inline row editor in List to verify Copy and Move arrow icons too.
    await options.locator('.list-row-mapping .pencil').first().click();
    const listEditorStrokes = await options.evaluate(() =>
      [...document.querySelectorAll('.row-editor svg path, .row-editor svg circle')].map((el) => Number(el.getAttribute('stroke-width'))),
    );
    expect(listEditorStrokes.length).toBeGreaterThan(0);
    for (const width of listEditorStrokes) {
      expect(width).toBeCloseTo(1.65, 2);
    }

    await options.getByRole('button', { name: 'Text' }).click();
    assertUniformWholePixelHeader('.options-bar (Text)', await measureControls(options, '.options-bar'), 30);
    await checkAccessibilityInBothSchemes(options);

    // Check inline SVG stroke consistency in popup Search and Settings headers.
    const { popup } = await popupOnNewPage(extension, site);
    await expect(popup.getByRole('option')).toHaveCount(2);
    const searchIcons = await popup.evaluate(() => {
      const svgs = [...document.querySelectorAll('svg')];
      const rects = [...document.querySelectorAll('.settings-gear svg rect')].length;
      const strokes = svgs.flatMap((svg) => [...svg.querySelectorAll('path, circle')].map((el) => Number(el.getAttribute('stroke-width'))));
      return { rects, strokes };
    });
    expect(searchIcons.rects, 'SettingsGear uses outline geometry, not solid rect teeth').toBe(0);
    expect(searchIcons.strokes.length).toBeGreaterThan(0);
    for (const width of searchIcons.strokes) {
      expect(width).toBeCloseTo(1.65, 2);
    }

    await popup.getByRole('button', { name: 'Settings' }).click();
    await popup.getByRole('button', { name: 'Text' }).click();
    const textIcons = await popup.evaluate(() =>
      [...document.querySelectorAll('header svg path, header svg circle')].map((el) => Number(el.getAttribute('stroke-width'))),
    );
    expect(textIcons.length).toBeGreaterThan(0);
    for (const width of textIcons) {
      expect(width).toBeCloseTo(1.65, 2);
    }
    await popup.close();
    await options.close();
  });

  test('public/icons/icon16.png renders a crisp unbroken white diagonal arrow shaft', () => {
    const { width, height, pixels } = decodeRgbaPng(path.join(root, 'public', 'icons', 'icon16.png'));
    expect({ width, height }).toEqual({ width: 16, height: 16 });
    const shaftCoords: [number, number][] = [
      [5, 10],
      [6, 9],
      [7, 8],
      [8, 7],
      [9, 6],
      [10, 5],
      [11, 4],
    ];
    for (const [x, y] of shaftCoords) {
      const idx = (y * width + x) * 4;
      expect([pixels[idx], pixels[idx + 1], pixels[idx + 2], pixels[idx + 3]], `pixel (${x},${y}) is solid white`).toEqual([255, 255, 255, 255]);
    }
  });
});

test.describe('release hardening: zip allowlist, dynamic version, workflows, and atomic media', () => {
  test('scripts/release-zip.ts rejects stray files before replacing URLJumper.zip and cleans up temp files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urljumper-zip-test-'));
    try {
      const fakeDist = path.join(tmp, 'dist');
      const fakeRelease = path.join(tmp, 'release');
      fs.cpSync(distDir, fakeDist, { recursive: true });
      fs.mkdirSync(fakeRelease, { recursive: true });
      const targetZip = path.join(fakeRelease, 'URLJumper.zip');
      const priorBytes = Buffer.from('prior-good-release-zip-bytes');
      fs.writeFileSync(targetZip, priorBytes);

      // Add a stray file in dist/ and verify buildReleaseZip rejects it without touching prior URLJumper.zip.
      const stray = path.join(fakeDist, 'stray-debug.txt');
      fs.writeFileSync(stray, 'oops');
      expect(() => buildReleaseZip({ distDir: fakeDist, releaseDir: fakeRelease, zipPath: targetZip })).toThrow(/unexpected files/i);
      expect(fs.readFileSync(targetZip).equals(priorBytes), 'existing URLJumper.zip stays byte-identical').toBe(true);
      expect(fs.readdirSync(fakeRelease).filter((f) => f.endsWith('.partial'))).toEqual([]);
      fs.rmSync(stray);

      // Backslash in a POSIX filename under assets/ is also rejected before replacing URLJumper.zip.
      const backslashFile = path.join(fakeDist, 'assets', 'misc\\scratch.js');
      fs.writeFileSync(backslashFile, 'console.log(1);');
      expect(() => buildReleaseZip({ distDir: fakeDist, releaseDir: fakeRelease, zipPath: targetZip })).toThrow(/unexpected files/i);
      expect(fs.readFileSync(targetZip).equals(priorBytes), 'existing URLJumper.zip stays byte-identical on backslash asset').toBe(true);
      fs.rmSync(backslashFile);

      // Force a rename failure (directory at target path) to exercise the .partial catch-block cleanup.
      const dirTarget = path.join(fakeRelease, 'dir-as-zip');
      fs.mkdirSync(dirTarget);
      expect(() => buildReleaseZip({ distDir: fakeDist, releaseDir: fakeRelease, zipPath: dirTarget })).toThrow();
      expect(fs.readdirSync(fakeRelease).filter((f) => f.endsWith('.partial'))).toEqual([]);
      fs.rmSync(dirTarget, { recursive: true, force: true });

      // Removing the stray file lets packaging succeed with zero leftover .partial files.
      const result = buildReleaseZip({ distDir: fakeDist, releaseDir: fakeRelease, zipPath: targetZip });
      expect(result.fileCount).toBeGreaterThan(0);
      expect(fs.readdirSync(fakeRelease).filter((f) => f.endsWith('.partial'))).toEqual([]);
      expect(fs.statSync(targetZip).size).toBeGreaterThan(priorBytes.length);

      expect(() => validatePackagePaths(['manifest.json', 'assets/app.js.map'])).toThrow(/unexpected files/i);
      expect(() => validatePackagePaths(['manifest.json', 'manifest.json'])).toThrow(/duplicate package entries/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('version E2E specs read manifest.config.ts dynamically and RELEASING.md stages named paths with --notes-file', () => {
    const currentVersion = manifestVersion();
    expect(currentVersion).toMatch(/^\d+(?:\.\d+){0,3}$/);
    for (const spec of ['e2e/release-zip.spec.ts', 'e2e/service-worker.spec.ts', 'e2e/upgrade-from-1x.spec.ts']) {
      const source = fs.readFileSync(path.join(root, spec), 'utf8');
      expect(source, `${spec} uses manifestVersion()`).toContain('manifestVersion()');
      expect(source, `${spec} does not hardcode current version literal`).not.toContain(`'${currentVersion}'`);
    }

    const releasing = fs.readFileSync(path.join(root, 'RELEASING.md'), 'utf8');
    expect(releasing).not.toMatch(/git add -A/);
    expect(releasing).toContain('git add manifest.config.ts CHANGELOG.md web-store/');
    expect(releasing).toContain('--notes-file');
  });

  test('ci.yml and release.yml enforce pull_request, read-only checks, tag-gated publish, SHA pins, and early changelog validation', () => {
    const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
    const release = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');

    for (const [name, content] of [
      ['ci.yml', ci],
      ['release.yml', release],
    ] as const) {
      expect(content, `${name} triggers on pull_request`).toMatch(/^\s*pull_request:/m);
      expect(content, `${name} sets top-level contents: read`).toMatch(/^permissions:\n\s+contents:\s*read/m);
      const usesLines = [...content.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]!);
      expect(usesLines.length, `${name} has pinned actions`).toBeGreaterThan(0);
      for (const action of usesLines) {
        expect(action, `${name} pins ${action} to a 40-hex commit SHA`).toMatch(/@[0-9a-f]{40}$/);
      }
    }

    expect(release).toMatch(/publish:\n[\s\S]*?needs:\s*check[\s\S]*?if:\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)/);
    expect(release).toMatch(/publish:[\s\S]*?permissions:\n\s+contents:\s*write/);
    expect(release).toMatch(/publish:[\s\S]*?GH_REPO:\s*\$\{\{\s*github\.repository\s*\}\}/);
    expect(release.indexOf('scripts/validate-release.ts')).toBeLessThan(release.indexOf('npm ci'));

    // Exercise scripts/validate-release.ts directly across valid, wrong-tag, duplicate, fenced, and blank-notes cases.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'urljumper-release-val-'));
    try {
      const notesOut = path.join(tmp, 'release-notes.md');
      const ok = validateRelease({
        tag: `v${manifestVersion()}`,
        notesOutPath: notesOut,
        distManifestPath: path.join(distDir, 'manifest.json'),
      });
      expect(ok.version).toBe(manifestVersion());
      expect(fs.readFileSync(notesOut, 'utf8').trim().length).toBeGreaterThan(0);

      expect(() => validateRelease({ tag: 'v9.9.9' })).toThrow(/manifest\.config\.ts has version/i);

      const dupChangelog = path.join(tmp, 'dup.md');
      fs.writeFileSync(dupChangelog, `# Changelog\n\n## ${manifestVersion()} — 2026-11-06\n- One\n\n   ## ${manifestVersion()} — 2026-11-07\n- Two\n`);
      expect(() => validateRelease({ tag: `v${manifestVersion()}`, changelogPath: dupChangelog })).toThrow(/2 sections/i);

      const fencedChangelog = path.join(tmp, 'fenced.md');
      fs.writeFileSync(fencedChangelog, `# Changelog\n\n\`\`\`md\n## ${manifestVersion()} — example\n- Not real\n\`\`\`\n`);
      expect(() => validateRelease({ tag: `v${manifestVersion()}`, changelogPath: fencedChangelog })).toThrow(/has no section/i);

      const blankChangelog = path.join(tmp, 'blank.md');
      fs.writeFileSync(blankChangelog, `# Changelog\n\n## ${manifestVersion()} — 2026-11-06\n   \n\n## 2.3.0 — 2026-10-27\n- Older\n`);
      expect(() => validateRelease({ tag: `v${manifestVersion()}`, changelogPath: blankChangelog })).toThrow(/is blank/i);

      const missingChangelog = path.join(tmp, 'missing.md');
      fs.writeFileSync(missingChangelog, `# Changelog\n\n## 2.3.0 — 2026-10-27\n- Older\n`);
      expect(() => validateRelease({ tag: `v${manifestVersion()}`, changelogPath: missingChangelog })).toThrow(/has no section/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('publishWebStoreMedia preserves all 8 PNGs, listing.md, and directory permissions on failures and swap', async () => {
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'urljumper-media-stage-'));
    try {
      const outDir = path.join(sandbox, 'web-store');
      fs.cpSync(path.join(root, 'web-store'), outDir, { recursive: true });
      fs.chmodSync(outDir, 0o755);
      const expectedFiles = fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).sort();
      expect(expectedFiles).toHaveLength(8);

      const snapshot = () =>
        Object.fromEntries(fs.readdirSync(outDir).sort().map((f) => [f, fs.readFileSync(path.join(outDir, f))]));
      const before = snapshot();

      // 1. Mid-run failure after writing only 3 of 8 assets.
      await expect(
        publishWebStoreMedia({
          outDir,
          expectedFiles,
          writeAssets(stageDir) {
            for (const file of expectedFiles.slice(0, 3)) {
              fs.writeFileSync(path.join(stageDir, file), Buffer.from('partial-new-image'));
            }
            throw new Error('simulated mid-run crash');
          },
        }),
      ).rejects.toThrow(/simulated mid-run crash/);
      expect(snapshot()).toEqual(before);
      expect(fs.readdirSync(sandbox).filter((f) => f.startsWith('.web-store-stage-'))).toEqual([]);

      // 2. Pre-swap failure after all 8 assets were written to the staging dir.
      await expect(
        publishWebStoreMedia({
          outDir,
          expectedFiles,
          writeAssets(stageDir) {
            for (const file of expectedFiles) {
              fs.writeFileSync(path.join(stageDir, file), Buffer.from(`new-${file}`));
            }
          },
          beforeSwap() {
            throw new Error('simulated publish-step failure');
          },
        }),
      ).rejects.toThrow(/simulated publish-step failure/);
      expect(snapshot()).toEqual(before);
      expect(fs.readdirSync(sandbox).filter((f) => f.startsWith('.web-store-stage-'))).toEqual([]);

      // 3. Successful atomic swap updates all 8 PNGs while preserving listing.md and 0755 permissions.
      await publishWebStoreMedia({
        outDir,
        expectedFiles,
        writeAssets(stageDir) {
          for (const file of expectedFiles) {
            fs.writeFileSync(path.join(stageDir, file), Buffer.from(`swapped-${file}`));
          }
        },
      });
      const after = snapshot();
      expect(after['listing.md']?.equals(before['listing.md']!)).toBe(true);
      expect(fs.statSync(outDir).mode & 0o777).toBe(0o755);
      for (const file of expectedFiles) {
        expect(after[file]?.toString('utf8')).toBe(`swapped-${file}`);
        expect(fs.statSync(path.join(outDir, file)).mode & 0o777).toBe(0o644);
      }
      expect(fs.readdirSync(sandbox).filter((f) => f.startsWith('.web-store-stage-'))).toEqual([]);
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
