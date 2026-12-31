import type { LocalModelPhase } from './models';

/**
 * The model step of first run. A key is the way in.
 *
 * The keyless road cannot carry a turn: its request budget is 27 characters (measured 2026-12-21)
 * and Mute's own prompt is thousands, so a turn that reached it was skipped for size and ended in
 * "no provider can serve" (first-run walk, 2026-12-22). Offering it as a way past this step would
 * hand a stranger a failure screen, so the step says a key is needed, names a free one, and keeps
 * the keyless limit to one honest sentence instead of a button that cannot finish.
 */
export const keyChoice = {
  hint: 'A free key from Groq answers in a few seconds, and it stays on this machine.',
} as const;

export const freeEndpointStepNote =
  'There is also a keyless free endpoint. It answers very short messages only, so it cannot carry a conversation.';

export const pickProviderHint = 'Pick a provider to continue';

/**
 * What the provider step says when nothing is connected, so the way past it is a choice the person
 * makes rather than a dead button. It names what skipping costs and where to fix it later.
 */
export const skipProviderNote =
  'Mute can’t answer anything until a provider is connected. You can continue now and add one later in Settings, under Models.';

/** Whether the step can go on, and the line to show while it cannot. */
export function modelStepContinue(input: { connected: boolean }): {
  disabled: boolean;
  hint?: string;
} {
  if (input.connected) return { disabled: false };
  return { disabled: true, hint: pickProviderHint };
}

/**
 * What the chat says when nothing can answer yet: the same story as the model step, told once,
 * with the place to get a free key named where the person meets the dead end.
 */
export const freeEndpointNote =
  'Mute needs a key before it can answer. A free one from Groq takes a minute: open console.groq.com/keys, create it, and paste it in Settings under Models. The keyless free endpoint answers only very short messages and cannot carry a conversation.';

export const freeEndpointAction = 'Add a key';

/**
 * The model step's opening line, when the local road is already being built.
 *
 * The step exists to get a key, and every other state keeps it: absent, off, ready, cannot-run and
 * failed all leave the key as the way forward. While Mute is setting up its own model it is not: the
 * download is the thing that makes the key unnecessary, and telling a stranger to go and get one at
 * that moment is the road looking accidental at the only moment it has to look deliberate.
 *
 * Returns null when the key line stands.
 */
export function brainOpeningLine(
  localModel: { phase?: LocalModelPhase | undefined; message?: string | undefined } = {},
): string | null {
  const { phase, message } = localModel;
  const settingUp = phase === 'waiting' || phase === 'downloading' || phase === 'starting';
  if (!settingUp) return null;
  return (
    message ||
    'Mute is setting up a model on this computer. It runs here, so there is no key to add, and nothing leaves this machine.'
  );
}
