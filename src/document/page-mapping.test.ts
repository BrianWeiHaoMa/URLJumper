import { expect, test } from 'vitest';
import { readDocument } from './grammar';
import { mappingOfPage, mappingsOfPage, pageMatch } from './page-mapping';

const pageOf = (document: string, address: string) => mappingOfPage(readDocument(document).mappings, address)?.name;
const matchOf = (document: string, address: string) => {
  const match = pageMatch(readDocument(document).mappings, address);
  return match === undefined ? undefined : { name: match.mapping.name, more: match.more };
};

test('the first mapping in document order whose URL is the address, with extra match count', () => {
  const document = 'news  https://n.example/\nstocks  https://s.example/\nportfolio  https://s.example/\nshares  https://s.example\n';
  expect(pageOf(document, 'https://s.example/')).toBe('stocks');
  expect(matchOf(document, 'https://s.example/')).toEqual({ name: 'stocks', more: 2 });
  expect(matchOf(document, 'https://s.example')).toEqual({ name: 'stocks', more: 2 });
  expect(matchOf(document, 'https://n.example/')).toEqual({ name: 'news', more: 0 });
  expect(mappingsOfPage(readDocument(document).mappings, 'https://s.example/').map((m) => m.name)).toEqual(['stocks', 'portfolio', 'shares']);
});

test('bare origins with and without a trailing slash match as the same address', () => {
  const withoutSlash = 'site  https://example.com\n';
  const withSlash = 'site  https://example.com/\n';
  expect(pageOf(withoutSlash, 'https://example.com/')).toBe('site');
  expect(pageOf(withSlash, 'https://example.com')).toBe('site');
  expect(pageOf('port  http://localhost:8080\n', 'http://localhost:8080/')).toBe('port');
  expect(pageOf('user  https://guest@example.com/\n', 'https://guest@example.com')).toBe('user');
  expect(pageOf('ipv6  http://[::1]:8080\n', 'http://[::1]:8080/')).toBe('ipv6');
});

test('paths, queries, hashes, casing, and non-authority URLs stay exact and non-standard F4 URLs never throw', () => {
  const document = 'stocks  https://s.example/path\nquery  https://s.example?q=1\nhash  https://s.example#top\nbad  https://[\nmail  mailto:a@b.example\n';
  for (const address of [
    'https://s.example/path/',
    'https://s.example/Path',
    'HTTPS://s.example/path',
    'https://s.example/path#top',
    ' https://s.example/path',
    'https://s.example/?q=1',
    'https://s.example/#top',
    'HTTPS://S.EXAMPLE/',
    'mailto:a@b.example/',
    '',
  ]) {
    expect(pageOf(document, address), address).toBeUndefined();
  }
  expect(pageOf(document, 'https://[')).toBe('bad');
  expect(pageOf(document, 'mailto:a@b.example')).toBe('mail');
  expect(pageOf('empty  https://\n', 'https:///')).toBeUndefined();
});

test('a line the extension cannot read names no page', () => {
  // The second line repeats the first's name, so it is unreadable.
  expect(pageOf('a  https://a.example/\nA  https://s.example/\nnot a mapping\n', 'https://s.example/')).toBeUndefined();
});
