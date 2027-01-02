// Whose fault a stalled window was: the app's, or the machine's.
//
// Run 53269156496 is why this exists. The app's own V8 profile said 23.0 s of watcher lateness was
// 2.6 s of loop and 20.5 s idle - and the harness's own one-second poll lost 55 s in the same
// window, in a separate process with a separate event loop. Both processes stopped being scheduled
// together, which is a starved runner and not a product stall, and every report that night called
// it a stall.
//
// A gate that cannot tell those apart reports the machine's fault as the product's, and it will stay
// red forever for a reason that has nothing to do with what ships. This decides which sentence the
// verdict gets. It does not decide whether the run passes: both cases stay red.

/**
 * The stretches where the harness's own timer did not arrive, from the heartbeat it keeps.
 *
 * `gapMs` is how much longer than the interval the fire was late by, so a heartbeat every 1000 ms
 * that fired after 2400 ms records 1400.
 */
export function harnessStarvation(gaps, { intervalMs = 1_000, thresholdMs = 3_000 } = {}) {
  const lost = gaps.filter((gap) => gap.gapMs >= thresholdMs);
  const totalMs = lost.reduce((sum, gap) => sum + gap.gapMs, 0);
  return { gaps: lost, totalMs, count: lost.length, intervalMs };
}

/**
 * Overlap in milliseconds between the app's idle stretches and the harness's own late timers.
 *
 * Two independent processes losing the same wall-clock seconds is the one piece of evidence that
 * separates a starved machine from a stalled app, and it needs the windows rather than the totals:
 * equal totals in different minutes prove nothing.
 */
export function overlapMs(appIdle, harnessLost) {
  let total = 0;
  for (const idle of appIdle) {
    for (const lost of harnessLost) {
      const start = Math.max(idle.from, lost.from);
      const end = Math.min(idle.to, lost.to);
      if (end > start) total += end - start;
    }
  }
  return total;
}

/**
 * The sentence the OUTCOME line gets, and which of the two causes it names.
 *
 * `idleDominant` is the app's own profile saying most of the window had no JS running. `shared` is
 * the wall-clock overlap with the harness's own late timers. Both are needed: idle alone is what a
 * blocked-on-a-syscall app looks like from outside, and shared alone could be one unlucky second.
 */
export function schedulingVerdict(options = {}) {
  /*
   * Every key this reads, and nothing else. Destructuring with defaults silently ignores a key it
   * does not know, so a caller who writes `overlapMs` instead of `sharedMs` gets `sharedMs: 0` and
   * an `idle-alone` verdict - a confident sentence about a number that was never passed. That is
   * how this was written for one afternoon: the misspelling below is the case that found it.
   */
  const read = ['busyMs', 'idleMs', 'harnessLostMs', 'sharedMs'];
  const unknown = Object.keys(options).filter((key) => !read.includes(key));
  if (unknown.length)
    throw new TypeError(
      `schedulingVerdict does not read ${unknown.join(', ')}; it reads ${read.join(', ')}. An unknown key would default to 0 and read as a verdict.`,
    );
  const { busyMs = 0, idleMs = 0, harnessLostMs = 0, sharedMs = 0 } = options;
  const measured = busyMs + idleMs;
  const seconds = (ms) => `${Math.round(ms / 100) / 10}s`;
  if (!measured) return { cause: 'unknown', sentence: '' };
  const mostlyIdle = idleMs > busyMs;
  /*
   * A tenth of the idle window, or three seconds, whichever is smaller: one late timer inside a
   * forty-second idle stretch is a blip, and the whole point is not to call a blip the machine's.
   */
  const shared = sharedMs >= Math.min(3_000, idleMs / 10);
  if (mostlyIdle && shared)
    return {
      cause: 'environment',
      sentence: `the runner did not schedule either process: ${seconds(idleMs)} idle against ${seconds(busyMs)} busy in the app, and this harness's own 1 s poll lost ${seconds(harnessLostMs)} in the same window`,
    };
  if (mostlyIdle)
    return {
      cause: 'idle-alone',
      sentence: `the app's main thread was idle for ${seconds(idleMs)} of ${seconds(measured)}, and the harness kept its own timers through it, so the wait was on something outside the loop rather than on the loop`,
    };
  return {
    cause: 'app',
    sentence: `the app stalled: ${seconds(busyMs)} of busy main-thread time in ${seconds(measured)}, and the harness kept its own timers through it`,
  };
}
