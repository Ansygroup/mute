// A blocked event loop is invisible: the window stops repainting, clicks stop landing, and every log
// looks healthy because the writes queue behind the same block. On Windows a --quit that arrived 137
// seconds late was the first trace of one, and the only thing the log said was that the quit came late.
//
// This watches for the gap itself. It is a timer, so it fires late exactly when the loop was busy, and
// the lateness is the measurement. What it reports is how long the loop was blocked and whatever the
// caller can say about where the app was at the last healthy tick - which is the phase a gap started in.
//
// The lateness is the wall clock's opinion, and it is not enough on its own to call a gap a block. On
// 2027-01-01 a 9.5 s gap covered a window in which the profile showed the main thread 100% idle with
// continuous samples: the timer did not arrive and nothing was on the stack. A clock step wears the
// same shape. `process.hrtime` is read beside `Date.now` at every tick because a clock step does not
// move it, so the pair says whether the wall moved on its own - which is the one of the three causes a
// process can detect from the inside. A blocked thread and a process the system stopped scheduling
// advance both clocks identically and fire no timers, so the profile remains the only thing that
// separates those two; this reports the comparison it can make rather than a verdict it cannot reach.
export function gapShape({ lateMs, monoMs, toleranceMs = 250 }) {
  if (lateMs - monoMs > toleranceMs) return 'clock-step';
  return 'clocks-agree';
}

/** What the two numbers mean, so the line is readable without knowing which clock is which. */
export function gapShapeSentence({ shape, lateMs, monoMs }) {
  const wall = (lateMs / 1000).toFixed(1);
  const mono = (monoMs / 1000).toFixed(1);
  if (shape === 'clock-step')
    return (
      `The wall clock advanced ${wall}s and the monotonic clock ${mono}s, so the clock stepped: ` +
      `the app was not blocked, its timer was handed the wrong time.`
    );
  return (
    `The wall clock advanced ${wall}s and the monotonic clock ${mono}s, so no clock stepped and the ` +
    `process was either blocked or not scheduled: only the profile can say which.`
  );
}

export function watchEventLoop({
  tickMs = 1_000,
  gapMs = 5_000,
  onGap,
  describe = () => ({}),
  wall = () => Date.now(),
  mono = () => process.hrtime.bigint(),
} = {}) {
  if (typeof onGap !== 'function')
    throw new Error('watchEventLoop needs somewhere to report a gap.');
  let last = wall();
  let lastMono = mono();
  const timer = setInterval(() => {
    const now = wall();
    const lateMs = now - last - tickMs;
    const monoMs = Number(mono() - lastMono) / 1e6 - tickMs;
    last = now;
    lastMono = mono();
    if (lateMs < gapMs) return;
    try {
      /*
       * The window, not only its length.
       *
       * A gap this watcher reports is not always a blocked thread: on 2027-01-01 a 6.8 s line covered
       * a window in which the profile showed the main thread 100% idle, so the loop simply did not get
       * its timer. Only a profiler can say which of the two a gap was, and it needs the interval to
       * look at - a duration cannot be matched against samples. `from` and `to` are that interval.
       *
       * `monoMs` is the same interval on a clock that does not step, and `shape` is the one thing the
       * two clocks can settle between them: whether the wall moved on its own.
       */
      const shape = gapShape({ lateMs, monoMs });
      onGap({
        lateMs,
        monoMs,
        shape,
        from: new Date(now - lateMs).toISOString(),
        to: new Date(now).toISOString(),
        ...describe(),
      });
    } catch {
      // A watcher that throws is worse than one that misses: the loop is already in trouble.
    }
  }, tickMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
