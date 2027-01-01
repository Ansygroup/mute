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
/**
 * How long a model on this computer gets to write its first character of content.
 *
 * The eight-second number is a network number: a reply whose first word arrives later than that
 * cannot land inside a turn's budget, so the road is called dead and the chain moves on. A model on
 * this machine is the one road where that arithmetic does not hold - a 4B reading Mute's own prompt
 * spends most of its time before the first token, and the road is already allowed 180 s above.
 *
 * Measured 2027-01-01 on a clean Windows install of 0.10.30: the first turn's calls to the bundled
 * model took 8.7 s, 10.4 s, 27.7 s and 49.2 s, and every one was abandoned for carrying no content
 * inside the eight-second window. The same model answered a short prompt two minutes later.
 */
export const LOCAL_FIRST_CONTENT_MS = 60_000;

/** The window a provider gets for its first character of content. */
export function firstContentMsFor(provider: FreeProvider | undefined, fallbackMs: number): number {
  return provider?.local ? Math.max(fallbackMs, LOCAL_FIRST_CONTENT_MS) : fallbackMs;
}
