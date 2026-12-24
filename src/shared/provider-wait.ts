/**
 * The wait a provider names in its own refusal, and whether a retry may ignore it.
 *
 * Measured 2026-12-15: one leg turn asked Groq again four times in twenty-three seconds while the
 * provider had said "Please try again in ...", spent the minute's token budget on its own retries,
 * and ended with "This turn made 2 model calls and the free tier allows 1". The retry policy waits
 * a fixed delay and never read the number the provider gave, so the retries landed inside the very
 * window they were told about.
 */

/** A duration written with a unit: "7.5s", "40s", "1m30s", "2 minutes". */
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
 * A bare number of seconds, read only where the sentence itself promised a wait.
 *
 * The number is never read from a whole message: "Requested 12913 tokens" carries no wait, and
 * treating it as one would refuse every retry that failure deserves.
 */
function bareSecondsMs(text: string | undefined): number | undefined {
  const found = /^\s*(\d+(?:\.\d+)?)\s*(?:[.,;:)]|$)/.exec(text ?? '');
  if (!found) return undefined;
  const ms = Math.round(Number(found[1]) * 1000);
  return ms > 0 ? ms : undefined;
}

/**
 * The wait a provider named in a failure message, in milliseconds, or nothing.
 *
 * Only the phrases a provider uses for its own pacing are read, so a message that merely contains
 * a number is not mistaken for a wait.
 */
export function namedWaitMs(message: string | undefined): number | undefined {
  if (!message) return undefined;
  // A header-shaped wait: providers write "retry_after=864" and "Retry-After: 120", where the
  // Number carries no unit, and the message that named 864 seconds on 2026-12-15 was read as none.
  const header = /\bretry[-_ ]?after\s*[:=]\s*(\d+(?:\.\d+)?)/i.exec(message);
  if (header) return bareSecondsMs(header[1]);
  const after = /(?:try again|retry|wait)\s*(?:in|after)?\s*(.{1,24})/i.exec(message);
  return durationMs(after?.[1] ?? '') ?? bareSecondsMs(after?.[1]) ?? durationMs(message);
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

/**
 * The retry settings for a turn.
 *
 * A turn that may make one model call cannot afford a retry: the retry is the second call, and the
 * turn then ends on the cap instead of the provider's own reason. Measured 2026-12-15, four 429s in
 * twenty-three seconds on the free tier, each retry inside the window the provider named
 * (`retry_after=864`), and the owner read "This turn made 2 model calls and the free tier allows 1".
 */
export function retrySettingsFor(input: { singleCall: boolean; hasBackups: boolean }) {
  return {
    enabled: true,
    baseDelayMs: 4000,
    // Only a one-call turn is changed here. Every other shape keeps exactly what it had, including
    // Leaving maxRetries unset when there is nothing to fall back to, because the library's own
    // Default is what a provider that fails once and answers on the retry relies on.
    ...(input.singleCall ? { maxRetries: 0 } : input.hasBackups ? { maxRetries: 1 } : {}),
  };
}
