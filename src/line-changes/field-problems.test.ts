import { expect, test } from 'vitest';
import { fieldProblemText, refusedValuesText, urlWarning } from './field-problems';

test("the worker's refusal of the values names the line that has the name, or the rule and the line the values are for (G8, G14)", () => {
  expect(refusedValuesText({ kind: 'name-taken', line: 7 }, 12, 'https://s.example/')).toBe('Not saved: line 7 already has this name.');
  expect(refusedValuesText({ kind: 'invalid', field: 'url', rule: 'no-scheme' }, 12, 's.example')).toBe('Not saved: Line 12: a URL must start with a web address prefix such as https:');
  expect(refusedValuesText({ kind: 'invalid', field: 'url', rule: 'no-scheme' }, 12, '')).toBe('Not saved: Line 12 needs a URL.');
  expect(refusedValuesText({ kind: 'invalid', field: 'url', rule: 'no-scheme' }, 12, '   ')).toBe('Not saved: Line 12 needs a URL.');
  expect(refusedValuesText({ kind: 'invalid', field: 'name', rule: 'backslash' }, 3, 'https://s.example/')).toBe('Not saved: Line 3: a name cannot contain a backslash (\\), which starts a comment.');
  expect(fieldProblemText({ field: 'url', rule: 'backslash' }, 4, 'https://a\\b')).toBe(
    'Line 4: a URL cannot contain a backslash (\\), which starts a comment. Use %5C instead.',
  );
});

test('urlWarning warns non-blockingly on trimmed javascript: and blob: URLs regardless of case', () => {
  expect(urlWarning('javascript:void(0)')).toContain('javascript:');
  expect(urlWarning('  JAVASCRIPT:alert(1)  ')).toContain('javascript:');
  expect(urlWarning('blob:https://example.com/1234')).toContain('blob:');
  expect(urlWarning('  BLOB:null/abc')).toContain('blob:');
  expect(urlWarning('https://example.com/javascript:1')).toBeNull();
  expect(urlWarning('https://example.com/')).toBeNull();
  expect(urlWarning('')).toBeNull();
});
