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

/** Whether the step can go on, and the line to show while it cannot. */
export function modelStepContinue(input: { connected: boolean; free: boolean }): {
  disabled: boolean;
  hint?: string;
} {
  if (input.connected || input.free) return { disabled: false };
  return { disabled: true, hint: pickProviderHint };
}
