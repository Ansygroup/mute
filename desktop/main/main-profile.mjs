// What the main thread was doing, named by the profiler instead of guessed from the call sites.
//
// Three runs blocked the main process for 5.7 s to 99.2 s at `phase=ready stage=ready`, with the
// composer already painted and then frozen. The marks around the ready path and around the computer
// region paired cleanly, so the work is somewhere no mark reaches: something runs on this thread
// between the composer's paint and the end of startup that no call site announces.
//
// Guessing which call it is has already cost a morning and produced three wrong answers, so this
// takes the answer from the engine instead: V8 samples the stack while the app starts, and the
// profile names the function that held the thread and for how long. It is off unless
// `MUTE_MAIN_PROFILE=1`, because sampling every millisecond for three minutes is real overhead and
// shipped behaviour must not carry it.

const DEFAULT_LIMIT = 15;

/**
 * The hottest functions by self time, from a V8 CPU profile.
 *
 * Self time rather than total: a block is a function that ran without yielding, so the frame holding
 * the thread is the one whose own samples are long. Total time would name its caller instead, which
 * is the app's whole startup and not an answer.
 */
/**
 * The file one launch's profile goes in.
 *
 * Two launches in a single run used to write the same name, so the second destroyed the first - and
 * the one destroyed was the fresh launch's, the only profile that can say whether a block sat inside
 * a native call or beside it. The name carries the launch's own start, so a run with two launches
 * leaves two files, and the started line carries the name so a log says which file is which.
 */
export function profileFileName(startedAt = new Date()) {
  const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, '-');
  return `startup-profile-${stamp}.cpuprofile`;
}

export function summariseProfile(profile, { limit = DEFAULT_LIMIT } = {}) {
  const nodes = Array.isArray(profile?.nodes) ? profile.nodes : [];
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const deltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const self = new Map();
  for (let index = 0; index < samples.length; index += 1) {
    const node = byId.get(samples[index]);
    if (!node) continue;
    const frame = node.callFrame ?? {};
    const name = frame.functionName || '(anonymous)';
    const where = frame.url ? `${frame.url}:${(frame.lineNumber ?? 0) + 1}` : '(native)';
    const key = `${name} ${where}`;
    self.set(key, (self.get(key) ?? 0) + Math.max(0, deltas[index] ?? 0));
  }
  return [...self.entries()]
    .map(([key, microseconds]) => ({ key, ms: Math.round(microseconds / 1000) }))
    .sort((left, right) => right.ms - left.ms)
    .slice(0, limit);
}

/**
 * The stretches where no JS ran, from the profile alone.
 *
 * A block whose window is idle is the one case the ranked frames cannot name: the isolate was not
 * executing, so there is no function to blame, and the event loop still missed its timer. Left as a
 * number in a list, "77% idle" reads as a healthy launch. It is not, so the absence is written down
 * as its own line, with the moment and the length, and the reader is told the frames cannot name it.
 */
export function idleStretches(profile, { minMs = 1000 } = {}) {
  const nodes = new Map(
    (Array.isArray(profile?.nodes) ? profile.nodes : []).map((node) => [node.id, node]),
  );
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const deltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const stretches = [];
  let at = 0;
  let runStart = null;
  let runUs = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const delta = Math.max(0, deltas[index] ?? 0);
    const frame = nodes.get(samples[index])?.callFrame ?? {};
    const idle = !frame.functionName || frame.functionName === '(idle)';
    at += delta;
    if (idle) {
      runStart ??= at - delta;
      runUs += delta;
      continue;
    }
    if (runStart !== null && runUs >= minMs * 1000)
      stretches.push({ at: runStart, ms: Math.round(runUs / 1000) });
    runStart = null;
    runUs = 0;
  }
  if (runStart !== null && runUs >= minMs * 1000)
    stretches.push({ at: runStart, ms: Math.round(runUs / 1000) });
  return stretches;
}

