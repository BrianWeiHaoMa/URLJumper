import { describe, expect, test } from 'vitest';
import { jumpFailureText, storageFailureOf, storageFailureText } from './error-messages';

describe('storageFailureText', () => {
  test('uses "Chrome said:" only for genuine Chrome API rejections', () => {
    expect(storageFailureText({ message: 'Quota exceeded' }, 'Not saved: nothing was stored.', 'Uncertain.')).toBe(
      'Not saved: nothing was stored. Chrome said: Quota exceeded',
    );
  });

  test('omits "Chrome said:", false certainty, and raw channel diagnostics when noReply is set', () => {
    const text = storageFailureText(
      { message: 'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received', noReply: true },
      'Not saved: nothing was stored.',
      'URLJumper did not get a reply, so it cannot tell whether your changes were saved.',
    );
    expect(text).toBe('URLJumper did not get a reply, so it cannot tell whether your changes were saved.');
    expect(text).not.toContain('Chrome said:');
    expect(text).not.toContain('nothing was stored');
    expect(text).not.toContain('asynchronous response');
  });

  test('storageFailureOf preserves noReply only when present', () => {
    expect(storageFailureOf({ kind: 'storage-failed', message: 'IO' })).toEqual({ message: 'IO' });
    expect(storageFailureOf({ kind: 'storage-failed', message: 'lost', noReply: true })).toEqual({ message: 'lost', noReply: true });
  });
});

describe('jumpFailureText', () => {
  test('names the failed mapping and keeps "Chrome said:" for genuine Chrome tab rejections', () => {
    expect(jumpFailureText({ kind: 'failed', message: 'Cannot navigate.' }, 'crash')).toBe('Could not open "crash". Chrome said: Cannot navigate.');
  });

  test('omits "Chrome said:" for URLJumper length refusals', () => {
    const text = jumpFailureText({ kind: 'failed', message: 'This address is longer than Chrome opens.', by: 'urljumper' }, 'huge');
    expect(text).toBe('Could not open "huge": This address is longer than Chrome opens.');
    expect(text).not.toContain('Chrome said:');
  });

  test('translates Chrome developer javascript: navigation errors without false-matching non-javascript URLs', () => {
    const text = jumpFailureText(
      { kind: 'failed', message: 'JavaScript URLs are not allowed in API based extension navigations. Use chrome.scripting.executeScript instead.' },
      'jslink',
    );
    expect(text).toBe('Could not open "jslink": Chrome does not allow extensions to open javascript: links.');
    expect(text).not.toContain('Chrome said:');
    expect(text).not.toContain('executeScript');

    // A malformed https URL whose path contains "executeScript" keeps Chrome's real message.
    const malformed = jumpFailureText({ kind: 'failed', message: 'Invalid url: "https://%/executeScript".' }, 'malformed');
    expect(malformed).toBe('Could not open "malformed". Chrome said: Invalid url: "https://%/executeScript".');
  });

  test('omits "Chrome said:", "Not opened", and raw channel diagnostics when a jump reply is lost (noReply)', () => {
    const text = jumpFailureText(
      { kind: 'storage-failed', message: 'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received', noReply: true },
      'mail',
    );
    expect(text).toBe('URLJumper did not get a reply after trying to open "mail".');
    expect(text).not.toContain('Chrome said:');
    expect(text).not.toContain('Not opened');
    expect(text).not.toContain('asynchronous response');
  });
});
