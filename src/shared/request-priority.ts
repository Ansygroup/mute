import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What a model request is for, when the answer and internal work share one provider slot.
 *
 * The answer is the product; a memory select, a summary or a review is optional work. A free-tier
 * connection answers one request at a time, so internal work that runs first spends the slot the
 * answer needed. Measured 2026-12-14 on the real server: nine bookkeeping calls went first, the
 * answer request was composed at 70.3 s, and the chain had already gone cold.
 *
 * This lives here rather than at a call site on purpose: it is a queue rule, so a fourth internal
 * caller added later inherits it without anyone remembering to move it.
 */
export const requestPurpose = new AsyncLocalStorage<'answer' | 'internal'>();

/** The lane this request runs in: the answer first, everything internal behind it. */
export function currentPurpose(): 'answer' | 'internal' {
  return requestPurpose.getStore() ?? 'internal';
}

/** Runs `work` with the answer's lane, so the provider queue lets it past internal work. */
export function asAnswer<T>(work: () => T): T {
  return requestPurpose.run('answer', work);
}

/** The answer's lane for the rest of this async context, for a request that arrived as one. */
export function enterAnswer(): void {
  requestPurpose.enterWith('answer');
}
