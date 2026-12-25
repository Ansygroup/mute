/* One ingress contract for typed text and a voice transcript.
 *
 * The source is recorded for presentation and audit; it must not select a
 * different brain, queue, approval rule, or language setting. Language stays
 * automatic: the reply follows the user's own words. */

export type TurnInputSource = 'text' | 'voice';

export interface TurnInput {
  text: string;
  source: TurnInputSource;
  attachmentIds: string[];
  /** There is deliberately no locale choice to carry through the turn. */
  language: 'auto';
}

export interface TurnInputLimits {
  maxTextCharacters?: number;
  maxAttachments?: number;
}

export const turnInputDefaults = {
  maxTextCharacters: 100_000,
  maxAttachments: 20,
} as const;

function cleanText(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Turn text must be a string.');
  return value.replace(/\0/g, '').replace(/\r\n?/g, '\n').trim();
}

function cleanAttachmentIds(value: unknown, max: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Turn attachmentIds must be an array.');
  const ids: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string' || !raw.trim())
      throw new Error('Every turn attachment id must be a non-empty string.');
    const id = raw.trim();
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > max) throw new Error(`A turn may carry at most ${max} attachments.`);
  return ids;
}

export function normalizeTurnInput(
  input: { text: unknown; source: unknown; attachmentIds?: unknown },
  limits: TurnInputLimits = {},
): TurnInput {
  if (input.source !== 'text' && input.source !== 'voice')
    throw new Error('Turn source must be text or voice.');
  const maxTextCharacters = limits.maxTextCharacters ?? turnInputDefaults.maxTextCharacters;
  const maxAttachments = limits.maxAttachments ?? turnInputDefaults.maxAttachments;
  if (!Number.isInteger(maxTextCharacters) || maxTextCharacters < 1)
    throw new Error('maxTextCharacters must be a positive integer.');
  if (!Number.isInteger(maxAttachments) || maxAttachments < 0)
    throw new Error('maxAttachments must be a non-negative integer.');

  const text = cleanText(input.text);
  const attachmentIds = cleanAttachmentIds(input.attachmentIds, maxAttachments);
  if (!text && attachmentIds.length === 0)
    throw new Error('A turn needs text or at least one attachment.');
  if (text.length > maxTextCharacters)
    throw new Error(`Turn text may be at most ${maxTextCharacters} characters.`);
  return { text, source: input.source, attachmentIds, language: 'auto' };
}

/** The same words through either door produce the same executable turn. */
export function executableTurn(input: TurnInput): Omit<TurnInput, 'source'> {
  return { text: input.text, attachmentIds: [...input.attachmentIds], language: input.language };
}

export type ComposerKeyAction = 'send' | 'newline' | 'stop' | 'none';

export function composerKeyAction(event: {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
}): ComposerKeyAction {
  if (event.isComposing) return 'none';
  if (event.key === 'Enter') return event.shiftKey ? 'newline' : 'send';
  if (event.key === 'Escape') return 'stop';
  return 'none';
}

export interface StreamBuffer {
  text: string;
  done: boolean;
  /** Highest contiguous delta sequence applied; -1 means the caller sent none. */
  seq: number;
}

export type StreamBuffers = Record<string, StreamBuffer>;

/**
 * Apply one streamed reply delta without losing the finished text.
 *
 * A duplicate or stale sequenced delta is dropped. Completion marks the
 * buffer done but keeps it until the durable message is known to be present;
 * deleting it on `done` is how a failed state read makes a live reply vanish.
 */
export function applyStreamDelta(
  buffers: StreamBuffers,
  delta: { streamId: string; text: string; done?: boolean; seq?: number },
): StreamBuffers {
  if (!delta.streamId.trim()) throw new Error('A stream delta needs a streamId.');
  const current = buffers[delta.streamId] ?? { text: '', done: false, seq: -1 };
  if (current.done) return buffers;
  if (delta.seq !== undefined) {
    if (!Number.isInteger(delta.seq) || delta.seq < 0)
      throw new Error('A stream delta seq must be a non-negative integer.');
    if (delta.seq <= current.seq) return buffers;
  }
  return {
    ...buffers,
    [delta.streamId]: {
      text: current.text + delta.text,
      done: delta.done === true,
      seq: delta.seq ?? current.seq,
    },
  };
}

/** Drop only buffers whose durable replacement the caller has actually seen. */
export function reconcileStreamBuffers(
  buffers: StreamBuffers,
  durableStreamIds: Iterable<string>,
): StreamBuffers {
  const durable = new Set(durableStreamIds);
  const next: StreamBuffers = {};
  for (const [streamId, buffer] of Object.entries(buffers)) {
    if (!buffer.done || !durable.has(streamId)) next[streamId] = buffer;
  }
  return next;
}
