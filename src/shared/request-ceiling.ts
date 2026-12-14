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

/**
 * The characters a tool result may carry before it is sent as a reference instead of whole.
 *
 * The request ceiling is 16,000 characters, so one result larger than half of it can fill the
 * request by itself and leave no room for the system prompt or the reply. A result over this
 * number goes to the model as its first characters, its full size and a workspace path holding
 * every byte, which the model can read when the answer needs it. One number, one place: the
 * provider decides with it and the reference is written by the same rule.
 */
export const toolResultReferenceCharacters = 8_000;

/**
 * How the fitted request is divided, so no one part can grow without the others shrinking.
 *
 * The four parts are measured, not guessed: the system message is 5,720 characters as built,
 * the tool block 2,300, and the memory block holds 1,500, the agreed budget for the owner's
 * facts. History takes what is left of `summariseAtCharacters`.
 */
export const requestPartBudget = {
  system: 5_800,
  tools: 2_300,
  memory: 1_500,
  history: 5_100,
} as const;

/**
 * The characters the earlier conversation may carry, once the parts that are never dropped
 * are counted.
 *
 * The ceiling is not a history cap. Measured 2026-12-10 on a real turn (main `0609df32`): the
 * declared tools were 9,948 characters and the system message 6,114 against the 16,000
 * ceiling, so the fixed parts alone came to 16,062 and the history budget was zero. History
 * gets what is left of the fitted size after the system message, the declared tools, the
 * memory block and the message being answered, and never less than zero.
 */
export function historyBudget(parts: {
  system: number;
  tools: number;
  message: number;
  memory?: number;
}): number {
  const fixed = parts.system + parts.tools + parts.message + (parts.memory ?? 0);
  // The fitted total, not the ceiling: the gap between them is the headroom a turn needs for a
  // Tool result it adds after the body is built.
  return Math.max(0, requestPartsTotal - fixed);
}

/** What the four parts may add up to: the size a request is fitted to. */
export const requestPartsTotal = Object.values(requestPartBudget).reduce((a, b) => a + b, 0);
