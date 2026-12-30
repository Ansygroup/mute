/* What the chat says about the model on the first screen.
 *
 * One rule decides every branch: say what Mute is doing, and ask the owner for something only when
 * nothing else can happen. A first run that is setting up its own model needs no button.
 *
 * The phase is the server's, the readiness is the app's, and they are read together because they
 * disagree in one case that matters: a machine with a key can carry `waiting` forever, since the
 * download never starts. Keying on the field's presence would tell that person Mute is setting up a
 * model it is not setting up.
 *
 * `off` and an absent field both fall through to the setup card the page already shows, so this
 * never adds a second way to do the same thing.
 *
 * Kept out of the component so every branch can be read and tested without a browser. */

import type { LocalModelPhase } from './models';

export type ModelNotice = {
  text: string;
  /** The one action that only this notice can offer. */
  action?: 'reload';
};

export function modelNotice(input: {
  phase?: LocalModelPhase | undefined;
  message?: string | undefined;
  /** The app's own readiness: a model is selected and answering. */
  ready: boolean;
}): ModelNotice | null {
  const { phase, message, ready } = input;
  // Readiness wins over every phase: a machine with a key can carry `waiting` forever because the
  // download never starts, and telling that person Mute is setting up a model would be a claim
  // about work that is not happening.
  if (ready) return null;
  if (phase === 'waiting') return { text: 'Mute is setting up a model on this computer.' };
  if (phase === 'downloading')
    return { text: message || 'Mute is downloading a model on this computer.' };
  if (phase === 'starting') return { text: 'Mute is starting the model on this computer.' };
  // Up and listing its model, not yet seen to answer. A wait, not a stuck screen: the probe has a
  // deadline and expiry is `failed`, which is the phase that offers the way in.
  if (phase === 'loading') return { text: 'Mute is loading the model on this computer.' };
  /*
   * The one state where no road can answer: the model cannot run here and no key is configured.
   * Saying why is not enough on a first screen, because the person is looking at a composer that
   * will not reply and a reason reads as a diagnosis rather than as something to do. So the line
   * names the way out and how long it takes, and it names the person's own action - adding a key -
   * rather than promising what Mute will do with it. The duration belongs to their minute, not to a
   * claim about Mute, which is why it is allowed here and nowhere else in this file.
   *
   * Only this phase and only when nothing is answering: the checks above return first, so a model
   * that is waiting, downloading, starting or loading never sees this line, and readiness beats all
   * of them.
   */
  if (phase === 'cannot-run')
    return {
      text: `${message || 'This computer cannot run Mute’s own model, so a message sent now will not be answered.'} Add a key, which takes about a minute, and Mute can reply.`,
    };
  // A failure is the one state whose way out nothing else on the screen offers: re-read the state.
  if (phase === 'failed')
    return { text: message || 'The model on this computer did not start.', action: 'reload' };
  return null;
}

/**
 * What the setup card says, and whether it still asks for a key.
 *
 * The card is the only thing on a first screen with no model, and until the local road existed the
 * only honest thing it could say was "choose one". While Mute is setting up its own model there is
 * nothing to choose: asking for a key would be sending someone to fix a problem they do not have.
 *
 * No sentence here names a duration. "When it is ready" is true; "in about two minutes" is a guess
 * that becomes a lie on a slow connection. The server's own message is used when it sends one, which
 * is where a byte count or a step belongs.
 */
export function modelSetupCard(input: {
  phase?: LocalModelPhase | undefined;
  message?: string | undefined;
  reconnect?: boolean;
  /** Bytes the install downloads in total, when the server reports one. */
  downloadBytes?: number;
}): { title: string; note?: string; action: boolean } {
  const { phase, message, reconnect, downloadBytes } = input;
  if (phase === 'waiting')
    return {
      title: 'Mute is setting up a model on this computer',
      note: message || 'It runs here, so nothing leaves this computer.',
      action: false,
    };
  if (phase === 'downloading')
    return {
      title: 'Mute is downloading a model on this computer',
      note:
        message ||
        (downloadBytes
          ? `${(downloadBytes / 1e9).toFixed(1)} GB in total, once. It runs here afterwards.`
          : 'It runs here afterwards, so nothing leaves this computer.'),
      action: false,
    };
  if (phase === 'starting')
    return {
      title: 'Mute is starting the model on this computer',
      note: message || 'This takes a moment.',
      action: false,
    };
  if (phase === 'loading')
    return {
      title: 'Mute is loading the model on this computer',
      note: message || 'This takes a moment.',
      action: false,
    };
  /*
   * The unkeyed first screen where nothing can answer. The composer stays, because a stranger who
   * is walled out of the free try never finds out what Mute is, and because preparing the computer
   * pays minutes and still does not answer. What changes is the card: it says what will happen to a
   * message sent now, and it names the one thing to do about it and how long that takes. The
   * duration is the person's minute spent getting a key, not a promise about Mute, which is why it
   * is allowed here and nowhere else in this file.
   */
  if (phase === 'cannot-run')
    return {
      title: 'Mute cannot answer on this computer yet',
      note: `${message ? `${message} ` : ''}A message sent now will not be answered. Add a key, which takes about a minute, and Mute can reply.`,
      action: true,
    };
  return {
    title: reconnect ? 'Reconnect your model to keep chatting' : 'Choose a model to start chatting',
    action: true,
  };
}
