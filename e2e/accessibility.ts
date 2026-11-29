// The accessibility pass (G32) every popup state runs, through e2e/extension.ts: axe-core's WCAG 2 A and AA
// rules for names and contrast, with 4.5:1 asked of all text, listbox active-descendant checks for both
// combobox-owned and focusable listboxes, forward Tab and reverse Shift+Tab walks with a multi-pixel visible
// focus threshold, scheme-switching across light and dark even when `themePref` is stored, and live-region /
// focus-transition helpers.
import { expect, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';

/** Text needs this contrast against its rendered background, at any size (G32). */
const TEXT_CONTRAST = 4.5;
/** Minimum distinct pixels that must change between focused and unfocused captures to count as visible focus. */
const MIN_FOCUS_PIXELS = 12;
/** Minimum per-pixel Manhattan RGB(A) delta for a pixel to count as visibly changed. */
const MIN_PIXEL_DELTA = 24;
const axeSource = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/**
 * The accessibility pass on the state `page` shows now (G32): fails on an interactive element without an
 * accessible name, on text below 4.5:1 against its rendered background, on broken combobox or focusable-listbox
 * `aria-activedescendant` wiring, and on a focusable control that Tab or Shift+Tab never reaches or whose
 * keyboard focus does not visibly change it.
 */
export async function checkAccessibility(page: Page): Promise<void> {
  const problems = [...(await axeProblems(page)), ...(await listboxProblems(page)), ...(await focusProblems(page))];
  if (problems.length > 0) throw new Error(`accessibility problems:\n${problems.join('\n')}`);
}

/**
 * `checkAccessibility` in both rendered light and dark themes, even when `themePref` is stored (which pins
 * `:root[data-theme]`). Always restores `data-theme` and media emulation in `finally`.
 */
export async function checkAccessibilityInBothSchemes(page: Page): Promise<void> {
  const originalTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  try {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.evaluate((scheme) => {
        document.documentElement.dataset.theme = scheme;
      }, colorScheme);
      const rendered = await page.evaluate(() => {
        const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number) as [number, number, number];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? 'dark' : 'light';
      });
      if (rendered !== colorScheme) throw new Error(`accessibility problems:\nscheme did not switch to ${colorScheme} (rendered ${rendered})`);
      await checkAccessibility(page);
    }
  } finally {
    await page
      .evaluate((theme) => {
        if (theme === null) delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme = theme;
      }, originalTheme)
      .catch(() => undefined);
    await page.emulateMedia({ colorScheme: null }).catch(() => undefined);
  }
}

