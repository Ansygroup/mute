// How much of what the watcher reported was the loop running, and how much was the loop not being
// given its timer.
//
// `watchEventLoop` measures the lateness of a 1 s timer, and that is all it can measure: a gap means
// the timer did not fire on time, which happens both when the thread is busy and when the process is
// not scheduled at all. On 2027-01-01 a 6.8 s gap covered a window in which the main thread was 100%
// idle, so a line that calls every gap "blocked" is an upper bound, not a measurement of what a person
// waited through.
//
// Only the profiler can separate the two, because it samples from another thread and sees whether a
// frame was on the stack. This puts the watcher's windows against those samples: for each gap, how
// many of its milliseconds had JavaScript running.

const isIdle = (frame) => {
  const name = frame?.callFrame?.functionName ?? '';
  return !name || name === '(idle)';
};

/**
 * The split for each gap, and the totals a report should quote.
 *
 * `profile` is the parsed `.cpuprofile`; `fromMs` is the wall-clock instant its `startTime`
 * corresponds to (the app's own start line), because `startTime` is microseconds since process start
 * and the gaps are absolute times.
 */
export function splitGaps(profile, { fromMs, gaps }) {
  const nodes = new Map((profile?.nodes ?? []).map((node) => [node.id, node]));
  const samples = profile?.samples ?? [];
  const deltas = profile?.timeDeltas ?? [];
  if (!Number.isFinite(fromMs) || !samples.length || !deltas.length)
    return { measured: false, reportedMs: 0, busyMs: 0, idleMs: 0, gaps: [] };

  // Every sample on the wall clock: startTime plus the running sum of deltas, shifted by `fromMs`.
  const startUs = Number(profile.startTime ?? 0);
  const timeline = [];
  let at = startUs;
  for (let index = 0; index < samples.length; index += 1) {
    at += Number(deltas[index] ?? 0);
    const deltaUs =
      index + 1 < samples.length ? Number(deltas[index + 1] ?? 0) : Number(deltas[index] ?? 0);
    timeline.push({ us: at, idle: isIdle(nodes.get(samples[index])), deltaUs });
  }

  const rows = [];
  let reportedMs = 0;
  let busyMs = 0;
  let idleMs = 0;
  for (const gap of gaps) {
    const from = Date.parse(gap.from);
    const to = Date.parse(gap.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
    const startUsOfGap = from * 1000 - fromMs * 1000 + startUs;
    const endUsOfGap = to * 1000 - fromMs * 1000 + startUs;
    let idle = 0;
    let total = 0;
    for (const row of timeline) {
      if (row.us < startUsOfGap || row.us >= endUsOfGap) continue;
      total += row.deltaUs;
      if (row.idle) idle += row.deltaUs;
    }
    const idleForGap = Math.round(idle / 1000);
    const busyForGap = Math.round((total - idle) / 1000);
    reportedMs += to - from;
    busyMs += busyForGap;
    idleMs += idleForGap;
    rows.push({
      from: gap.from,
      to: gap.to,
      ms: to - from,
      busyMs: busyForGap,
      idleMs: idleForGap,
      // The label the watcher cannot write by itself.
      label: busyForGap > idleForGap ? 'the loop was running' : 'the loop did not get its timer',
    });
  }
  return { measured: true, reportedMs, busyMs, idleMs, gaps: rows };
}

/** The sentence an outcome carries, so no total is quoted without its split. */
export function gapSplitSentence(split) {
  if (!split?.measured) return '';
  const seconds = (ms) => (ms / 1000).toFixed(1);
  if (!split.reportedMs) return 'The watcher reported no gaps, so there is nothing to split.';
  const counted =
    `Of the ${seconds(split.reportedMs)}s the watcher reported, ${seconds(split.busyMs)}s had the ` +
    `loop running and ${seconds(split.idleMs)}s did not.`;
  /*
   * The clause follows the numbers, and it did not.
   *
   * This sentence ended with "the loop was not given its timer" whatever the split said, and on the
   * first real data it was read against - 38.4 s reported, 38,353 ms busy, 77 ms idle - it named
   * the opposite fault from the one its own figures describe. A sentence that asserts a conclusion
   * it did not compute is the defect this whole night is made of, so it is chosen here.
   */
  if (split.busyMs > split.idleMs)
    return `${counted} Most of it was the thread running, which is a block.`;
  if (split.idleMs > split.busyMs)
    return `${counted} Most of it was the timer not arriving, which is a different fault from a blocked thread.`;
  return `${counted} It is even, so neither explanation covers it.`;
}
