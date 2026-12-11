import { createAccountStore } from './account-store.ts';
import { logFailure } from './failure-log.ts';

/**
 * The owner's stored free-tier choice, read when the model service loads its connections.
 *
 * The free tier is the one path in the product that reaches a model without a key of the owner's
 * own, so a read that fails answers false and is logged: a choice nothing can confirm must not
 * add a connection.
 */
export function storedFreeTier(
  database: Parameters<typeof createAccountStore>[0],
  owner: string,
): () => Promise<boolean> {
  const accounts = createAccountStore(database);
  return async () => {
    try {
      return (await accounts.read(owner)).freeTier;
    } catch (error) {
      logFailure('free_tier_choice_failed', error, { phase: 'read' });
      return false;
    }
  };
}