async function axeProblems(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axeSource);
  return page.evaluate(async (needed) => {
    interface Node {
      target: string[];
      failureSummary?: string;
      any: { message: string; data?: { contrastRatio?: number } | null }[];
    }
    interface Result {
      id: string;
      nodes: Node[];
    }
    type Results = Record<'violations' | 'incomplete' | 'passes', Result[]>;
    const axe = (window as unknown as { axe: { run(context: Document | Element, options: object): Promise<Results> } }).axe;
    // Label in name counts every text as shown. Axe leaves out text it takes for an icon font's ligature, which
    // the product never draws, and takes joined right-to-left text (the Name row's, E8) for one; a threshold
    // above 1 turns that comparison off.
    const results = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      checks: { 'label-content-name-mismatch': { options: { pixelThreshold: 2 } } },
    });
    const where = (node: Node) => node.target.join(' ');
    const contrast = (results: Result[]) => results.filter((result) => result.id === 'color-contrast').flatMap((result) => result.nodes);
    // Text axe cannot judge where it stands, partly or wholly scrolled out of a scrolling view, it judges again
    // scrolled into view, as it is read there; every box is then given back its scroll. Text that stays
    // undecided is reported below.
    const judged = new Map<string, { verdict: keyof Results; node: Node }>();
    for (const verdict of ['violations', 'incomplete', 'passes'] as const) for (const node of contrast(results[verdict])) judged.set(where(node), { verdict, node });
    const undecided = contrast(results.incomplete).map(where);
    if (undecided.length > 0) {
      const scrolls = [...document.querySelectorAll<HTMLElement>('*')].map((box) => [box, box.scrollTop, box.scrollLeft] as const);
      for (const target of undecided) {
        const element = document.querySelector(target);
        if (element === null) continue;
        element.scrollIntoView({ block: 'center', inline: 'nearest' });
        const again = await axe.run(element, { runOnly: { type: 'rule', values: ['color-contrast'] } });
        for (const verdict of ['violations', 'incomplete', 'passes'] as const) for (const node of contrast(again[verdict])) if (where(node) === target) judged.set(target, { verdict, node });
      }
      for (const [box, top, left] of scrolls) {
        box.scrollTop = top;
        box.scrollLeft = left;
      }
    }
    const verdicts = [...judged.values()];
    return [
      ...results.violations.flatMap((result) => result.nodes.map((node) => `${result.id}: ${where(node)}: ${(node.failureSummary ?? '').replace(/\s+/g, ' ')}`)),
      ...verdicts
        .filter(({ verdict, node }) => verdict === 'violations' && !contrast(results.violations).includes(node))
        .map(({ node }) => `color-contrast: ${where(node)}: ${(node.failureSummary ?? '').replace(/\s+/g, ' ')}`),
      // Contrast axe could not decide is not contrast shown to hold.
      ...verdicts
        .filter(({ verdict }) => verdict === 'incomplete')
        .map(({ node }) => `color-contrast undecided: ${where(node)}: ${node.any.map((check) => check.message).join(' ')}`),
      // axe allows 3:1 for large text; G32 asks 4.5:1 of all text.
      ...verdicts
        .filter(({ verdict, node }) => verdict === 'passes' && !((node.any[0]?.data?.contrastRatio ?? 0) >= needed))
        .map(({ node }) => `color-contrast: ${where(node)}: ${node.any[0]?.data?.contrastRatio ?? 'no ratio'}:1 is below ${needed}:1`),
    ];
  }, TEXT_CONTRAST);
}

/**
 * Verifies combobox-controlled listboxes (`input[role=combobox][aria-controls]` -> `[role=listbox]`) and
 * standalone focusable listboxes (`[role=listbox]` such as `Choice` and `SectionChoice`): active-descendant
 * targets resolve to a selected option inside their owning listbox, selected options are referenced by
 * `aria-activedescendant`, and option IDs are unique within each listbox.
 */
async function listboxProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const visible = (el: Element) => el.getClientRects().length > 0;
    const describe = (el: Element) => `${el.tagName.toLowerCase()} "${el.getAttribute('aria-label') ?? el.id ?? ''}"`;
    const ownedListboxes = new Set<Element>();

    const checkActiveDescendant = (owner: Element, listbox: Element, label: string) => {
      const activeId = owner.getAttribute('aria-activedescendant');
      const selected = [...listbox.querySelectorAll<HTMLElement>('[role="option"][aria-selected="true"]')];
      if (selected.length > 1 && listbox.getAttribute('aria-multiselectable') !== 'true') {
        problems.push(`multiple aria-selected="true" options in single-select ${label}`);
      }
      if (activeId !== null) {
        const target = activeId === '' ? null : document.getElementById(activeId);
        if (target === null || !listbox.contains(target) || target.getAttribute('role') !== 'option') {
          problems.push(`invalid aria-activedescendant on ${label}: "${activeId}"`);
        } else if (target.getAttribute('aria-selected') !== 'true') {
          problems.push(`aria-activedescendant on ${label} is not aria-selected="true": "${activeId}"`);
        }
      } else if (selected.length > 0) {
        problems.push(`missing aria-activedescendant on ${label} for selected option`);
      }
    };

    for (const combobox of [...document.querySelectorAll('[role="combobox"]')].filter(visible)) {
      const controlsId = combobox.getAttribute('aria-controls');
      const expanded = combobox.getAttribute('aria-expanded') === 'true';
      const listbox = controlsId ? document.getElementById(controlsId) : null;
      if (expanded && (listbox === null || listbox.getAttribute('role') !== 'listbox')) {
        problems.push(`combobox aria-controls does not resolve to listbox: ${describe(combobox)}`);
        continue;
      }
      if (listbox !== null && listbox.getAttribute('role') === 'listbox') {
        ownedListboxes.add(listbox);
        checkActiveDescendant(combobox, listbox, `combobox ${describe(combobox)}`);
      } else if (combobox.hasAttribute('aria-activedescendant')) {
        problems.push(`invalid aria-activedescendant on combobox ${describe(combobox)}: "${combobox.getAttribute('aria-activedescendant')}"`);
      }
    }

    for (const listbox of [...document.querySelectorAll<HTMLElement>('[role="listbox"]')].filter(visible)) {
      const seenIds = new Set<string>();
      for (const option of listbox.querySelectorAll<HTMLElement>('[role="option"]')) {
        if (option.id !== '') {
          if (seenIds.has(option.id)) problems.push(`duplicate option id in listbox ${describe(listbox)}: "${option.id}"`);
          seenIds.add(option.id);
        }
      }
      if (ownedListboxes.has(listbox)) continue;
      if (listbox.tabIndex < 0 && listbox.getAttribute('aria-disabled') !== 'true') {
        problems.push(`focusable listbox is not tabbable: ${describe(listbox)}`);
      }
      checkActiveDescendant(listbox, listbox, `listbox ${describe(listbox)}`);
    }
    return problems;
  });
}

