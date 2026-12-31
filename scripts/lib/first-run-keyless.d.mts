/** The id of the free-tier row the model service builds. It is never stored. */
export const FREE_TIER_CONNECTION_ID: string;

/**
 * What is wrong with this connection list for a keyless run, or null when nothing is. `models` is
 * the body of GET /api/models; the failure names the connection that made the run prove something
 * else.
 */
export function keylessProblem(models: unknown): string | null;

/** The line the run prints either way: what the app reported, on the record, without asserting it. */
export function keylessSummary(models: unknown, configuration: unknown): string;
