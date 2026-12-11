/**
 * The model step of first run. The free choice needs no account and no key: it runs on the
 * anonymous tier in `free-tier.ts`, so it is the one path a new user can take with nothing
 * installed but Docker.
 */
export const freeChoice = {
  name: 'Free, no key needed',
  hint: 'A shared free endpoint. Slower than your own key, and no account to make.',
} as const;

export const pickProviderHint = 'Pick a provider to continue';

/**
 * What the provider step says when nothing is connected, so the way past it is a choice the person
 * makes rather than a dead button. It names what skipping costs and where to fix it later.
 */
export const skipProviderNote =
  'Mute can’t answer anything until a provider is connected. You can continue now and add one later in Settings, under Models.';

/** Whether the step can go on, and the line to show while it cannot. */
export function modelStepContinue(input: { connected: boolean; free: boolean }): {
  disabled: boolean;
  hint?: string;
} {
  if (input.connected || input.free) return { disabled: false };
  return { disabled: true, hint: pickProviderHint };
}
