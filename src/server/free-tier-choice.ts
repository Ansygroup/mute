import { createAccountStore } from './account-store.ts';
import { logFailure } from './failure-log.ts';

/**
 * The owner's stored free-tier choice, read when the model service loads its connections.
 *
 * The free tier is the one path in the product that reaches a model without a key of the owner's
 * own, so a read that fails answers false and is logged: a choice nothing can confirm must not
 * add a connection.
 *
 * The read brings its own table. The model service loads its connections before the account store
 * is initialized, so on a fresh database the first read met `42P01` and reported "no choice" for an
 * install whose owner had made one. `initialize()` is `CREATE TABLE IF NOT EXISTS`, so waiting for
 * it here costs one round trip the first time and nothing after.
 */
export function storedFreeTier(
  database: Parameters<typeof createAccountStore>[0],
  owner: string,
): () => Promise<boolean> {
  const accounts = createAccountStore(database);
  let schema: Promise<void> | undefined;
  const ready = () =>
    (schema ??= accounts.initialize().catch((error: unknown) => {
      schema = undefined;
      throw error;
    }));
  return async () => {
    try {
      await ready();
      return (await accounts.read(owner)).freeTier;
    } catch (error) {
      logFailure('free_tier_choice_failed', error, { phase: 'read' });
      return false;
    }
  };
}
