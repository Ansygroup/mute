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
