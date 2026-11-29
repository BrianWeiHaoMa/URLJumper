/// <reference types="vite/client" />
// The pencils' stylesheet lights a hovered pencil's row with one selector per row of the window: it must name
// every row position the window can show, in both the plain and the selected rule.
import { expect, test } from 'vitest';
import { WINDOW_ROWS } from './list-state';
import css from './row-pencils.css?raw';

const positions = (selectedOnly: boolean) =>
  [...css.matchAll(/^\.rows-area:has\(> \.row-pencils > :nth-child\((\d+)\) > \.pencil:hover\) > \.rows > \.row(\[aria-selected="true"\])?:nth-child\((\d+)\)[,{ ]/gm)]
    .filter((match) => (match[2] !== undefined) === selectedOnly)
    .map((match) => {
      expect(match[3]).toBe(match[1]);
      return Number(match[1]);
    });

test('a hovered pencil lights its row at every position of the window', () => {
  const every = Array.from({ length: WINDOW_ROWS }, (_, i) => i + 1);
  expect(positions(false)).toEqual(every);
  expect(positions(true)).toEqual(every);
});