// Tab and Shift+Tab walk the controls in order and wrap; each one reached is drawn focused, then with nothing focused.
async function focusProblems(page: Page): Promise<string[]> {
  // Tab into a text field selects its text: the field's selection is given back with the focus. Tab scrolls
  // each control it reaches into view: every scrolled box is given back its scroll, so the page is left as
  // the walk found it, and a pass after this one sees the same state.
  const before = await page.evaluateHandle(() => {
    const element = document.activeElement as HTMLElement | null;
    const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element : undefined;
    const scrolled = [...document.querySelectorAll<HTMLElement>('*')]
      .filter((box) => box.scrollTop !== 0 || box.scrollLeft !== 0)
      .map((box) => [box, box.scrollTop, box.scrollLeft] as const);
    return { element, selection: field ? ([field.selectionStart, field.selectionEnd, field.selectionDirection] as const) : undefined, scrolled };
  });
  // Every control Tab can focus, and every control a user acts on, whatever its tabindex: a combobox-owned
  // listbox's options are reached with the arrow keys from its combobox, while a standalone listbox is itself a control.
  const controls = await page.evaluateHandle(() => {
    const ownedListboxes = new Set<Element>();
    for (const combobox of document.querySelectorAll('[role="combobox"]')) {
      const id = combobox.getAttribute('aria-controls');
      const box = id ? document.getElementById(id) : null;
      if (box !== null) ownedListboxes.add(box);
    }
    return [...document.querySelectorAll<HTMLElement>('*')].filter(
      (element) =>
        (element.tabIndex >= 0 ||
          element.matches('a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=menuitem]') ||
          (element.matches('[role=listbox]') && !ownedListboxes.has(element))) &&
        !element.matches(':disabled') &&
        element.getClientRects().length > 0,
    );
  });
  const names = await controls.evaluate((controls) => controls.map((control) => `${control.tagName.toLowerCase()} "${control.ariaLabel ?? control.textContent ?? ''}"`));
  const problems: string[] = [];
  try {
    const reachedForward = new Set<number>();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let step = 0; step < 2 * names.length + 2 && reachedForward.size < names.length; step++) {
      await page.keyboard.press('Tab');
      const index = await controls.evaluate((controls) => controls.indexOf(document.activeElement as HTMLElement));
      if (index < 0 || reachedForward.has(index)) continue;
      reachedForward.add(index);
      // Tab goes on from the control blurred.
      if (!(await focusDrawn(page))) problems.push(`focus not visible: ${names[index]}`);
    }
    names.forEach((name, index) => {
      if (!reachedForward.has(index)) problems.push(`focus never reached by Tab: ${name}`);
    });

    const reachedReverse = new Set<number>();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let step = 0; step < 2 * names.length + 2 && reachedReverse.size < names.length; step++) {
      await page.keyboard.press('Shift+Tab');
      const index = await controls.evaluate((controls) => controls.indexOf(document.activeElement as HTMLElement));
      if (index < 0 || reachedReverse.has(index)) continue;
      reachedReverse.add(index);
    }
    names.forEach((name, index) => {
      if (!reachedReverse.has(index)) problems.push(`focus never reached by Shift+Tab: ${name}`);
    });
  } finally {
    await before
      .evaluate(({ element, selection, scrolled }) => {
        element?.focus({ preventScroll: true });
        if (selection) (element as HTMLInputElement).setSelectionRange(selection[0], selection[1], selection[2] ?? undefined);
        for (const box of document.querySelectorAll<HTMLElement>('*')) {
          if (box.scrollTop !== 0) box.scrollTop = 0;
          if (box.scrollLeft !== 0) box.scrollLeft = 0;
        }
        for (const [box, top, left] of scrolled) {
          box.scrollTop = top;
          box.scrollLeft = left;
        }
      })
      .catch(() => undefined);
  }
  return problems;
}

