/**
 * The wait a provider names in its own refusal, and whether a retry may ignore it.
 *
 * Measured 2026-12-15: one leg turn asked Groq again four times in twenty-three seconds while the
 * provider had said "Please try again in ...", spent the minute's token budget on its own retries,
 * and ended with "This turn made 2 model calls and the free tier allows 1". The retry policy waits
 * a fixed delay and never read the number the provider gave, so the retries landed inside the very
 * window they were told about.
 */

/** A duration written as "7.5s", "40s", "1m30s", "2 minutes", or a bare number of seconds. */
export function durationMs(text: string): number | undefined {
  const compound = /(\d+(?:\.\d+)?)\s*m\s*(\d+(?:\.\d+)?)\s*s/i.exec(text);
  if (compound) return Math.round(Number(compound[1]) * 60_000 + Number(compound[2]) * 1000);
  const minutes = /(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b/i.exec(text);
  const seconds = /(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/i.exec(text);
  const total =
    (minutes ? Number(minutes[1]) * 60_000 : 0) + (seconds ? Number(seconds[1]) * 1000 : 0);
  if (total > 0) return Math.round(total);
  return undefined;
}

/**
 * The wait a provider named in a failure message, in milliseconds, or nothing.
 *
 * Only the phrases a provider uses for its own pacing are read, so a message that merely contains
 * a number is not mistaken for a wait.
 */
export function namedWaitMs(message: string | undefined): number | undefined {
  if (!message) return undefined;
  const after = /(?:try again|retry|wait)\s*(?:in|after)?\s*(.{1,24})/i.exec(message);
  return durationMs(after?.[1] ?? '') ?? durationMs(message);
}

/**
 * Whether the turn may retry the same road after this failure.
 *
 * A named wait is taken at its word: retrying inside it is what spent the budget, and the turn's
 * own budget is shorter than any wait worth waiting for.
 */
export function mayRetryAfterFailure(input: {
  enabled: boolean;
  attempt: number;
  maxRetries: number;
  failure?: string;
}): boolean {
  if (!input.enabled || input.attempt >= input.maxRetries) return false;
  return namedWaitMs(input.failure) === undefined;
}
