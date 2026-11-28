// Undo (G15): reverses a single-line change only while its line still stands as the change left it, in the
// document as this queued operation read it, and, for a line put back, restored, or moved back, while its
// name is free of other lines; otherwise nothing is stored and the reply says why, with the stored text when
// the line no longer stands.
import { unloadExample } from '../document/example';
import { mappingOfLine } from '../document/grammar';
import { moveLineBack } from '../document/moving';
import { reinsertLine, restoreLine } from '../document/put-back';
import { removeMapping } from '../document/removal';
import { droppedUseTimes, type RestoredUsage } from '../document/score';
import type { UndoReply, UndoRequest } from '../requests';
import { readStoredDocument, storeDocument } from './store-document';

export async function undo(request: UndoRequest): Promise<UndoReply> {
  const read = await readStoredDocument();
  if (request.act === 'unload-example') {
    const unloaded = unloadExample(read.document, request.former);
    if (unloaded.kind !== 'applied') return { kind: 'stale', document: read.document };
    await storeDocument(read, unloaded.document);
    return { kind: 'unloaded-example' };
  }
  const result = act(read.document, request);
  if (result.kind === 'name-taken') return result;
  // A text that would not stand as one mapping line where it goes back is a line that no longer stands.
  if (result.kind !== 'applied') return { kind: 'stale', document: read.document };
  const restored = restoredUsageFor(request, result.text);
  const retiredUsage = retiredUsageFor(read.usage, request, result.document, result.text);
  await storeDocument(read, result.document, restored);
  const { document: _, ...reply } = result;
  return retiredUsage === undefined ? reply : { ...reply, retiredUsage };
}

function restoredUsageFor(request: Exclude<UndoRequest, { act: 'unload-example' }>, resultText: string): RestoredUsage | undefined {
  if ((request.act !== 'reinsert' && request.act !== 'restore') || request.retiredUsage === undefined) return undefined;
  const key = mappingOfLine(resultText)?.key;
  return key === undefined ? undefined : { key, times: request.retiredUsage };
}

function retiredUsageFor(
  usage: Parameters<typeof droppedUseTimes>[0],
  request: Exclude<UndoRequest, { act: 'unload-example' }>,
  afterDocument: string,
  resultText: string,
): number[] | undefined {
  if (request.act === 'remove') {
    const oldKey = mappingOfLine(resultText)?.key;
    return oldKey === undefined ? undefined : droppedUseTimes(usage, afterDocument, oldKey);
  }
  if (request.act === 'restore') {
    const oldKey = mappingOfLine(request.text)?.key;
    return oldKey === undefined ? undefined : droppedUseTimes(usage, afterDocument, oldKey);
  }
  return undefined;
}

function act(document: string, request: Exclude<UndoRequest, { act: 'unload-example' }>) {
  switch (request.act) {
    case 'remove':
      return removeMapping(document, request, request.endingGiven);
    case 'reinsert':
      return reinsertLine(document, request.line, request.text);
    case 'restore':
      return restoreLine(document, request, request.former);
    case 'move-back':
      return moveLineBack(document, request, request.to);
  }
}
