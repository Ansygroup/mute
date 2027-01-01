// One clock per duration.
//
// Two processes keep time differently. The app stamps its log with its own `Date.now()`, and on a
// Windows host with a WSL guest, or a Linux host running the app in a container, that clock is not
// this process's clock: the same events read 5.3 seconds apart. Subtracting one from the other does
// not produce a duration, it produces the skew plus whatever happened, and it is silently wrong in
// the direction that matters - a 14.5-second shutdown reads as a 137.6-second one, and a benchmark
// records the app as nine times slower at quitting than it was.
//
// So a duration is only ever between two marks of the same clock. A mark written by the app is used
// for ordering, for quoting the app's own `ms=` field, and for reporting the disagreement between
// the two clocks. It is never subtracted from a reading of this process's clock.
export const harnessMark = (at = Date.now()) => ({ clock: 'harness', at });

/**
 * A mark read off a line the app wrote, from its clock and not from this one.
 *
 * @param {string} line
 * @returns {{ clock: 'app', at: number } | null}
 */
export const appMark = (line) => {
  const stamp = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/.exec(String(line ?? ''))?.[1];
  return stamp ? { clock: 'app', at: Date.parse(stamp) } : null;
};

/**
 * The duration between two marks, or null when they are not from the same clock.
 *
 * @param {{ clock: string, at: number } | null} from
 * @param {{ clock: string, at: number } | null} to
 * @returns {number | null}
 */
export function durationMs(from, to) {
  if (!from || !to || from.clock !== to.clock) return null;
  const value = to.at - from.at;
  return Number.isFinite(value) ? value : null;
}

/**
 * How far the app's clock sat from this process's, on the same event. Reported, never applied.
 *
 * @param {{ clock: string, at: number } | null} mark
 * @param {{ clock: string, at: number } | null} reference
 * @returns {number | null}
 */
export function skewMs(mark, reference) {
  if (!mark || !reference) return null;
  if (mark.clock === reference.clock) return 0;
  const value = mark.at - reference.at;
  return Number.isFinite(value) ? value : null;
}

/**
 * The app's own duration, from the `ms=` field it writes beside the event.
 *
 * @param {string} line
 * @returns {number | null}
 */
export function appDurationMs(line) {
  const value = Number(/ms=(\d+)/.exec(String(line ?? ''))?.[1]);
  return Number.isFinite(value) ? value : null;
}
