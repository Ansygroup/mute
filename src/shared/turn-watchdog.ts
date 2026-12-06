export type WatchdogState = 'ok' | 'stalled' | 'abandoned';

export interface TurnProgress {
  startedAt: number;
  lastProgressAt: number;
  lastStep: string;
}

export interface WatchdogLimits {
  stalledAfterMs: number;
  abandonAfterMs: number;
}

export const defaultWatchdogLimits: WatchdogLimits = {
  stalledAfterMs: 5 * 60 * 1000,
  abandonAfterMs: 20 * 60 * 1000,
};

function checked(limits: WatchdogLimits): WatchdogLimits {
  const valid =
    Number.isFinite(limits.stalledAfterMs) &&
    Number.isFinite(limits.abandonAfterMs) &&
    limits.stalledAfterMs > 0 &&
    limits.abandonAfterMs >= limits.stalledAfterMs;
  if (!valid)
    throw new Error(
      'The watchdog needs a positive stall time and an abandon time at least as long.',
    );
  return limits;
}

export function markProgress(progress: TurnProgress, step: string, at: number): TurnProgress {
  const trimmed = step.trim();
  if (trimmed === '') throw new Error('Progress needs the step it reached.');
  return { startedAt: progress.startedAt, lastProgressAt: at, lastStep: trimmed };
}

export function watchdogState(
  progress: TurnProgress,
  limits: WatchdogLimits,
  now: number,
): WatchdogState {
  const { stalledAfterMs, abandonAfterMs } = checked(limits);
  const idle = now - progress.lastProgressAt;
  if (idle >= abandonAfterMs) return 'abandoned';
  if (idle >= stalledAfterMs) return 'stalled';
  return 'ok';
}

export function stallReport(progress: TurnProgress, now: number): string {
  const minutes = Math.max(0, Math.round((now - progress.lastProgressAt) / 60_000));
  const step = progress.lastStep.replace(/[.!?]+$/, '');
  return `No progress for ${minutes} minutes. Last step reached: ${step}.`;
}
