export interface SourceStamp {
  /** What identifies the version of the source: a content hash, an etag or a modified time. */
  version: string;
  /** When the stamp was taken, in milliseconds. */
  checkedAt: number;
}

export type ReadDecision =
  { read: true; why: 'never-read' | 'changed' | 'too-old' } | { read: false };

/**
 * Queue item K6: do not read a source again when it has not changed. The caller takes a cheap stamp
 * of the source (a hash, an etag or a modified time) and asks this. A source with no earlier stamp,
 * with a different version, or whose stamp is older than `maxAgeMs` is read again: an old stamp may
 * hide a change, so it is never trusted forever. When unsure, go back to the source (principle P9).
 */
export function shouldRead(
  previous: SourceStamp | undefined,
  current: SourceStamp,
  maxAgeMs: number,
): ReadDecision {
  if (!previous) return { read: true, why: 'never-read' };
  if (previous.version !== current.version) return { read: true, why: 'changed' };
  if (!(maxAgeMs >= 0) || current.checkedAt - previous.checkedAt > maxAgeMs)
    return { read: true, why: 'too-old' };
  return { read: false };
}

/** The sources a run may skip: a count the run can report next to what it saved. */
export function countSkips(decisions: ReadDecision[]): { skipped: number; read: number } {
  const skipped = decisions.filter((decision) => !decision.read).length;
  return { skipped, read: decisions.length - skipped };
}
