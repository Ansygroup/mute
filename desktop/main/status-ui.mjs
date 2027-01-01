// One native UI refresh per turn of the loop, whatever the status did in between.
//
// A runtime step reports progress many times in a burst, and `update()` used to set the tray tooltip
// and ask every window whether it is focused and snapped on every single one: the profile of a frozen
// first launch shows 2,173 ms in `setToolTip` and 2,237 ms in `isSnapped`, both inside one block. The
// newest state is what a person sees either way, one turn later.
//
// A refresh that throws must not escape into the loop, and it must not disappear either: the error is
// handed to `onError`, which writes it down. A refresh that fails silently would leave the tray
// showing a state the app is no longer in, which is the same class of fault as the freeze.

export function createStatusUi({
  flush,
  schedule = (run) => setImmediate(run),
  onError = () => {},
}) {
  let queued = false;
  let flushes = 0;
  return {
    /** How many times the UI was actually refreshed. A burst of requests is one refresh. */
    get flushes() {
      return flushes;
    },
    request() {
      if (queued) return false;
      queued = true;
      schedule(() => {
        queued = false;
        flushes += 1;
        try {
          flush();
        } catch (error) {
          onError(error);
        }
      });
      return true;
    },
  };
}
