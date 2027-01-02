/*
 * The settings window's load, as something that can be waited on even when there is nothing to wait
 * for yet.
 *
 * `showSettings` creates the window and assigns `setupWindowLoaded` a few statements later. A second
 * call that arrives in that gap - a re-entrant open, an event raised while the window is being made -
 * took the early path and did `setupWindowLoaded.then(...)` on `undefined`, which throws inside the
 * app and takes the caller with it. The window existed, so the code that answers "wait for its load"
 * ran; the load simply had not been assigned.
 *
 * A window with no load yet has nothing to wait for, and that is what this returns.
 */

/**
 * @param {Promise<unknown> | undefined} loaded
 * @returns {Promise<unknown>}
 */
export function windowLoadPromise(loaded) {
  return loaded && typeof loaded.then === 'function' ? loaded : Promise.resolve();
}
