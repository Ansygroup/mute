// The chat window loads the engine's own origin, so it can only be created once the engine is
// serving on that port. Before that the renderer gets a connection refused, and the window's own
// 30 second deadline then reports "Mute could not open" for an app that is still opening: a cold
// first launch on a slow Windows runner did exactly that, on the no-key path, while the engine
// was still allowed up to ten minutes to start.
//
// The gate is a function rather than a condition inside showEngine because the case that broke
// is the one no screen asserted: onboarding not finished, welcome passed, engine still starting.
// `pastWelcome` is exported on its own so the deferred half can ask the same question: the gate
// blocks the window while the engine starts, and finishEnginePreparation opens it again when the
// engine is ready. If those two ever disagree the app opens late or, worse, never opens.
export function pastWelcome({ onboardingCompleted, welcomePassed }) {
  return Boolean(onboardingCompleted || welcomePassed);
}

export function shouldOpenChatWindow({
  enginePreferencesReady,
  engineOrigin,
  engineReady,
  onboardingCompleted,
  welcomePassed,
}) {
  if (!enginePreferencesReady || !engineOrigin) return false;
  if (!engineReady) return false;
  return pastWelcome({ onboardingCompleted, welcomePassed });
}

/**
 * The handoff out of Welcome, as one question with three answers.
 *
 * A first install has two things arriving in the same second: the person pressing Get started (which
 * saves `continued` to disk and then calls prepare) and the engine finishing its preparation. The
 * old code answered the question only from the engine's side: transferWelcome returned silently
 * when the saved welcome was not continued yet, pastWelcome stayed false, and nothing opened the
 * chat window afterwards - the person was left on "Mute is running on your computer." with only
 * Connect to a server, and no retry. Whichever of the two arrives second now asks this again, so
 * the outcome no longer depends on which one wins.
 *
 * - `done`: the handoff already happened (onboarding finished or the welcome passed).
 * - `wait`: the engine is not ready, or the choice is not on disk yet. The other arrival asks again.
 * - `transfer`: both halves are in, so the handoff runs.
 */
export function welcomeTransferStep({
  enginePreferencesReady,
  onboardingCompleted,
  welcomePassed,
  welcomeContinued,
}) {
  if (onboardingCompleted || welcomePassed) return 'done';
  if (!enginePreferencesReady) return 'wait';
  if (!welcomeContinued) return 'wait';
  return 'transfer';
}

/**
 * The first screen, as one answer with four reasons.
 *
 * The chat window is not the only thing that means the person is with us: pressing Get started is
 * them telling the app they want it, and on a fresh profile it is the only thing that can happen
 * first, because the chat window itself is gated on the welcome handoff that the press begins.
 * Waiting only for the window therefore waits on something the gate forbids, and the two sides
 * deadlock until the timer: a fresh first run where nobody presses the button burns the full bound
 * before the runtime starts, on every platform. That is issue 1608's bound doing its job while the
 * ordering underneath it is wrong.
 *
 * - `opened`: the chat window presented. The design.
 * - `asked`: the person asked for the app. The computer starts now, not after a window appears.
 * - `failed`: the window could not open, so the computer starts anyway.
 * - `timeout`: neither happened within the bound, which stays as the last resort for a machine that
 *   cannot show a window at all.
 */
export function waitForFirstScreen({
  chatWindowPresented,
  askedForApp,
  timeoutMs,
  /*
   * The last resort is a timer, and a test that waits for a real one is measuring the runner rather
   * than the gate: the timer is unref'd, so on a node whose loop empties first the promise never
   * settles and the case is cancelled instead of failing. Injectable so a case can fire it itself
   * and assert the answer. Production passes nothing and gets setTimeout, unref'd as before.
   */
  armTimeout = (fire, ms) => setTimeout(fire, ms),
}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (reason) => {
      if (settled) return;
      settled = true;
      resolve(reason);
    };
    void chatWindowPresented.then(done);
    void askedForApp.then(() => done('asked'));
    armTimeout(() => done('timeout'), timeoutMs).unref?.();
  });
}
