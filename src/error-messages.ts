// Plain-language formatting for worker failures (G6, G21, L2): distinguishes genuine Chrome API rejections
// ("Chrome said: …") from URLJumper's own checks and uncertain lost-reply channels (`noReply: true`, where
// the worker may have completed the write or opened the tab before the reply channel closed).
import type { JumpReply, StorageFailed } from './requests';

export type StorageFailure = Pick<StorageFailed, 'message' | 'noReply'>;

/** Shared plain-English explanation for Chrome's restriction on extension `javascript:` navigations (E7, L2). */
export const JAVASCRIPT_NAVIGATION_WARNING = 'Chrome does not allow extensions to open javascript: links.';

export function storageFailureOf(reply: StorageFailed): StorageFailure {
  return reply.noReply ? { message: reply.message, noReply: true } : { message: reply.message };
}

/** Formats a failed worker write: `chromePrefix` + "Chrome said: …" for real Chrome rejections, `uncertain` when the worker reply was lost. */
export function storageFailureText(failure: StorageFailure, chromePrefix: string, uncertain: string): string {
  return failure.noReply ? uncertain : `${chromePrefix} Chrome said: ${failure.message}`;
}

/** Whether Chrome's jump refusal is its developer-facing error for `javascript:` URLs in extension APIs. */
function isJavaScriptNavigationError(message: string): boolean {
  return /javascript urls are not allowed/i.test(message);
}

/** Formats a jump refusal naming the mapping that was jumped (even if the search box changed while pending). */
export function jumpFailureText(reply: Exclude<JumpReply, { kind: 'opened' }>, name: string): string {
  if (reply.kind === 'storage-failed') {
    if (reply.noReply) return `URLJumper did not get a reply after trying to open "${name}".`;
    return `Could not open "${name}". Chrome said: ${reply.message}`;
  }
  if (reply.by === 'urljumper') return `Could not open "${name}": ${reply.message}`;
  if (isJavaScriptNavigationError(reply.message)) return `Could not open "${name}": ${JAVASCRIPT_NAVIGATION_WARNING}`;
  return `Could not open "${name}". Chrome said: ${reply.message}`;
}
