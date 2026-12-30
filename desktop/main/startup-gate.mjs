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
 * When the private computer is allowed to start.
 *
 * It used to start at launch, and on a fresh install at the press that begins one. Either way a
 * fresh profile's 3 GB download, gunzip and import ran beside the engine's own start on the same
 * disk: issue 1608 is the run where that starved the window, and the measured 0.10.30 first run
 * spent 108.6 s preparing the computer while the chat window opened at 14.6 s.
 *
 * So it starts on one of two signals, and neither of them competes with anything a person is
 * waiting for:
 *
 * - `need`: something reached for the computer - a workspace read, a shell command, a browser
 *   action - while it was not there. The person is already waiting on that tool, so preparing the
 *   computer now adds nothing to a wait that has started.
 * - `idle`: the first turn finished, with the window open and the answer already delivered. This is
 *   what makes an install that never uses a tool still prepare its computer, and it is the reason
 *   the checks that wait for `Local runtime prepared.` still have a line to read.
 *
 * A turn *starting* is deliberately not one of them. It was the obvious signal and it is the wrong
 * one: starting 3 GB of download and import at that moment moves the contention from the window to
 * the answer, which is a worse trade - the person would be waiting on the thing they asked for
 * instead of on a screen they can ignore.
 */
export function createComputerTrigger() {
  let settled;
  let settle;
  const wanted = new Promise((resolve) => {
    settle = (reason) => {
      if (settled) return;
      settled = reason;
      resolve(reason);
    };
  });
  return {
    wanted,
    /** Which reason answered, once one has. */
    get reason() {
      return settled;
    },
    /** A tool reached for the computer before it was ready: the person is waiting on it now. */
    need() {
      settle('need');
    },
    /** The first turn finished, so the computer can be prepared where it competes with nothing. */
    idle() {
      settle('idle');
    },
  };
}
