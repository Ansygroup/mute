/*
 * C3: the digest, and the caps that keep it from becoming noise.
 *
 * The initiative layer can look every five minutes; the owner cannot read every five minutes. So the
 * decision of whether to speak is made here, once, as a pure function over what was found, what was
 * already said and what went unanswered. Four caps, each with a reason:
 *
 *   - at most one digest a day
 *   - three lines per item, and the item is cut rather than padded
 *   - nothing at all when the only thing to report is that nothing happened
 *   - after two unanswered digests the third is held, while the work behind it continues
 *
 * Silence is the default. `reason` says why, so a quiet day can be explained instead of guessed at.
 */

export interface DigestItem {
  watcher: string;
  key: string;
  title: string;
  lines: string[];
}

export interface DigestInput {
  now: number;
  /** When the last digest was sent, or null if none ever was. */
  lastDigestAt: number | null;
  /** How many digests the owner has not answered, in a row. */
  unansweredDigests: number;
  /** Candidates waiting behind a spent slice, so a quiet day still shows the queue. */
  waiting?: number;
  items: DigestItem[];
}

export type DigestReason = 'nothing-material' | 'already-today' | 'unanswered' | 'send';

export interface DigestDecision {
  send: boolean;
  reason: DigestReason;
  text?: string;
}

/** Three lines per item, and the item is cut rather than padded. */
export const linesPerItem = 3;
/** Two digests with no answer is enough to stop writing a third. */
export const unansweredLimit = 2;
const dayMs = 24 * 60 * 60 * 1000;

export function composeDigest(input: DigestInput): DigestDecision {
  const material = input.items.filter((item) => item.lines.length > 0);
  const waiting = Math.max(0, Math.trunc(input.waiting ?? 0));
  if (!material.length) return { send: false, reason: 'nothing-material' };
  if (input.lastDigestAt !== null && input.now - input.lastDigestAt < dayMs)
    return { send: false, reason: 'already-today' };
  if (input.unansweredDigests >= unansweredLimit) return { send: false, reason: 'unanswered' };
  const text = material
    .map((item) => {
      const head = item.title.trim() || `${item.watcher}: ${item.key}`;
      const lines = item.lines
        .slice(0, linesPerItem)
        .map((line) => `- ${line.trim()}`)
        .join('\n');
      return `${head}\n${lines}`;
    })
    .join('\n\n');
  // A spent slice is not a reason to say nothing: the queue is the news, and it is one line.
  const queue = waiting > 0 ? `\n\n${waiting} more waiting behind today's limit.` : '';
  return { send: true, reason: 'send', text: text + queue };
}
