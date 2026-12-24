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

export type LocalModelPhase =
  'off' | 'waiting' | 'downloading' | 'starting' | 'ready' | 'cannot-run' | 'failed';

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
  // The setup card below the composer already offers the key or the person's own server, so this
  // states the reason and leaves the choice where it lives.
  if (phase === 'cannot-run')
    return { text: message || 'This computer cannot run Mute’s own model.' };
  // A failure is the one state whose way out nothing else on the screen offers: re-read the state.
  if (phase === 'failed')
    return { text: message || 'The model on this computer did not start.', action: 'reload' };
  return null;
}
