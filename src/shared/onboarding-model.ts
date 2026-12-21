/**
 * The model step of first run. A key is the way in. The keyless tier answers only very short
 * Messages - measured 2026-12-21: 27 characters answered, 39 refused with a 400 that names a
 * Model instead of the length - so it cannot carry a turn and is no longer offered here.
 */
export const freeChoice = {
  name: 'Free key, no card needed',
  hint: 'A free key from Groq answers in a few seconds, and it stays on this machine.',
} as const;

/**
 * What the chat says when nothing can answer yet. A key is the only road that carries a real turn,
 * So the way out is offered where the person meets the dead end, with the place to get one named.
 */
export const freeEndpointNote =
  'Mute needs a key before it can answer. A free one from Groq takes a minute: open console.groq.com/keys, create it, and paste it in Settings under Models.';

export const freeEndpointAction = 'Connect a key';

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