/**
 * Whether the control with the focus is drawn visibly differently (at least `MIN_FOCUS_PIXELS` changed pixels)
 * from how it is drawn without it, around its box, however the focus got there (G32, "focus is always visible").
 * Leaves that control blurred.
 */
export async function focusDrawn(page: Page): Promise<boolean> {
  const clip = await page.evaluate(() => {
    const box = document.activeElement!.getBoundingClientRect();
    const x = Math.max(0, box.x - 4);
    const y = Math.max(0, box.y - 4);
    return { x, y, width: Math.min(innerWidth, box.right + 4) - x, height: Math.min(innerHeight, box.bottom + 4) - y };
  });
  const focused = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const unfocused = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  if (focused.equals(unfocused)) return false;
  return countChangedPixels(focused, unfocused) >= MIN_FOCUS_PIXELS;
}

export interface LiveAnnouncement {
  politeness: 'polite' | 'assertive';
  text: string;
}

/**
 * Observes live-region text transitions (`role="status"`, `role="alert"`, `[aria-live]`) on `page` until
 * `stop()` is called, returning all non-empty announcements in arrival order.
 */
export async function watchLiveRegions(page: Page) {
  const token = `liveWatch_${Math.random().toString(36).slice(2)}`;
  await page.evaluate((key) => {
    const records: { politeness: 'polite' | 'assertive'; text: string }[] = [];
    const lastText = new WeakMap<Element, string>();
    const politenessOf = (el: Element): 'polite' | 'assertive' | null => {
      if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || el.closest('[hidden], [aria-hidden="true"]') !== null) return null;
      const live = el.getAttribute('aria-live');
      if (live === 'off') return null;
      if (live === 'assertive') return 'assertive';
      if (live === 'polite') return 'polite';
      const role = el.getAttribute('role');
      if (role === 'alert') return 'assertive';
      if (role === 'status') return 'polite';
      return null;
    };
    const findRegion = (node: Node | null): Element | null => {
      let cur: Node | null = node;
      while (cur !== null) {
        if (cur instanceof Element && politenessOf(cur) !== null) return cur;
        cur = cur.parentNode;
      }
      return null;
    };
    const record = (region: Element) => {
      const politeness = politenessOf(region);
      if (politeness === null) return;
      const text = (region.textContent ?? '').replace(/\s+/g, ' ').trim();
      const prev = lastText.get(region) ?? '';
      if (text !== prev) {
        lastText.set(region, text);
        if (text !== '') records.push({ politeness, text });
      }
    };
    for (const el of document.querySelectorAll('[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]')) {
      lastText.set(el, (el.textContent ?? '').replace(/\s+/g, ' ').trim());
    }
    const observer = new MutationObserver((mutations) => {
      const touched = new Set<Element>();
      for (const mutation of mutations) {
        const direct = findRegion(mutation.target);
        if (direct !== null) touched.add(direct);
        for (const added of mutation.addedNodes) {
          if (added instanceof Element) {
            if (politenessOf(added) !== null) touched.add(added);
            for (const nested of added.querySelectorAll('[role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]')) {
              touched.add(nested);
            }
          }
        }
      }
      for (const region of touched) record(region);
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
    (window as unknown as Record<string, unknown>)[key] = { records, stop: () => observer.disconnect() };
  }, token);

  return {
    announcements: (): Promise<LiveAnnouncement[]> =>
      page.evaluate((key) => [...((window as unknown as Record<string, { records: LiveAnnouncement[] }>)[key]?.records ?? [])], token),
    stop: async () => {
      await page
        .evaluate((key) => {
          const entry = (window as unknown as Record<string, { stop(): void }>)[key];
          entry?.stop();
          delete (window as unknown as Record<string, unknown>)[key];
        }, token)
        .catch(() => undefined);
    },
  };
}

/**
 * Runs `action` and fails unless a live region announces text matching `expected` (and `politeness` if given).
 */
export async function expectLiveAnnouncement(
  page: Page,
  action: () => Promise<unknown>,
  expected: RegExp | string,
  politeness?: 'polite' | 'assertive',
): Promise<LiveAnnouncement> {
  const watcher = await watchLiveRegions(page);
  try {
    await action();
    const matches = (entry: LiveAnnouncement) =>
      (politeness === undefined || entry.politeness === politeness) &&
      (typeof expected === 'string' ? entry.text.includes(expected) : expected.test(entry.text));
    await expect
      .poll(async () => (await watcher.announcements()).some(matches), {
        message: `expected ${politeness ?? 'any'} live announcement matching ${String(expected)}`,
        timeout: 3_000,
      })
      .toBe(true);
    return (await watcher.announcements()).find(matches)!;
  } finally {
    await watcher.stop();
  }
}

/** Runs `action` and asserts focus lands on `target`. */
export async function expectFocusTransition(page: Page, action: () => Promise<unknown>, target: Locator): Promise<void> {
  await action();
  await expect(target).toBeFocused();
  // Confirm activeElement is inside the document and not lost to body.
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
}

/** Counts pixels whose RGBA channels differ by at least `MIN_PIXEL_DELTA` between two 8-bit PNG buffers. */
function countChangedPixels(aBuf: Buffer, bBuf: Buffer): number {
  const a = decodePng(aBuf);
  const b = decodePng(bBuf);
  if (a.width !== b.width || a.height !== b.height) return Math.max(a.width * a.height, b.width * b.height);
  let changed = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const delta =
      Math.abs(a.rgba[i]! - b.rgba[i]!) +
      Math.abs(a.rgba[i + 1]! - b.rgba[i + 1]!) +
      Math.abs(a.rgba[i + 2]! - b.rgba[i + 2]!) +
      Math.abs(a.rgba[i + 3]! - b.rgba[i + 3]!);
    if (delta >= MIN_PIXEL_DELTA) changed += 1;
  }
  return changed;
}

