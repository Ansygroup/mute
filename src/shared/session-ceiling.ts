/** The most tool calls one stretch of chat work may make before Mute stops it. */
export const sessionCeilingCalls = 300;
/** The longest one stretch of chat work may run before Mute stops it. */
export const sessionCeilingMinutes = 120;
/** The most tool calls a scheduled, event or background run may make. */
export const runCeilingCalls = 200;
/** The longest a scheduled, event or background run may run. */
export const runCeilingMinutes = 60;

export interface SessionCeiling {
  /** `chat` is the owner's own conversation; `run` is work nobody is waiting on turn by turn. */
  readonly kind?: 'chat' | 'run';
  readonly maxCalls: number;
  readonly maxMinutes: number;
  /** Tool calls this stretch had made before the current turn started. */
  readonly callsUsed: number;
  /** When this stretch of work began, in milliseconds since the epoch. */
  readonly startedAt: number;
}

export type SessionCeilingLimit = 'calls' | 'minutes';

/**
 * Which ceiling a stretch of chat work has reached, if any. Calls are counted for the whole
 * stretch, not just the turn: a chat that keeps working across turns reaches it too.
 */
export function sessionCeilingReached(
  ceiling: SessionCeiling,
  calls: number,
  now: number,
): SessionCeilingLimit | undefined {
  if (calls >= ceiling.maxCalls) return 'calls';
  if (now - ceiling.startedAt >= ceiling.maxMinutes * 60_000) return 'minutes';
  return undefined;
}

export function sessionCeilingMinutesUsed(ceiling: SessionCeiling, now: number): number {
  return Math.max(0, Math.floor((now - ceiling.startedAt) / 60_000));
}

/** What the model is told when the ceiling stops new work. Replying stays open. */
export function sessionCeilingText(
  ceiling: SessionCeiling,
  calls: number,
  now: number,
  limit: SessionCeilingLimit,
): string {
  const what = ceiling.kind === 'run' ? 'run' : 'chat';
  const used =
    limit === 'calls'
      ? `has used ${calls} of its ${ceiling.maxCalls} tool calls`
      : `has been working for ${sessionCeilingMinutesUsed(ceiling, now)} of its ${ceiling.maxMinutes} minutes`;
  if (ceiling.kind === 'run')
    return `This ${what} ${used}, so Mute stopped new work in it. Do no more work: report what you finished and what is left.`;
  return `This ${what} ${used} in one stretch of work, so Mute stopped new work here. Do no more work on it: reply with where it stands and what is left, and let the owner decide whether to keep going. Replying, mute usage_get and mute limits_update still work.`;
}

/** The one message the owner gets when a run nobody is watching is stopped. */
export function sessionCeilingNotice(
  ceiling: SessionCeiling,
  calls: number,
  now: number,
  limit: SessionCeilingLimit,
): string {
  const used =
    limit === 'calls'
      ? `${calls} of its ${ceiling.maxCalls} tool calls`
      : `${sessionCeilingMinutesUsed(ceiling, now)} of its ${ceiling.maxMinutes} minutes`;
  return `I stopped a run here: it used ${used}, which is this run's limit. Nothing more will run in it.`;
}
