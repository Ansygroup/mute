/*
 * A provider that answers 200 with the failure written inside the reply.
 *
 * Arena's bridge does exactly this: a rejected reCAPTCHA comes back as a normal completion whose
 * whole text is `[Error: Arena API returned 403]`, with `finish_reason: stop`. The router would
 * count that as a successful call, cache nothing, and hand the owner a sentence about an HTTP code.
 * So a reply that is only an error is a provider failure, and the chain moves to the next hop.
 *
 * The patterns are deliberately narrow. A model may legitimately write "Error:" inside a longer
 * answer, and treating that as a failure would throw away real work, so a match has to be the whole
 * reply (after trimming), not a part of it.
 */

const wholeReplyPatterns: readonly RegExp[] = [
  // `[Error: Arena API returned 403]`, and the same shape from any other bridge.
  /^\[error[: ][\s\S]*\]$/i,
  // `{"error": {...}}` returned with a 200 by a proxy that wrapped the failure.
  /^\{\s*"error"\s*:/i,
  // `Error: upstream refused the request` on its own line.
  /^error:\s*\S[\s\S]*$/i,
];

/** How long a reply may be and still count as an error message rather than an answer. */
export const errorReplyLimit = 400;

/**
 * The error text when the whole reply is an error, and null when it is an answer.
 *
 * A long reply is never an error message, even when it opens like one: a real answer that begins
 * with the word "error" is still an answer, and losing it would be worse than missing a failure.
 */
export function providerErrorInReply(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > errorReplyLimit) return null;
  for (const pattern of wholeReplyPatterns) if (pattern.test(trimmed)) return trimmed;
  return null;
}
