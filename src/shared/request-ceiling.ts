/**
 * The ceiling one request is built to, and the point where a session stops dropping turns.
 *
 * The same two numbers are read in two places that may not import each other: the server
 * fits every request to them, and the provider decides from them when older turns should be
 * summarised instead of dropped. They live here so the guard and the trigger cannot drift.
 */

/** The most a request may carry to a provider that refuses a body over its budget. */
export const REQUEST_HARD_LIMIT = 16_000;

/**
 * The share of the provider's ceiling a request is built to.
 *
 * A request that lands exactly on the ceiling has no room for a tool result or an extra
 * message the turn adds after the body is built, so it is fitted to 92% of the ceiling and
 * the rest is headroom.
 */
export const requestTargetShare = 0.92;

/**
 * The characters a measured request may carry before older turns are summarised.
 *
 * This is the number the request guard itself aims at, not a token estimate: a request is
 * summarised at exactly the size it is fitted to, so the two cannot disagree.
 */
export const summariseAtCharacters = Math.floor(REQUEST_HARD_LIMIT * requestTargetShare);

/**
 * Whether a measured request is large enough that its older turns should be summarised.
 * An unmeasured session (undefined) is left alone: a guess is worse than waiting one turn.
 */
export function needsSummary(characters: number | undefined): boolean {
  return (
    characters !== undefined && Number.isFinite(characters) && characters > summariseAtCharacters
  );
}