/** The absence, said out loud, in the same shape as the ranked lines. */
export function idleLines(stretches) {
  if (!stretches.length) return [];
  return [
    'Main thread profile: no JS ran during these stretches, so the ranked frames above cannot name them.',
    ...stretches.map(
      (stretch) =>
        `  ${(stretch.at / 1e6).toFixed(1)} s into the profile, ${(stretch.ms / 1000).toFixed(1)} s with no JS.`,
    ),
  ];
}

/** One line per hot function, in the shape the rest of startup.log uses. */
export function profileLines(summary, { totalMs, from } = {}) {
  /*
   * The window, not only its length. `startTime` in a V8 profile is microseconds since the process
   * started, and the gaps the event-loop watcher writes are absolute times, so without the wall clock
   * the two cannot be put together - and putting them together is what says whether a gap was a busy
   * thread or a thread that was never given its timer.
   */
  const head =
    totalMs === undefined
      ? 'Main thread profile.'
      : from
        ? `Main thread profile over ${Math.round(totalMs / 1000)}s from ${from}.`
        : `Main thread profile over ${Math.round(totalMs / 1000)}s.`;
  if (!summary.length) return [`${head} Nothing was sampled.`];
  return [
    head,
    ...summary.map(
      (entry, index) => `  ${String(index + 1).padStart(2)}. ${entry.ms} ms  ${entry.key}`,
    ),
  ];
}

/**
 * A profiler around the startup window.
 *
 * Every failure is swallowed on purpose: an instrument that can break startup is worse than no
 * instrument, and the whole point of this one is that it runs during the part of startup that is
 * already fragile. A `null` return means "the profile did not happen", which is a fact the caller
 * writes down rather than an exception it has to handle.
 */
export function createMainProfile({
  session,
  writeProfile = () => {},
  writeSummary = () => {},
  now = Date.now,
} = {}) {
  const post = (method, params) =>
    new Promise((resolve, reject) =>
      session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))),
    );
  const emit = (lines) => {
    try {
      writeSummary(lines);
    } catch {
      // A summary that cannot be written must not change what the app does either.
    }
  };
  let startedAt = null;
  let startedWall = null;
  return {
    get running() {
      return startedAt !== null;
    },
    async start() {
      if (startedAt !== null) return false;
      startedWall = new Date(now()).toISOString();
      try {
        session.connect();
        await post('Profiler.enable');
        await post('Profiler.setSamplingInterval', { interval: 1000 });
        await post('Profiler.start');
        startedAt = now();
        return true;
      } catch {
        startedAt = null;
        return false;
      }
    },
    async stop() {
      if (startedAt === null) return null;
      const totalMs = now() - startedAt;
      startedAt = null;
      let profile;
      try {
        ({ profile } = await post('Profiler.stop'));
      } catch {
        /*
         * The absence is written from here, not left to the caller. A log whose first line says the
         * profile started and whose second profile line does not exist reads as though the profile
         * ran - and the run this instrument exists for is the one that ends badly, so silence here
         * is the one failure that must not happen.
         */
        emit([
          'Main thread profile: the profiler could not be stopped, so this run has no profile.',
        ]);
        return null;
      }
      const summary = summariseProfile(profile);
      /*
       * The raw file and the ranked lines are written separately because they can fail separately,
       * and a failure of one must not take the other with it. The ranked lines are what names the
       * block; the raw profile is what lets the next run be read in more detail. Losing the second
       * silently would leave a run that looks complete and cannot be re-read, so the loss is written
       * down beside the lines it did produce.
       */
      let fileWritten = true;
      try {
        writeProfile(profile);
      } catch {
        fileWritten = false;
      }
      /*
       * The idle stretches go out with the ranked lines, always, not only when they are long: a block
       * that happened while the isolate was idle has no frame for the lines above to name, and the
       * run that reads "77% idle" and nothing else concludes the launch was healthy.
       */
      const absence = idleLines(idleStretches(profile));
      const lines = profileLines(summary, { totalMs, from: startedWall });
      emit(
        fileWritten
          ? [...lines, ...absence]
          : [
              ...lines,
              ...absence,
              'Main thread profile: the raw .cpuprofile could not be written, so the lines above ' +
                'are the whole record of this run.',
            ],
      );
      return summary;
    },
  };
}
