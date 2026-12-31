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
import { firstScreenStart } from './onboarding-model';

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
  // `waiting` is not "setting up" on this tree: `localModelReport` maps `not-installed` to it, so it
  // means wanted, nothing installed, nothing started. Saying Mute is setting up a model would be a
  // claim about work that is not happening, and the setup card below already names the next step.
  if (phase === 'downloading')
    return { text: message || 'Mute is downloading a model on this computer.' };
  if (phase === 'starting') return { text: 'Mute is starting the model on this computer.' };
  // Up and listing its model, not yet seen to answer. A wait, not a stuck screen: the probe has a
  // deadline and expiry is `failed`, which is the phase that offers the way in.
  if (phase === 'loading') return { text: 'Mute is loading the model on this computer.' };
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
 * What a reply that carries a model failure may say, from what the person can do about it.
 *
 * A machine that cannot answer has nothing to fail at: the reply never reached a model, so a card
 * describing a provider's refusal tells the person something broke when the truth is that nothing
 * is set up. It is the same lie as a voice control offered on a machine with no key, one layer
 * over, and it is worse in one way - it is a sentence the person reads, so it sends them looking
 * for a fault that does not exist.
 *
 * Three answers, and only the first is a failure: something can answer, so describe what went
 * wrong; nothing can answer and nothing is on its way, so point at the way in with the setup card's
 * own words; Mute is setting up its own model, so say neither until setup finishes.
 */
export type ModelFailureNotice =
  | { kind: 'failure' }
  | { kind: 'failure-and-setup'; title: string; note?: string }
  | { kind: 'setup'; title: string; note?: string }
  | { kind: 'quiet' };

export function modelFailureNotice(input: {
  /** Whether Mute can answer at all, from `answerableFrom` in the voice lib. */
  answerable: boolean;
  phase?: LocalModelPhase | undefined;
  reconnect?: boolean;
}): ModelFailureNotice {
  // A model that can answer may still fail at a turn, and that failure is the thing to describe.
  // Readiness wins over the phase for the reason `modelNotice` gives: a machine with a key carries
  // `waiting` for ever, because its download never starts, and its provider failures are real.
  if (input.answerable) return { kind: 'failure' };
  // Setting up is not stuck. The card above the composer already says what is happening, and a
  // pointer to a key would ask for something the person does not need while it happens.
  //
  // `waiting` is not in this list, and it is the entry that needed reading the tree rather than the
  // vocabulary: `localModelReport` maps `not-installed` to `waiting`, and this branch is only
  // reached when nothing can answer, so `waiting` here means wanted, nothing installed, nothing
  // started. That machine is the keyless first run this whole notice exists for.
  if (input.phase === 'downloading' || input.phase === 'starting' || input.phase === 'loading')
    return { kind: 'quiet' };
  // Nothing can answer and nothing is on its way: the setup card's own title, so the sentence the
  // person reads under the reply is the one they already saw on the first screen.
  // A road with nothing on it and a road switched off lead the person to the same next step, so
  // they get the same sentence: choose a model. Two sentences for one next step is how a product
  // starts sounding like two products.
  // The sentence the person already read on the first screen, word for word: a reconnect has its
  // own heading because it already knows which model it wants, and everything else starts on the
  // model that runs on this computer.
  const title = input.reconnect
    ? modelSetupCard({ phase: input.phase, reconnect: true }).title
    : firstScreenStart.title;
  // Mute's own model did not start. Something was attempted and broke, and the way out is still
  // the way in, so the person gets both: what failed, and where to go from here.
  if (input.phase === 'failed') return { kind: 'failure-and-setup', title };
  // This machine cannot run Mute's own model. That is a different sentence from "you have not set
  // one up", and a person whose machine cannot run it should not be told to try turning it on.
  if (input.phase === 'cannot-run')
    return {
      kind: 'setup',
      title,
      note: "Mute's own model cannot run on this machine. Add a key and it will answer with a provider instead.",
    };
  return { kind: 'setup', title };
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
  // `waiting` is not here for the same reason: it is the wire name for `not-installed`, so the card
  // names the next step - choose a model - instead of asking the person to wait for work that is
  // not happening.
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
