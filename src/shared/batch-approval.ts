/*
 * Whether a batch of tool calls needs the owner's answer before any of it runs.
 *
 * Two rules, both fail-closed:
 *
 * 1. A call is read-only only when the allowlist says so. Everything else - a tool nobody classified,
 *    a new tool, an action this build has never seen - counts as mutating.
 * 2. The answer is computed for the whole batch before the first call runs. A batch that is decided
 *    call by call can half-execute: the first two mutations land, the third raises a question, and the
 *    owner is looking at a card describing work that has already partly happened.
 */
export type BatchCall = { action: string; args?: Record<string, unknown> };

export type BatchVerdict = { approval: false } | { approval: true; at: number; action: string };

/**
 * `reads` answers whether one call is read-only, and it must be the same predicate the single-call
 * gate uses: two answers to "is this a read" is how a batch gets a different verdict from the call
 * inside it.
 */
export function batchApproval(
  calls: BatchCall[],
  reads: (call: BatchCall) => boolean,
): BatchVerdict {
  for (const [index, call] of calls.entries())
    if (!reads(call)) return { approval: true, at: index, action: call.action };
  return { approval: false };
}
