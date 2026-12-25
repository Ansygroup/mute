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
}) {
  const waitedMs = now - openedAt;
  if (waitedMs >= capMs) return { verdict: 'fail', listened, waitedMs };
  if (!listened) return { verdict: 'wait', listened, waitedMs };
  const sinceListeningMs = now - (listeningAt ?? openedAt);
  if (sinceListeningMs >= graceMs) return { verdict: 'fail', listened, waitedMs, sinceListeningMs };
  return { verdict: 'wait', listened, waitedMs };
}

/** What the person is told when the window did not present, and what would actually help. */
export function renderFailureMessage({ listened, waitedMs }) {
  const seconds = Math.round(waitedMs / 1000);
  return listened
    ? `Mute's window did not finish loading, ${seconds} seconds after the background service answered. Quit Mute and open it again; Try again reloads the same window.`
    : `Mute's background service has not answered yet, ${seconds} seconds after the window opened. It is still starting: the window opens when it does. If this message stays, quit Mute and open it again.`;
}
