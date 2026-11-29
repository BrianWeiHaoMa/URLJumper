/// <reference types="vite/client" />
// The theme stylesheet's check (G32, R7): every declared foreground/background pair meets 4.5:1 in both
// themes, the focus ring meets 3:1 against every surface it is drawn over, every color is a token, and
// every stylesheet draws text and backgrounds only with tokens of that kind.
import { expect, test } from 'vitest';

const sources = import.meta.glob<string>('./**/*.{css,ts,tsx}', { query: '?raw', import: 'default', eager: true });
const THEME = './theme.css';
const theme = sources[THEME]!;
const stylesheets = Object.entries(sources).filter(([path]) => path.endsWith('.css'));
const productFiles = Object.entries(sources).filter(([path]) => path !== THEME && !/\.test\.tsx?$/.test(path));

/** Text needs this contrast against its background in both themes (G32). */
const TEXT_CONTRAST = 4.5;
/** The focus ring needs this against every surface it is drawn over (WCAG's non-text contrast). */
const FOCUS_CONTRAST = 3;

/** Every rendered `(text, background)` token pair across the extension's stylesheets. */
const DECLARED_TEXT_PAIRS: readonly (readonly [string, string])[] = [
  // Primary text across page, controls, selection, mode chip, confirmation, and notice surfaces.
  ['--text-primary', '--bg-page'],
  ['--text-primary', '--bg-control'],
  ['--text-primary', '--bg-hover'],
  ['--text-primary', '--bg-active'],
  ['--text-primary', '--bg-selected'],
  ['--text-primary', '--bg-selected-hover'],
  ['--text-primary', '--bg-this-tab'],
  ['--text-primary', '--bg-this-tab-hover'],
  ['--text-primary', '--bg-confirmation'],
  ['--text-primary', '--bg-notice'],
  // Muted text across page, footer, controls, selection, hover/active rows, and confirmation.
  ['--text-muted', '--bg-page'],
  ['--text-muted', '--bg-footer'],
  ['--text-muted', '--bg-control'],
  ['--text-muted', '--bg-hover'],
  ['--text-muted', '--bg-active'],
  ['--text-muted', '--bg-selected'],
  ['--text-muted', '--bg-selected-hover'],
  ['--text-muted', '--bg-alert'],
  ['--text-muted', '--bg-confirmation'],
  ['--text-muted', '--bg-notice'],
  // Argument mark and pill.
  ['--text-argument', '--bg-argument'],
  // Alert messages and destructive actions across page, alert, and interactive button states.
  ['--text-alert', '--bg-page'],
  ['--text-alert', '--bg-control'],
  ['--text-alert', '--bg-alert'],
  ['--text-alert', '--bg-hover'],
  ['--text-alert', '--bg-active'],
  // Primary accent buttons and their hover/active states.
  ['--text-on-accent', '--bg-accent'],
  ['--text-on-accent', '--bg-accent-hover'],
  ['--text-on-accent', '--bg-accent-active'],
];

/** Surfaces over which `--focus` is drawn (`:focus-visible` uses `outline-offset: 2px` over the surrounding surface, not inside `--bg-accent*`). */
const DECLARED_FOCUS_BACKGROUNDS: readonly string[] = [
  '--bg-page',
  '--bg-footer',
  '--bg-control',
  '--bg-hover',
  '--bg-active',
  '--bg-selected',
  '--bg-selected-hover',
  '--bg-this-tab',
  '--bg-this-tab-hover',
  '--bg-argument',
  '--bg-alert',
  '--bg-confirmation',
  '--bg-notice',
];

interface Token {
  name: string;
  light: string;
  dark: string;
}

