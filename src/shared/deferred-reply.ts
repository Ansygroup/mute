/**
 * A reply that only promises to do the work is not a result.
 *
 * "I'll retry in a moment" and "I'm unable to access the workspace files right now" both read
 * As answers and both leave the owner with nothing, so a turn that ends on one is recorded as a
 * Failure with the phrase that gave it away instead of as a success.
 */
const promises: Array<{ phrase: RegExp; cause: string }> = [
  { phrase: /\bi'?ll retry\b/i, cause: 'promised a retry' },
  { phrase: /\bi'?ll try again\b/i, cause: 'promised a retry' },
  { phrase: /\bretry in a moment\b/i, cause: 'promised a retry' },
  { phrase: /\b(i'?m|i am) trying to\b/i, cause: 'reported an attempt without an outcome' },
  {
    phrase: /\bunable to access\b[^.]{0,80}\bright now\b/i,
    cause: 'reported no access and stopped',
  },
  { phrase: /\btry again later\b/i, cause: 'deferred to a later attempt' },
  {
    phrase: /\b(i'?ll|i will) (?:carry on|continue) (?:from here|after)\b/i,
    cause: 'left the work unfinished',
  },
];

/** The named cause when a reply only promises the work, and nothing when it answers. */
export function deferredReply(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 400) return undefined;
  // A turn that stopped at the model-call cap says "I will carry on from here", which also reads
  // As a promise. The cap is the cause and the record has to name it, so the specific phrase wins
  // Over the general one: measured 2026-12-15, five production turns were recorded as promises
  // When every one of them had stopped at the cap.
  if (unfinishedReply(trimmed)) return undefined;
  for (const { phrase, cause } of promises) if (phrase.test(trimmed)) return cause;
  return undefined;
}

/**
 * A turn stopped by the model-call cap says so in its own words. That reply ran tools, so it
 * Would pass the check above, and it is still not a result: the work stopped in the middle.
 */
const unfinished: Array<{ phrase: RegExp; cause: string }> = [
  { phrase: /\bthe request is not finished\b/i, cause: 'stopped at the model-call cap' },
  { phrase: /\bsend "?continue"? and i will carry on\b/i, cause: 'stopped at the model-call cap' },
];

/** The named cause when a turn ended with its work still open, and nothing when it finished. */
export function unfinishedReply(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  for (const { phrase, cause } of unfinished) if (phrase.test(trimmed)) return cause;
  return undefined;
}
