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
 * What the pointer beside a failure card says: the same story as the model step, told once, with
 * the place to get a free key named where the person meets the dead end.
 */
export const freeEndpointNote =
  'Mute needs a key before it can answer. A free one from Groq takes a minute: open console.groq.com/keys, create it, and paste it in Settings under Models. The keyless free endpoint answers only very short messages and cannot carry a conversation.';

/**
 * The first screen when nothing can answer yet. The local road leads: the model runs on this
 * computer, so there is no key to fetch and nothing leaves the machine. The key is the second
 * option, named once underneath, and where it comes from and what the keyless endpoint cannot do
 * stay behind the button, on Settings > Models, where every provider names its key page
 * (models.ts `keyUrl`) and the free endpoint's limit is stated in full (free-tier.ts
 * `freeTierSettings.note`). Nothing is dropped, only moved: a first screen says one thing and
 * offers one step.
 */
export const firstScreenStart = {
  title: "Start with Mute's model",
  line: 'It runs on this computer. No key, and nothing leaves it.',
  action: "Use Mute's model",
  alternative: 'Or add a free Groq key if you want a larger model.',
} as const;

export const freeEndpointAction = 'Add a key';
