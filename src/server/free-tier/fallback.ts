import { freeTierChain } from './providers.ts';
import type { FreeProvider } from './router.ts';

/**
 * Model ids a silent fallback may use, keyed by the connection provider that serves them.
 *
 * A provider that trains on prompts is never eligible. The gate is a hard filter rather
 * than a preference: a silent switch would widen the no-training promise without asking
 * the owner, and nothing in a failed turn justifies that.
 */
export function silentFallbackModels(chain: readonly FreeProvider[] = freeTierChain) {
  return new Map<string, string>(
    chain.flatMap((provider) => {
      if (provider.trainingPolicy === 'yes') return [];
      const names = provider.name === 'gemini' ? ['google', 'google-vertex'] : [provider.name];
      return names.map((name) => [name, provider.model] as const);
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
