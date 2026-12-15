/**
 * The last time a provider said "too much, wait", so a turn that ends can name it.
 *
 * Measured 2026-12-15: a turn hit Groq's 429 four times in twenty-three seconds (per-minute
 * tokens, not request count) and the owner was told "This turn made 2 model calls and the free
 * tier allows 1". That is the same defect #790 fixed for the workspace: the cap message named
 * the wrong cause, and the owner has no way to tell a rate limit from a broken workspace from a
 * provider that is down.
 */
export type ProviderLimit = {
  provider: string;
  model: string;
  retryAfterMs?: number;
};

let limits = 0;
let lastLimit: ProviderLimit | undefined;

export function noteProviderLimit(limit: ProviderLimit) {
  limits += 1;
  lastLimit = limit;
}

export function providerLimits(): { count: number; last?: ProviderLimit } {
  return { count: limits, last: lastLimit };
}

/** What to say about a limit seen since `baseline`, or nothing. */
export function limitSince(baseline: number): ProviderLimit | undefined {
  const now = providerLimits();
  return now.count > baseline ? now.last : undefined;
}

export function limitMessage(limit: ProviderLimit): string {
  const wait = limit.retryAfterMs
    ? ` It asked for ${Math.max(1, Math.round(limit.retryAfterMs / 1000))} seconds before the next one.`
    : '';
  return `The provider ${limit.provider} refused with 429 (rate limit) on ${limit.model}, and that is why this turn could not finish.${wait}`;
}
