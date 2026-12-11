import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What one turn spent, as the provider reported it.
 *
 * A turn can make several requests, so this is the sum of the responses that carried usage. A
 * response that carried none adds nothing: zero and unknown are different numbers, and a spend
 * record that turns unknown into zero is a spend record that reads as free.
 */
export interface TurnTokens {
  prompt: number;
  completion: number;
}

const store = new AsyncLocalStorage<TurnTokens>();

/** Runs work as one turn, so every request it makes adds its usage to that turn. */
export function withinTurnUsage<T>(work: () => T): T {
  return store.run({ prompt: 0, completion: 0 }, work);
}

/** Adds what one response reported. A missing number is not added as zero. */
export function addTurnUsage(
  usage: { prompt_tokens?: number; completion_tokens?: number } | undefined,
): void {
  const current = store.getStore();
  if (!current || !usage) return;
  if (typeof usage.prompt_tokens === 'number' && Number.isFinite(usage.prompt_tokens))
    current.prompt += usage.prompt_tokens;
  if (typeof usage.completion_tokens === 'number' && Number.isFinite(usage.completion_tokens))
    current.completion += usage.completion_tokens;
}

/** What this turn spent, or undefined when no response reported any usage. */
export function turnUsage(): TurnTokens | undefined {
  const current = store.getStore();
  if (!current) return undefined;
  return current.prompt + current.completion > 0
    ? { prompt: current.prompt, completion: current.completion }
    : undefined;
}
