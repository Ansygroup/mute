/**
 * How many model calls one turn may make.
 *
 * The free tier counts replies, not seconds: one call a turn is about a hundred turns a day,
 * three calls a turn is about thirty-three, and nine is eleven. That is why the cap is one.
 * Measured 2026-12-14 on the real server: a keyless turn spent its one provider slot on
 * memory-select and summarisation calls, took a 429 and a status 0, and the answer request
 * reached a chain that had already gone cold at 70.3 s.
 *
 * One call is enough because a keyless turn declares no tools (src/runtime/index.ts:1260), so
 * there is no tool result to come back for. A turn that wants more stops with a reply that says
 * what was done and what is left. A keyed provider is not limited here.
 */
export const defaultFreeTierTurnCalls = 1;

export function turnCallCap(
  freeTier: boolean,
  setting: string | undefined = process.env.MUTE_FREE_TIER_TURN_CALLS,
): number {
  if (!freeTier) return Number.POSITIVE_INFINITY;
  const parsed = Number(setting);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : defaultFreeTierTurnCalls;
}

/** Whether the turn must stop after this call: the model asked for another tool at the cap. */
export function stopsAtCap(calls: number, cap: number, stopReason: string): boolean {
  return stopReason === 'toolUse' && calls >= cap;
}

/** The closing reply of a capped turn: what ran, and what is left. */
export function cappedReply(calls: number, tools: readonly string[]): string {
  const ran = [...new Set(tools)];
  const done = ran.length ? `Done so far: ${ran.join(', ')} ran.` : 'Done so far: nothing ran.';
  return `${done} I made ${calls} model calls, the most one turn takes on the free tier, and the request is not finished. Still open: the steps after those. Send "continue" and I will carry on from here.`;
}
