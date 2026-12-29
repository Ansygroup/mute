import type { PoolClient } from 'pg';

type Query = Pick<PoolClient, 'query'>;

export const locksTable = 'CREATE TABLE IF NOT EXISTS nod_locks (key text PRIMARY KEY)';

/*
 * How long a lock waits before it gives up. Every other lock in the tree states its own wait:
 * object storage takes five seconds, an approval send thirty. Five seconds is long enough for a
 * claim queued behind a healthy transaction - the transactions that hold this lock are short, a
 * claim, a persist, an enqueue - and short enough that a lock nobody will release is a failed
 * claim rather than a thread that silently stops taking turns.
 *
 * Without a wait the SELECT below blocks in the server until the pool's client-side query_timeout
 * (30s in db.ts) kills the connection, which is both longer and reported as a broken connection
 * rather than a busy thread.
 *
 * SET LOCAL only takes effect inside a transaction, and every caller here is already in one:
 * transaction() begins before any lock is taken, and lockSetup's savepoint is released first.
 */
export const defaultLockWaitMs = 5_000;

// The wait, read from MUTE_LOCK_TIMEOUT_MS when the operator set one. A test sets it small to run
// the retry path without waiting the real wait out.
export function lockWaitMs() {
  const raw = process.env.MUTE_LOCK_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return defaultLockWaitMs;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error('MUTE_LOCK_TIMEOUT_MS must be a positive number of milliseconds.');
  return Math.trunc(value);
}

/** SQLSTATE 55P03: the wait for a lock reached lock_timeout. */
export function lockTimedOut(error: unknown) {
  return (error as { code?: unknown } | null | undefined)?.code === '55P03';
}

/**
 * What a caller gets when the wait ran out. Busy, not broken: the transaction rolled back, nothing
 * was written, and the same request a moment later is the right thing to do. 503 with retryable
 * true is the shape app.ts already forwards to the client.
 */
export class LockBusyError extends Error {
  readonly statusCode = 503;
  readonly retryable = true;
  readonly code = 'lock_busy';
  constructor(key: string) {
    super(
      key.startsWith('thread:')
        ? 'The thread was busy, so this did not run. Nothing was written; try again in a moment.'
        : 'Another operation on this record was still running, so this did not run. Nothing was written; try again in a moment.',
    );
    this.name = 'LockBusyError';
  }
}

export async function lockKey(client: Query, key: string) {
  /* The wait is this function's business, not the caller's. SET LOCAL lasts to the end of the
     transaction, so without this a transaction that set its own lock_timeout - tests/downloads
     pins one at 2s - would silently inherit ours for every statement after the lock. Read it
     first and put it back, including on the busy path. */
  const previous = await client
    .query('SHOW lock_timeout')
    .then((result) => result.rows[0]?.lock_timeout as string | undefined)
    .catch(() => undefined);
  try {
    await client.query(`SET LOCAL lock_timeout = '${lockWaitMs()}ms'`);
    while (!(await client.query('SELECT 1 FROM nod_locks WHERE key=$1 FOR UPDATE', [key])).rowCount)
      await client.query('INSERT INTO nod_locks(key) VALUES($1) ON CONFLICT DO NOTHING', [key]);
  } catch (error) {
    if (lockTimedOut(error)) throw new LockBusyError(key);
    throw error;
  } finally {
    // After 55P03 the transaction is already aborted, so the restore is best effort: it must not
    // replace the busy answer with a different error.
    if (previous)
      await client.query(`SET LOCAL lock_timeout = '${previous}'`).catch(() => undefined);
  }
}

/**
 * Run a transaction that takes a lock, retrying only while the lock is busy. Bounded on purpose: a
 * lock that is never released must fail with the busy sentence rather than spin, and the caller
 * that wants it logged can say so after the last attempt.
 */
export async function withLockRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof LockBusyError) || attempt >= attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  }
}

export function lockProactivity(client: Query, ownerId: string) {
  return lockKey(client, `proactivity:${ownerId}`);
}

export async function lockSetup(client: Query, key: string) {
  await client.query('SAVEPOINT nod_locks');
  try {
    await client.query(locksTable);
    await client.query('RELEASE SAVEPOINT nod_locks');
  } catch (error) {
    if (!['23505', '42P07', '42710'].includes(String((error as { code?: unknown }).code)))
      throw error;
    await client.query('ROLLBACK TO SAVEPOINT nod_locks');
  }
  await lockKey(client, key);
}
