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
