import type { ScheduleSkip, ScheduleSkipReason } from '../../shared/contracts';

const lateAfterMs = 10 * 60_000;

export function skippedRuns(count: number) {
  return `${count >= 100 ? '100 or more' : count} ${count === 1 ? 'run' : 'runs'}`;
}

/** Why planned runs of a schedule did not happen, in the order the owner meets them. */
export function skippedSentence(skipped: ScheduleSkip[] | undefined) {
  const list = skipped ?? [];
  const count = (reason: ScheduleSkipReason) =>
    list.filter((skip) => skip.reason === reason).length;
  const stopped = count('stopped');
  const paused = count('paused');
  const incomplete = count('instruction');
  return [
    stopped
      ? `${skippedRuns(stopped)} skipped while Mute was off or this computer was asleep.`
      : '',
    paused
      ? `${skippedRuns(paused)} skipped while the model was paused after failed requests.`
      : '',
    incomplete
      ? `${skippedRuns(incomplete)} skipped because the saved instruction was incomplete.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function ranLate(startedAt: string, dueAt: string) {
  return Date.parse(startedAt) - Date.parse(dueAt) > lateAfterMs;
}

export function lateness(startedAt: string, dueAt: string) {
  const minutes = Math.round((Date.parse(startedAt) - Date.parse(dueAt)) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
