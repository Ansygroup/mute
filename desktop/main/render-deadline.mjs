// How long the chat window may take to present, measured from the moment the background service
// answers rather than from the moment the window was created.
//
// The flat deadline this replaces was 30 seconds from creation, and on 2026-12-25 it took the first
// screen away from a machine that was slow rather than broken: the same steps took 7.0 seconds to
// reach a listening service on a green run and 26.3 seconds on a red one, the database opened at
// 5.5s against 8.6s, and the runner was about three times slower. The app then replaced the window
// with an overlay whose only control was Try again, which fails the same way on the same machine.
//
// So the window is late only for as long as the service is still starting. While the service has not
// answered there is no verdict to reach - a machine that is still working is not a failure - and the
// grace period starts when it answers. A cap still exists, because a machine that never answers and
// never presents must fail rather than wait for ever, and the failure says which of the two happened.
//
// The cap is the same ten minutes the background service's own health wait uses (`let deadline =
// started + 600_000`, extended by 120s whenever the service reports a new step), so the window and
// the service give up together instead of one outliving the other. What the person sees in the
// meantime is the setup window, not a blank one: the chat window is created with show: false and is
// only shown when it presents, and the setup window renders the service's own phase sentence - at
// twenty seconds without an answer it reads "Starting Mute. This can take a few minutes.".

export const RENDER_CAP_MS = 10 * 60_000;
/**
 * How long the window may go with nothing asked of the app before it is called failed.
 *
 * This replaced a grace period measured from the moment the background service answered, and the run
 * that made the change is the argument for it: on 2027-01-01 the window was created at 15:04:02.297,
 * the service had answered at 15:04:00.799, so the grace had already started and expired 30 seconds
 * later - while the main thread was inside a 10.8 s native call, and 42 seconds before the runtime it
 * was preparing finished. The page had not failed. The thread that serves the page (`mute-setup://`
 * is answered by `serveSetup` in the main process) was simply not running.
 *
 * So the wait is measured as silence: every request the page makes is evidence it is alive, and the
 * verdict only comes after two minutes in which nothing asked the app for anything. Two minutes is
 * longer than the 23 s native stall that produced the false verdict, and finite, because a wait that
 * never gives up is the same defect pointing the other way.
 */
export const RENDER_SILENCE_MS = 120_000;
/** How often the deadline is looked at, and so how late a tick has to be before it is not a tick. */
export const RENDER_TICK_MS = 1_000;
/**
 * The lateness past which a tick is not a measurement.
 *
 * This watchdog is a timer on the same loop it times, so a block in the main process arrives here as
 * a late tick. On a fresh Windows profile one run recorded a 49.9 s block that began inside the grace
 * period and the verdict was stamped on the first tick after it - a window called late by a clock that
 * was not running while the window may well have presented. Four seconds is longer than any healthy
 * tick and shorter than the 5 s the block detector already treats as a gap worth recording.
 */
export const RENDER_TICK_TOLERANCE_MS = 4_000;

/**
 * Whether this tick can judge the window at all.
 *
 * A tick that was due while the loop was blocked cannot say whether the window presented, because the
 * code that would have recorded the present was not running either. Judging on it turns a blocked
 * loop into a failed window, which is what issue 1608 recorded.
 */
export function tickCanJudge({ now, dueAt, toleranceMs = RENDER_TICK_TOLERANCE_MS }) {
  return now - dueAt <= toleranceMs;
}

/**
 * The deadline moved forward by the length of a block, so the wait that a block interrupted is
 * measured again from the moment the loop came back rather than counted against the window.
 */
export function rearmAfterBlock({ openedAt, listeningAt, blockedMs }) {
  return {
    openedAt: openedAt + blockedMs,
    listeningAt: listeningAt === undefined ? undefined : listeningAt + blockedMs,
  };
}

/**
 * Whether to keep waiting for the renderer to present, or to call it failed.
 *
 * `listened` is the app's own record that the background service answered; `listeningAt` is when it
 * first did, and is only read once `listened` is true.
 */
