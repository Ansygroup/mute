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
  // It answered, and said nothing: reasoning with no text. Naming that is the whole point of the
  // phase, so this states it rather than calling the model broken or claiming it is ready.
  if (phase === 'reasoning-only')
    return {
      text:
        message ||
        'The model on this computer produced reasoning and no answer, so Mute cannot use it yet.',
      action: 'reload',
    };
  // The setup card below the composer already offers the key or the person's own server, so this
  // states the reason and leaves the choice where it lives.
  if (phase === 'cannot-run')
    return { text: message || 'This computer cannot run Mute’s own model.' };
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
  return {
    title: reconnect ? 'Reconnect your model to keep chatting' : 'Choose a model to start chatting',
    action: true,
  };
}