/** The color tokens `css` defines, as `--name: light-dark(#light, #dark);`. */
function colorTokens(css: string): Token[] {
  return [...stripComments(css).matchAll(/(--[\w-]+)\s*:\s*light-dark\(\s*(#[0-9a-fA-F]{3,6})\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)/g)].map(
    ([, name, light, dark]) => ({ name: name!, light: light!, dark: dark! }),
  );
}

/** Every declared pair below its contrast in either theme, or referencing an unknown token. */
function contrastFailures(
  tokens: readonly Token[],
  textPairs: readonly (readonly [string, string])[] = DECLARED_TEXT_PAIRS,
  focusBackgrounds: readonly string[] = DECLARED_FOCUS_BACKGROUNDS,
): string[] {
  const byName = new Map(tokens.map((token) => [token.name, token]));
  const failures: string[] = [];
  for (const [foreName, backName] of textPairs) {
    const fore = byName.get(foreName);
    const back = byName.get(backName);
    if (!fore || !back) {
      failures.push(`missing token for ${foreName} on ${backName}`);
      continue;
    }
    for (const scheme of ['light', 'dark'] as const) {
      const ratio = contrast(fore[scheme], back[scheme]);
      if (ratio < TEXT_CONTRAST) failures.push(`${foreName} on ${backName}, ${scheme}: ${ratio.toFixed(2)}:1`);
    }
  }
  const focus = byName.get('--focus');
  if (focus) {
    for (const backName of focusBackgrounds) {
      const back = byName.get(backName);
      if (!back) {
        failures.push(`missing token for --focus on ${backName}`);
        continue;
      }
      for (const scheme of ['light', 'dark'] as const) {
        const ratio = contrast(focus[scheme], back[scheme]);
        if (ratio < FOCUS_CONTRAST) failures.push(`--focus on ${backName}, ${scheme}: ${ratio.toFixed(2)}:1`);
      }
    }
  }
  return failures;
}

/** Any CSS rule block setting both `color: var(--text-*)` and `background*: var(--bg-*)` to a pair not in `DECLARED_TEXT_PAIRS`. */
function undeclaredBlockPairs(css: string, declared: readonly (readonly [string, string])[] = DECLARED_TEXT_PAIRS): string[] {
  const allowed = new Set(declared.map(([fore, back]) => `${fore} on ${back}`));
  const found: string[] = [];
  for (const [, block] of stripComments(css).matchAll(/\{([^{}]+)\}/g)) {
    const fore = block!.match(/(?:^|[;\s])color\s*:\s*var\((--text-[\w-]+)\)/)?.[1];
    const back = block!.match(/(?:^|[;\s])background(?:-color)?\s*:\s*var\((--bg-[\w-]+)\)/)?.[1];
    if (fore && back && !allowed.has(`${fore} on ${back}`)) found.push(`${fore} on ${back}`);
  }
  return found;
}

/** Color literals in a file other than the theme stylesheet: hex colors, color functions, and in style code a named color. */
function colorLiterals(path: string, text: string): string[] {
  const found = [...stripComments(text).matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|light-dark)\(/g)].map(([literal]) => literal);
  if (path.endsWith('.css')) found.push(...misusedColors(text));
  // Inline styles in components: no color property at all, since a value there escapes the theme.
  if (path.endsWith('.tsx')) found.push(...[...text.matchAll(/\b(?:color|background\w*|border\w*Color|outlineColor|fill|stroke)\s*:/g)].map(([key]) => key));
  return found;
}

/**
 * In a stylesheet: a color property whose value is anything but tokens of its kind and a few keywords. Text
 * colors take `--text-*` tokens and backgrounds `--bg-*`, so a pair this file did not check cannot be drawn.
 */
function misusedColors(css: string): string[] {
  const misused: string[] = [];
  for (const [, property, value] of stripComments(css).matchAll(/(?:^|[;{\s])([\w-]+)\s*:\s*([^;{}]+)/g)) {
    const kind = colorKind(property!);
    if (kind === undefined) continue;
    const rest = value!
      .replace(/var\((--[\w-]+)\)/g, (_, name: string) => (name.startsWith(kind) || (kind === '--line-' && name === '--focus') ? '' : ` ${name} `))
      .split(/[\s,/]+/)
      .filter((word) => word !== '' && !/^(?:-?[\d.]+(?:px|em|rem|%)?|solid|dashed|dotted|none|inset|transparent|currentcolor|inherit|initial|unset)$/i.test(word));
    if (rest.length > 0) misused.push(`${property}: ${value!.trim()}`);
  }
  return misused;
}

function colorKind(property: string): '--text-' | '--bg-' | '--line-' | undefined {
  if (/^(?:color|caret-color|text-decoration-color|-webkit-text-fill-color)$/.test(property)) return '--text-';
  if (/^background(?:-color)?$/.test(property)) return '--bg-';
  if (/^(?:border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?|box-shadow|column-rule(?:-color)?|accent-color|fill|stroke)$/.test(property)) return '--line-';
  return undefined;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

// WCAG 2's relative luminance of an sRGB hex color.
function luminance(hex: string): number {
  const digits = hex.length === 4 ? [...hex.slice(1)].map((d) => d + d) : [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)];
  const [r, g, b] = digits.map((d) => {
    const c = parseInt(d, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

test('every declared text pair meets 4.5:1, every focus surface meets 3:1, and every text/bg token is covered', () => {
  const tokens = colorTokens(theme);
  const textTokens = tokens.filter((token) => token.name.startsWith('--text-')).map((token) => token.name);
  const bgTokens = tokens.filter((token) => token.name.startsWith('--bg-')).map((token) => token.name);
  expect(textTokens.length).toBeGreaterThan(0);
  expect(bgTokens.length).toBeGreaterThan(0);
  // Every text and background token in theme.css must appear in at least one declared pair.
  const coveredText = new Set(DECLARED_TEXT_PAIRS.map(([fore]) => fore));
  const coveredBg = new Set(DECLARED_TEXT_PAIRS.map(([, back]) => back));
  expect(textTokens.filter((name) => !coveredText.has(name))).toEqual([]);
  expect(bgTokens.filter((name) => !coveredBg.has(name))).toEqual([]);
  // Every non-accent background token is checked for 3:1 focus ring contrast.
  const coveredFocus = new Set(DECLARED_FOCUS_BACKGROUNDS);
  expect(bgTokens.filter((name) => !name.startsWith('--bg-accent') && !coveredFocus.has(name))).toEqual([]);
  expect(contrastFailures(tokens)).toEqual([]);
  // Any rule pairing a text and background token directly must be declared above.
  expect(stylesheets.flatMap(([path, text]) => undeclaredBlockPairs(text).map((pair) => `${path}: ${pair}`))).toEqual([]);
});

test('every color token is a text, background, line, or focus color, and the theme holds no color outside a token', () => {
  const tokens = colorTokens(theme);
  expect(tokens.map((token) => token.name).filter((name) => !/^--(?:text-|bg-|line-)[\w-]+$|^--focus$/.test(name))).toEqual([]);
  const declared = [...stripComments(theme).matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name);
  // Besides colors, the theme holds only the font stacks and corner radii, neither of which can name a color.
  expect(declared.filter((name) => !/^--(?:font-|radius(?:-|$))/.test(name!) && !tokens.some((token) => token.name === name))).toEqual([]);
  const outsideTokens = stripComments(theme).replace(/--[\w-]+\s*:\s*light-dark\([^)]*\)/g, '');
  expect(colorLiterals('theme-without-tokens.css', outsideTokens)).toEqual([]);
});

test('no other file of the extension holds a color literal, and every stylesheet uses tokens of the right kind', () => {
  expect(productFiles.length).toBeGreaterThan(0);
  // A stylesheet read as empty would pass every check here: Vitest blanks stylesheets unless told not to.
  expect(stylesheets.filter(([, text]) => text.trim() === '').map(([path]) => path)).toEqual([]);
  expect(stylesheets.length).toBeGreaterThan(1);
  expect(productFiles.flatMap(([path, text]) => colorLiterals(path, text).map((literal) => `${path}: ${literal}`))).toEqual([]);
  expect(stylesheets.flatMap(([path, text]) => misusedColors(text).map((misuse) => `${path}: ${misuse}`))).toEqual([]);
});

test('tokens are defined once, in the theme, and nowhere redefined', () => {
  expect(tokenRedefinitions(theme, stylesheets)).toEqual([]);
});

/** A custom property a stylesheet other than the theme declares, or one the theme declares twice: either would draw a pair this file never checked. */
function tokenRedefinitions(themeText: string, sheets: readonly (readonly [string, string])[]): string[] {
  const declared = (css: string) => [...stripComments(css).matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name!);
  const inTheme = declared(themeText);
  return [
    ...inTheme.filter((name, i) => inTheme.indexOf(name) !== i).map((name) => `theme: ${name} declared again`),
    ...sheets.filter(([path]) => path !== THEME).flatMap(([path, text]) => declared(text).map((name) => `${path}: ${name}`)),
  ];
}

test('every token a stylesheet or component uses is defined in the theme', () => {
  const defined = new Set([...stripComments(theme).matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name));
  const used = productFiles.concat(stylesheets).flatMap(([path, text]) => [...text.matchAll(/var\((--[\w-]+)\)/g)].map(([, name]) => `${path}: ${name}`));
  expect(used.filter((use) => !defined.has(use.split(': ')[1]))).toEqual([]);
});

// The check itself: each kind of failure it exists for is caught.
test('a token below 4.5:1, a color literal, an undeclared pair, and a color drawn with the wrong kind of token are each caught', () => {
  expect(
    contrastFailures(
      colorTokens(':root { --text-faint: light-dark(#999999, #ececf1); --bg-page: light-dark(#ffffff, #1a1a1f); }'),
      [['--text-faint', '--bg-page']],
      [],
    ),
  ).toEqual(['--text-faint on --bg-page, light: 2.85:1']);
  expect(
    contrastFailures(
      colorTokens(':root { --focus: light-dark(#4b55d1, #2a2a3a); --bg-page: light-dark(#ffffff, #1a1a1f); }'),
      [],
      ['--bg-page'],
    ),
  ).toHaveLength(1);
  expect(undeclaredBlockPairs('.a { color: var(--text-on-accent); background: var(--bg-page); }')).toEqual(['--text-on-accent on --bg-page']);
  expect(colorLiterals('popup/a.css', '.a { color: #fff; }')).toContain('#fff');
  expect(colorLiterals('popup/a.css', '.a { background: rgb(0 0 0); }')).toContain('rgb(');
  expect(colorLiterals('popup/a.css', '.a { color: red; }')).toEqual(['color: red']);
  expect(colorLiterals('popup/a.css', '.a { color: var(--bg-page); }')).toEqual(['color: var(--bg-page)']);
  expect(colorLiterals('popup/a.css', '.a { background: var(--text-muted); }')).toEqual(['background: var(--text-muted)']);
  expect(colorLiterals('popup/a.css', '.a { border: 1px solid var(--line-control); outline: 2px solid var(--focus); color: var(--text-muted); }')).toEqual([]);
  expect(colorLiterals('popup/A.tsx', '<p style={{ color: "red" }} />')).toEqual(['color:']);
  expect(colorLiterals('popup/a.ts', "const shade = '#1a1a1f';")).toEqual(['#1a1a1f']);
  expect(tokenRedefinitions(':root { --text-muted: light-dark(#565662, #a9a9b5); }', [['./popup/a.css', '.row-url { --text-muted: var(--bg-page); }']])).toEqual([
    './popup/a.css: --text-muted',
  ]);
  expect(tokenRedefinitions(':root { --text-muted: light-dark(#565662, #a9a9b5); } .x { --text-muted: var(--bg-page); }', [])).toEqual([
    'theme: --text-muted declared again',
  ]);
});
