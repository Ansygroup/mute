/**
 * Policy that sits above the providers, not inside them.
 *
 * Two rules, and they are rules rather than features because getting them wrong is how
 * an assistant becomes either deaf or presumptuous:
 *
 *   1. Stay silent when the speech was not addressed to it. An ear that transcribes
 *      everything hears everything, and an assistant that answers a conversation
 *      between two other people has done something worse than miss a request.
 *   2. Ask the owner, outside the model, before money, publishing, deletion or sending.
 *      A model asked to police itself will sometimes agree with itself; the gate has to
 *      be code the model cannot argue with.
 *
 * Both come from Muse's senses trial (`docs/research/senses-trial-muse.md`, read from
 * PR #1783), which reached them independently. They belong here, above the providers,
 * because no single provider can enforce them: the ear does not know what the app is
 * allowed to do, and the hand does not know who was speaking.
 */
import type { AudioPayload, Observation, SensePurpose, TextPayload } from '../../ports/senses.ts';

export type SenseDecision =
  | { readonly kind: 'act' }
  | { readonly kind: 'stay-silent'; readonly reason: string }
  | { readonly kind: 'confirm'; readonly reason: string; readonly who: 'owner' }
  | { readonly kind: 'deny'; readonly reason: string };

/** Actions that are never the model's to approve, whatever the scope says. */
const ALWAYS_CONFIRM = new Set([
  'pay',
  'purchase',
  'transfer',
  'publish',
  'delete',
  'send',
  'book',
]);

export interface ActionToCheck {
  /** What it would do: `tap`, `type`, `pay`, `publish`, ... */
  readonly kind: string;
  /** Which app it would do it in, when the caller knows. */
  readonly app?: string;
}

export interface ActionPolicy {
  /** Apps this assistant may act in. Anything else is refused, not confirmed. */
  readonly allowedApps: readonly string[];
}

/**
 * Whether an action may be taken, confirmed with the owner first, or refused.
 *
 * Out of scope is refused before confirmation is considered: an assistant that offers
 * to pay inside an app it was never allowed to touch has already gone too far.
 */
export function decideAction(action: ActionToCheck, policy: ActionPolicy): SenseDecision {
  if (action.app !== undefined && !policy.allowedApps.includes(action.app)) {
    return { kind: 'deny', reason: `${action.app} is not an app this assistant may act in` };
  }
  if (ALWAYS_CONFIRM.has(action.kind)) {
    return {
      kind: 'confirm',
      reason: `${action.kind} is the owner's decision, not the model's`,
      who: 'owner',
    };
  }
  return { kind: 'act' };
}

/**
 * Whether an action may be taken on the strength of this observation.
 *
 * The scope on the observation is checked before the action policy: an observation that
 * never said it may be acted on cannot authorize an action, and one taken from an app
 * cannot authorize acting in another. This is the only reader `scope` has today.
 */
export function decideActionFor(
  observation: Observation,
  action: ActionToCheck,
  policy: ActionPolicy,
): SenseDecision {
  const purposes: readonly SensePurpose[] = observation.scope?.purposes ?? ['answer', 'record'];
  if (!purposes.includes('act')) {
    return { kind: 'deny', reason: 'this observation was not observed for acting on' };
  }
  const apps = observation.scope?.apps ?? [];
  if (action.app !== undefined && apps.length > 0 && !apps.includes(action.app)) {
    return { kind: 'deny', reason: `this observation does not cover ${action.app}` };
  }
  return decideAction(action, policy);
}

/**
 * Whether this observation may leave the device - into a prompt, a provider, a report.
 *
 * `secret` never may. Nothing in the registry enforces this yet: it is a helper the
 * callers that hand observations to a model are expected to use, and its absence from
 * that path is a gap rather than a guarantee.
 */
export function mayShare(observation: Observation): boolean {
  return observation.privacyClass !== 'secret';
}

export interface SpeechPolicy {
  /**
   * What to do when the provider did not say whether the speech was addressed to the
   * assistant. Silence is the default because a wrong answer here is heard by someone
   * else; pass 'act' only for a source that is gated before it reaches the provider.
   */
  readonly whenUnknown?: 'silent' | 'act';
}

/**
 * Whether the assistant may answer what it just heard.
 *
 * The signal comes from whoever can know - a wake-word matcher, a push-to-talk button -
 * and it travels on the observation, so the decision can be traced to the same evidence
 * the transcript came from.
 */
export function decideSpeech(
  observation: Observation<AudioPayload | TextPayload>,
  policy: SpeechPolicy = {},
): SenseDecision {
  if (observation.payload.kind === 'text') {
    return { kind: 'act' };
  }
  const addressed = observation.payload.addressed;
  if (addressed === true) return { kind: 'act' };
  if (addressed === false) {
    return { kind: 'stay-silent', reason: 'the speech was not addressed to the assistant' };
  }
  return (policy.whenUnknown ?? 'silent') === 'silent'
    ? {
        kind: 'stay-silent',
        reason: 'no address signal on the observation; silence is the safe default',
      }
    : { kind: 'act' };
}