/** Minimal 8-bit RGB/RGBA PNG decoder for Playwright screenshot buffers. */
function decodePng(buf: Buffer): { width: number; height: number; rgba: Uint8Array } {
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idat: Buffer[] = [];
  let offset = 8; // skip PNG signature
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      colorType = buf[dataStart + 9]!;
    } else if (type === 'IDAT') {
      idat.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  const bpp = colorType === 2 ? 3 : 4;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const unfiltered = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[rowIn + x]!;
      const left = x >= bpp ? unfiltered[rowOut + x - bpp]! : 0;
      const up = y > 0 ? unfiltered[rowOut - stride + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? unfiltered[rowOut - stride + x - bpp]! : 0;
      let val = cur;
      if (filter === 1) val = (cur + left) & 0xff;
      else if (filter === 2) val = (cur + up) & 0xff;
      else if (filter === 3) val = (cur + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        val = (cur + pr) & 0xff;
      }
      unfiltered[rowOut + x] = val;
    }
  }
  if (bpp === 4) return { width, height, rgba: unfiltered };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < unfiltered.length; i += 3, j += 4) {
    rgba[j] = unfiltered[i]!;
    rgba[j + 1] = unfiltered[i + 1]!;
    rgba[j + 2] = unfiltered[i + 2]!;
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}
