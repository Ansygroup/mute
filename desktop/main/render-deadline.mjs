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

export const RENDER_GRACE_MS = 30_000;
export const RENDER_CAP_MS = 10 * 60_000;
/** The most the grace may scale to. Past this the machine is not slow, it is not going to work. */
export const RENDER_GRACE_CEILING_MS = 120_000;

/**
 * How long the renderer gets after the service answers.
 *
 * A flat grace fails the machine that is slower everywhere, not just at the one step it was measured
 * on: the red run above took 26.3 seconds to listen against 7.0 on a green one, so a renderer on
 * that machine is late by the same factor. So the grace follows the machine's own time to listen -
 * twice it, which gives a 7-second start the 30-second floor and a 26-second start 52 - and it is
 * capped at two minutes, because past that the wait is no longer a setup experience. An unbounded
 * rule would turn "be patient on slow hardware" into "wait for ever on broken hardware", and the
 * second is the failure a first screen must not have.
 */
export function renderGraceMs({
  listeningAt,
  openedAt,
  graceMs = RENDER_GRACE_MS,
  ceilingMs = RENDER_GRACE_CEILING_MS,
}) {
  const listenedForMs = Math.max(0, (listeningAt ?? openedAt) - openedAt);
  return Math.min(Math.max(graceMs, 2 * listenedForMs), ceilingMs);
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
  graceMs = RENDER_GRACE_MS,
  capMs = RENDER_CAP_MS,
  ceilingMs = RENDER_GRACE_CEILING_MS,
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
  const sinceListeningMs = now - (listeningAt ?? openedAt);
  const grace = renderGraceMs({ listeningAt, openedAt, graceMs, ceilingMs });
  if (sinceListeningMs >= grace) return { verdict: 'fail', listened, waitedMs, sinceListeningMs };
  return { verdict: 'wait', listened, waitedMs, sinceListeningMs };
}

/**
 * What the person is told when the window did not present, and what would actually help.
 *
 * Each sentence states the interval it is about, measured: the wait since the window opened while
 * the service has not answered, and the wait since it answered once it has. Reporting one interval
 * with the other's name is how a 31-second wait gets printed as 630 seconds.
 */
export function renderFailureMessage({ listened, waitedMs, sinceListeningMs }) {
  if (listened) {
    const since = Math.round((sinceListeningMs ?? waitedMs) / 1000);
    return `Mute's window did not finish loading, ${since} seconds after the background service answered. Quit Mute and open it again; Try again reloads the same window.`;
  }
  const seconds = Math.round(waitedMs / 1000);
  return `Mute's background service has not answered yet, ${seconds} seconds after the window opened. It is still starting: the window opens when it does. If this message stays, quit Mute and open it again.`;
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
