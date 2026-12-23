// The reply stage: from the assistant's tokens to spoken clauses.
//
// The runtime already streams a reply: it calls reply(text, ..., partial) while the
// Model is still writing, and again when it is finished. The voice does not wait for
// The finished call. It takes the new text each time, cuts a clause as soon as one is
// Complete, and speaks it while the next one is being written.
import type { ReplyDelivery } from './turn-port.ts';

export interface VoiceReply {
  /** The runtime's reply function, with the voice fed from it. */
  reply: (
    text: string,
    id?: string,
    replyToMessageId?: string,
    presentation?: unknown,
    handoff?: boolean,
    partial?: boolean,
  ) => Promise<ReplyDelivery>;
  /** Every clause that was spoken, in order. */
  spoken: string[];
  /** Milliseconds from the first token to the first clause being ready to speak. */
  firstClauseMs?: number;
}

const CLAUSE = /(?<=[.!?؟…،,;؛:])\s+/;

/** Split what is complete so far from what is still being written. */
export function takeClauses(pending: string): { clauses: string[]; rest: string } {
  const parts = pending.split(CLAUSE);
  const rest = parts.pop() ?? '';
  const clauses = parts.map((part) => part.trim()).filter(Boolean);
  return { clauses, rest };
}

export function createVoiceReply(speak: (clause: string) => void): VoiceReply {
  const spoken: string[] = [];
  let delivered = '';
  let startedAt: number | undefined;
  const voice: VoiceReply = {
    spoken,
    reply: async (text, _id, _replyToMessageId, _presentation, handoff, partial) => {
      // Each call carries the whole message so far; only the new tail is new speech.
      const fresh = text.startsWith(delivered) ? text.slice(delivered.length) : text;
      delivered = text;
      startedAt ??= performance.now();
      if (!handoff && fresh.trim()) {
        const { clauses, rest } = takeClauses(fresh);
        const ready = partial ? clauses : [...clauses, rest.trim()].filter(Boolean);
        for (const clause of ready) {
          spoken.push(clause);
          voice.firstClauseMs ??= performance.now() - startedAt;
          speak(clause);
        }
      }
      return { delivered: true, presentation: 'none' };
    },
  };
  return voice;
}

/**
 * A token stream turned into clauses. This is what the loop consumes: it yields a
 * clause the moment it is complete, so the voice can start before the reply ends.
 */
export async function* clauseStream(
  tokens: AsyncIterable<string>,
): AsyncGenerator<string, void, unknown> {
  let pending = '';
  for await (const token of tokens) {
    pending += token;
    const { clauses, rest } = takeClauses(pending);
    pending = rest;
    for (const clause of clauses) yield clause;
  }
  if (pending.trim()) yield pending.trim();
}
