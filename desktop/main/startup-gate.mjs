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
