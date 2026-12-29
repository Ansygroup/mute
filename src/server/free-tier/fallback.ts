import { freeTierChain } from './providers.ts';
import type { FreeProvider } from './router.ts';

/**
 * Model ids a silent fallback may use, keyed by the connection provider that serves them.
 *
 * Only a provider whose recorded terms say it does not train (`trainingPolicy: 'no'`)
 * is eligible. A provider that trains (`'yes'`) is never eligible, and neither is one
 * whose policy is `'unknown'`: unknown cannot prove the no-training promise a silent
 * switch makes, so it fails closed until a source settles it. The gate is a hard
 * filter rather than a preference: a silent switch would widen that promise without
 * asking the owner, and nothing in a failed turn justifies that. This governs only
 * the silent switch; an explicit step in the gateway chain is the owner's order and
 * is not filtered here.
 */
export function silentFallbackModels(chain: readonly FreeProvider[] = freeTierChain) {
  return new Map<string, string>(
    chain.flatMap((provider) => {
      if (provider.trainingPolicy !== 'no') return [];
      return [[provider.name, provider.model] as const];
    }),
  );
}

/**
 * Candidates ordered so the ones the provider last refused come last.
 *
 * A 429 leaves a failure window open on that connection and model, so the next turn that
 * starts there can only be refused the same way. Ordering it last keeps it in the chain,
 * where it is the first candidate again once its window closes, and lets the turn answer
 * on a provider that can still take the request. When every candidate is paused the order
 * is left alone, so the turn still tries rather than running on an empty chain.
 */
export function pausedLast<T>(items: readonly T[], paused: (item: T) => boolean): T[] {
  return [...items.filter((item) => !paused(item)), ...items.filter(paused)];
}
