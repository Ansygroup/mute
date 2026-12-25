// How long one request may take, which depends on where it is being answered.
//
// The gateway's budget exists because nine network providers at eight seconds each is seventy-two
// Seconds before the owner hears anything. A model on the owner's own computer is the one road where
// That arithmetic does not hold: nothing is being called out to, the time is the machine's own
// Work, and a 4B model processing a real prompt spends most of it before the first token. Cutting
// That attempt at the network budget would end every keyless turn on a laptop with a sentence about
// A busy service.

import type { FreeProvider } from './router.ts';

/** What one request may spend when its road is the owner's own machine. */
export const LOCAL_ROAD_BUDGET_MS = 180_000;

/** The budget for the road about to be tried. */
export function roadBudget(provider: FreeProvider | undefined, fallbackMs: number): number {
  return provider?.local ? Math.max(fallbackMs, LOCAL_ROAD_BUDGET_MS) : fallbackMs;
}
