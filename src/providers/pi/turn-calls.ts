/**
 * How many model calls one turn may make.
 *
 * The free tier counts replies, not seconds: one call a turn is about a hundred turns a day,
 * three calls a turn is about thirty-three, and nine is eleven. That is why the cap is one.
 * Measured 2026-12-14 on the real server: a keyless turn spent its one provider slot on
 * memory-select and summarisation calls, took a 429 and a status 0, and the answer request
 * reached a chain that had already gone cold at 70.3 s.
 *
 * One call is only enough for a turn that cannot use a tool: a tool result has to come back to
 * the model, so a tool-using turn needs a second call just to read it and a third to answer.
 * Measured 2026-12-19 on the live instance: a free-tier turn was given eight tools, called bash
 * once, and the next call was refused at "n=2 cap=1", and "continue" hit the same cap. So a
 * tool-using turn gets its own allowance: still a setting, and still bounded. A keyed provider
 * is not limited here.
 */
export const defaultFreeTierTurnCalls = 1;
export const defaultFreeTierToolTurnCalls = 8;

export function turnCallCap(
  freeTier: boolean,
  setting: string | undefined = process.env.MUTE_FREE_TIER_TURN_CALLS,
  toolTurn = false,
  jobRemaining?: number,
): number {
  if (!freeTier) return Number.POSITIVE_INFINITY;
  // A saved job's own allowance is the cap when it has one: the turn's cap is per turn, and a job
  // That outlives its turns would otherwise start every turn with a fresh allowance.
  if (jobRemaining !== undefined) return Math.max(0, Math.floor(jobRemaining));
  const parsed = Number(setting);
  if (Number.isInteger(parsed) && parsed >= 1) return parsed;
  return toolTurn ? defaultFreeTierToolTurnCalls : defaultFreeTierTurnCalls;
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
