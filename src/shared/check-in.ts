export type CheckInState = 'ok' | 'late' | 'missed';

export interface CheckInInput {
  lastAt: number;
  intervalMs: number;
  graceMs: number;
  now: number;
}

function checked(input: CheckInInput) {
  if (!Number.isFinite(input.intervalMs) || input.intervalMs <= 0)
    throw new Error('The check-in interval must be a positive number of milliseconds.');
  if (!Number.isFinite(input.graceMs) || input.graceMs < 0)
    throw new Error('The check-in grace must be zero or more milliseconds.');
  return input;
}

export function checkInDeadline(input: CheckInInput): number {
  return checked(input).lastAt + input.intervalMs + input.graceMs;
}

export function checkInState(input: CheckInInput): CheckInState {
  const { lastAt, intervalMs, now } = checked(input);
  if (now <= lastAt + intervalMs) return 'ok';
  if (now <= checkInDeadline(input)) return 'late';
  return 'missed';
}

export function missedRuns(input: CheckInInput): number {
  const { lastAt, intervalMs, now } = checked(input);
  const behind = now - lastAt - input.intervalMs - input.graceMs;
  if (behind <= 0) return 0;
  return Math.floor(behind / intervalMs) + 1;
}
