import type { Pool } from 'pg';

/**
 * Retries work that lost its database connection to an administrator command.
 *
 * A test that restarts a database, or one that drops a database with FORCE while another
 * connection is open, gets `terminating connection due to administrator command` (SQLSTATE
 * 57P01) from a query that would succeed a moment later against a new connection. That is the
 * restart arriving, not a wrong answer, so the test waits for the new connection instead of
 * failing the suite. The wait is bounded in both attempts and time, so a database that is really
 * down still fails the test.
 */
const transient =
  /terminating connection due to administrator command|57P01|Connection terminated|ECONNRESET|server closed the connection/;

export interface RetryOptions {
  attempts?: number;
  deadlineMs?: number;
  pauseMs?: number;
}

export async function retryOnRestart<T>(
  work: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 10;
  const deadline = Date.now() + (options.deadlineMs ?? 15_000);
  const pause = options.pauseMs ?? 200;
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!transient.test(message) || Date.now() > deadline) throw error;
      last = error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
  throw last;
}

/**
 * Records a connection the server cuts while it sits idle in a pool, instead of letting it end the
 * process.
 *
 * A `pg` Pool with no 'error' listener turns an idle client's termination into an uncaught
 * exception. That exception fails whichever test is running, names no query and says nothing about
 * the work under test: measured 2026-12-22 in shard 1/3 of job 157269200243, where a connection cut
 * from outside the file failed tests/artifact-versions-restart with `uncaughtException` while every
 * query in it had passed. A pool that outlives its queries records the cut here, and the queries
 * around it already retry through `retryOnRestart`.
 */
export function watchPool(pool: Pool, label: string, cuts: string[] = []): string[] {
  pool.on('error', (error: unknown) => {
    cuts.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  });
  return cuts;
}
