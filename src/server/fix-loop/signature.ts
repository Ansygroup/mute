import { createHash } from 'node:crypto';

/** One failing check, reduced to what makes a defect recognisable across runs. */
export interface DefectSignal {
  check: string;
  file: string;
  line: number;
  message: string;
}

export interface FixAttempt {
  signature: string;
  at: string;
  outcome: 'merged' | 'failed';
}

export interface FixLimits {
  maxAttempts: number;
  maxPerDay: number;
  blockDays: number;
}

export const fixLimits: FixLimits = { maxAttempts: 2, maxPerDay: 3, blockDays: 7 };

const dayMs = 24 * 60 * 60 * 1000;

export function defectSignature(signal: DefectSignal): string {
  const key = [
    signal.check.trim().toLowerCase(),
    signal.file.trim().replace(/\\/g, '/').replace(/^\.\//, ''),
    signal.line > 0 ? signal.line : 0,
    signal.message.trim().replace(/\s+/g, ' ').slice(0, 200),
  ].join('\n');
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

export type FixDecision =
  | { decision: 'fix'; signature: string; reason: string }
  | { decision: 'blocked'; signature: string; until: string; reason: string }
  | { decision: 'daily-cap'; signature: string; reason: string };

/**
 * Decide whether one failing check may be worked on now.
 * A signature that already used its attempts stays blocked for the block window,
 * and a day with no room left takes no new defect at all.
 */
export function fixDecision(
  history: readonly FixAttempt[],
  signal: DefectSignal,
  now: Date,
  limits: FixLimits = fixLimits,
): FixDecision {
  const signature = defectSignature(signal);
  const failures = history
    .filter((attempt) => attempt.signature === signature && attempt.outcome === 'failed')
    .map((attempt) => Date.parse(attempt.at))
    .filter((at) => Number.isFinite(at))
    .sort((a, b) => a - b);
  if (failures.length >= limits.maxAttempts) {
    const last = failures[failures.length - 1]!;
    const until = last + limits.blockDays * dayMs;
    if (now.getTime() < until)
      return {
        decision: 'blocked',
        signature,
        until: new Date(until).toISOString(),
        reason: `this defect failed ${failures.length} attempts, so it waits for a person until ${new Date(until).toISOString()}`,
      };
  }
  const started = new Set(
    history
      .filter((attempt) => now.getTime() - Date.parse(attempt.at) < dayMs)
      .map((attempt) => attempt.signature),
  );
  if (started.size >= limits.maxPerDay)
    return {
      decision: 'daily-cap',
      signature,
      reason: `${started.size} defects were already started in the last day`,
    };
  return { decision: 'fix', signature, reason: 'the defect is not blocked and the day has room' };
}

/** A queue that has not moved for this long is the loop's own fault, not a code defect. */
export const stalledQueueMs = 20 * 60 * 1000;

export function queueStalled(queuedAt: string | Date, now: Date): boolean {
  const at = queuedAt instanceof Date ? queuedAt.getTime() : Date.parse(queuedAt);
  if (!Number.isFinite(at)) return false;
  return now.getTime() - at >= stalledQueueMs;
}
