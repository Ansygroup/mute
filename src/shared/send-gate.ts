/* What pressing send does right now: sends, waits for the greeting, or is refused.
 *
 * Two states on the first screen are not the same thing and used to be answered the same way. A
 * build with no model and none coming has to refuse and say what to add. The account's own greeting
 * on an empty thread is a wait: it is a request that ends by itself, and a message typed while it
 * runs belongs to the conversation being written, not to a person's settings.
 *
 * Kept out of the component so every branch can be read and tested without a browser. */

export type SendGate =
  /** The message goes now. */
  | 'send'
  /** A greeting or a restart is running; hold the message and send it when that clears. */
  | 'wait'
  /** Nothing can go, and the notice says why. */
  | 'refuse';

export function sendGate(input: {
  /** A model is selected and answering, or the road on this computer carries the turn. */
  llmReady: boolean;
  /** The message is the one command that runs without a model. */
  clear: boolean;
  /** The account's greeting is being written on an empty thread. */
  welcoming: boolean;
  /** A context restart is running: the thread is marked, not replaced, so the message waits for it. */
  recovering: boolean;
}): SendGate {
  if (!input.llmReady && !input.clear) return 'refuse';
  // Both windows are waits: the greeting is a request that ends by itself, and a restart marks the
  // thread and returns without replacing it. A message typed in either goes afterwards, which is
  // where the person meant it to go.
  if (input.welcoming || input.recovering) return 'wait';
  return 'send';
}

/**
 * One press, one send.
 *
 * The composer's send is live during a greeting or a restart, because those are waits rather than
 * refusals. The wait itself happens before `sending` is set - the message is not on screen yet - so
 * without a guard held from the moment the press lands, two presses both pass the gate, both wait,
 * and both send. The guard holds until the press either sends or refuses.
 */
export function createPressGate() {
  let inFlight = false;
  return async function once<T>(run: () => Promise<T>, whenBusy: T): Promise<T> {
    if (inFlight) return whenBusy;
    inFlight = true;
    try {
      return await run();
    } finally {
      inFlight = false;
    }
  };
}
