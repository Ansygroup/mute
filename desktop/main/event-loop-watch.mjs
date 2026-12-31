// A blocked event loop is invisible: the window stops repainting, clicks stop landing, and every log
// looks healthy because the writes queue behind the same block. On Windows a --quit that arrived 137
// seconds late was the first trace of one, and the only thing the log said was that the quit came late.
//
// This watches for the gap itself. It is a timer, so it fires late exactly when the loop was busy, and
// the lateness is the measurement. What it reports is how long the loop was blocked and whatever the
// caller can say about where the app was at the last healthy tick - which is the phase a gap started in.
export function watchEventLoop({
  tickMs = 1_000,
  gapMs = 5_000,
  onGap,
  describe = () => ({}),
} = {}) {
  if (typeof onGap !== 'function')
    throw new Error('watchEventLoop needs somewhere to report a gap.');
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const lateMs = now - last - tickMs;
    last = now;
    if (lateMs < gapMs) return;
    try {
      onGap({ lateMs, ...describe() });
    } catch {
      // A watcher that throws is worse than one that misses: the loop is already in trouble.
    }
  }, tickMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
