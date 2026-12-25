/* The live panel's words, as data. Pure: no React, no stylesheet, no server, so the
   mapping from the work's status to what the panel says can be tested on its own.

   The rule these words keep: they never guess. A screen that is not there is a
   sentence, and a thread that did not stop is said to be running. */

export type LiveMachineState = {
  name: string;
  /** What the machine is doing, from the work's own status. */
  note: string;
  /** Whether the work can be stopped right now, which is when Stop is offered. */
  stoppable: boolean;
  /** Whether the owner has the machine, which replaces Stop with the way back. */
  handoff: boolean;
};

/** Whether this status means work is still in flight. */
export function running(status: string | undefined) {
  return status === 'running' || status === 'queued' || status === 'waiting';
}

/** What the panel says the machine is doing. */
export function machineState(
  status: string | undefined,
  name: string,
  handoff: boolean,
): LiveMachineState {
  if (handoff) return { name, note: 'You have it', stoppable: false, handoff: true };
  if (status === 'running' || status === 'queued')
    return { name, note: 'Mute is working here', stoppable: true, handoff: false };
  if (status === 'waiting')
    return { name, note: 'Waiting for you', stoppable: true, handoff: false };
  return { name, note: 'Nothing is running now', stoppable: false, handoff: false };
}

/** The promise the panel makes under the screen, in the drawing's own words. */
export const liveMachineSaid = 'Its own mouse and keyboard. Yours is never taken.';
export const liveMachineSaidOwnMachine =
  'Its own machine, with its own mouse and keyboard. Yours is never taken.';
export const liveMachineEmpty = 'The screen appears when Mute uses it.';
/** A machine is in use, but its screen is not coming back: paused for a sign-in, or gone. */
export const liveMachineScreenMissing = 'The screen is not showing right now.';
export const liveMachineHandoffEmpty = 'You are on it. Mute waits until you give it back.';
export const liveMachineStillRunning = 'Mute is still working on it. Nothing was stopped.';