export function renderVerdict({
  listened,
  listeningAt,
  openedAt,
  now,
  servedAt,
  silenceMs = RENDER_SILENCE_MS,
  capMs = RENDER_CAP_MS,
}) {
  const waitedMs = now - openedAt;
  /*
   * The cap and the grace measure different intervals, so neither may cut the other short. A cap
   * measured from the window opening would end the grace before it began on a slow machine: a
   * service that answered at 9m59s would get one second of grace and fail. So the cap bounds only
   * the wait for an answer, and once the service has answered the grace is the only bound - it
   * starts there, and it is what fails a renderer that never presents.
   */
  if (!listened)
    return waitedMs >= capMs
      ? { verdict: 'fail', listened, waitedMs }
      : { verdict: 'wait', listened, waitedMs };
  /*
   * The wait is silence, not elapsed time. `servedAt` is the last time the page asked the app for
   * anything - the app answers `mute-setup://` from this thread - and the clock starts again every
   * time it moves. A thread that is blocked cannot serve the page, and that is not the page's fault.
   */
  const evidenceAt = Math.max(listeningAt ?? openedAt, servedAt ?? 0);
  const silentMs = now - evidenceAt;
  const served = typeof servedAt === 'number';
  const servedAgoMs = served ? now - servedAt : undefined;
  if (silentMs >= silenceMs)
    return { verdict: 'fail', listened, waitedMs, silentMs, served, servedAgoMs };
  return { verdict: 'wait', listened, waitedMs, silentMs, served, servedAgoMs };
}

/**
 * What the person is told when the window did not present, and what would actually help.
 *
 * Each sentence states the interval it is about, measured: the wait since the window opened while
 * the service has not answered, and the wait since it answered once it has. Reporting one interval
 * with the other's name is how a 31-second wait gets printed as 630 seconds.
 */
export function renderFailureMessage({ listened, waitedMs, silentMs, served, servedAgoMs }) {
  if (listened) {
    /*
     * Two different faults, two different sentences. "The app stopped answering the page" is what a
     * blocked main thread looks like from the page's side and is worth quitting over; "nothing was
     * ever asked" is a page that never started. Printing one interval under the other's name is how
     * this run came to say "30 seconds after the background service answered" about a thread that had
     * been inside a native call.
     */
    const silent = Math.round((silentMs ?? waitedMs) / 1000);
    if (served) {
      const ago = Math.round((servedAgoMs ?? silentMs ?? waitedMs) / 1000);
      /*
       * `servedAt` is app-wide - the last time any page asked the app for anything - and it can
       * predate this window. Run 53258707546 is the case: the chat window opened at 06:35:59 and
       * failed 135 seconds later, but the last answer had gone to the setup window at 06:35:25, so
       * the sentence said "the app last answered it 169 seconds ago" about a window that was 135
       * seconds old. The interval a verdict is about is the silence it measured; the other one is
       * named only when it is the same interval, which is what "since" is doing here.
       */
      if (ago > silent)
        return `Mute's window did not finish loading: nothing asked the app for anything in ${silent} seconds after this window opened. Quit Mute and open it again; Try again reloads the same window.`;
      return `Mute's window stopped being served: the app last answered it ${ago} seconds ago, and nothing has asked since. Quit Mute and open it again; Try again reloads the same window.`;
    }
    return `Mute's window did not finish loading: the page never asked the app for anything in ${silent} seconds, so nothing was served and nothing could be drawn. Quit Mute and open it again; Try again reloads the same window.`;
  }
  const seconds = Math.round(waitedMs / 1000);
  return `Mute's background service has not answered yet, ${seconds} seconds after the window opened. It is still starting: the window opens when it does. If this message stays, quit Mute and open it again.`;
}

/**
 * What the window's own load state says at the moment the deadline gives up.
 *
 * A load that never completes and never fails leaves no record at all: `did-fail-load` does not fire
 * for a navigation that simply stops, and `did-finish-load` does not fire either. Run 53258707546 is
 * the case - the chat window was created at 06:35:59.743 and the log says nothing else about it until
 * the deadline failed it 135 seconds later, so the run cannot tell a page that was still waiting on
 * the engine from a renderer that was never there. These are the three facts the browser process
 * already holds, written down at the one moment they are still true.
 */
export function loadStateLine({ loading, url, pid }) {
  const where = typeof url === 'string' && url.length > 0 ? url : 'no address';
  if (typeof pid !== 'number' || pid <= 0)
    return `It had no renderer process, and its last address was ${where}.`;
  if (loading === true) return `It was still loading ${where} (renderer process ${pid}).`;
  return `It had stopped loading ${where} (renderer process ${pid}).`;
}

/**
 * The line the startup record gets when the chat window fails. The message it carries may already
 * be a sentence ending in a full stop, and a record that reads "window.." is the smallest version
 * of the same defect as a message stating a number the code did not measure. One stop, whichever
 * side supplies it, and a question or an exclamation is an ending too.
 */
export function startupRecordLine(reason) {
  return `Chat window did not open: ${/[.!?]$/.test(reason) ? reason : `${reason}.`}`;
}

/**
 * The whole line the startup record gets, reason and load state in one sentence group.
 *
 * Two sentences rather than one: the first is about the wait the deadline measured and the second
 * about where the page had got to, and joining them with a comma would read as one claim.
 */
export function chatFailureRecord(reason, loadState) {
  return `${startupRecordLine(reason)} ${loadStateLine(loadState)}`;
}
