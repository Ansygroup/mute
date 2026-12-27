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
  /** The greeting is still being written; hold the message and send it when that clears. */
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
  /** The chat is being restarted, so there is no conversation to send into yet. */
  recovering: boolean;
}): SendGate {
  if (!input.llmReady && !input.clear) return 'refuse';
  // Checked before `recovering`: a greeting that starts while a restart is finishing is still a
  // wait, and the message is held for it rather than refused.
  if (input.welcoming) return 'wait';
  if (input.recovering) return 'refuse';
  return 'send';
}
