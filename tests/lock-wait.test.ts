import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// A lock nobody releases must fail a claim, not park it. Its own file because db.ts caches a pool
// on first import: a second test that needs a different schema cannot share a file with one that
// already imported it.

test(
  'a held thread lock produces a retry, and a stuck one fails instead of hanging',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    /*
     * The shape this pins: one transaction holds thread:<owner> and does not commit. Every claim
     * for that owner waits on it, and before the wait there was no error at all until the pool's
     * client-side query_timeout killed the connection thirty seconds later, reported as a broken
     * connection. Now the wait is short, the failure says the thread was busy, and a claim that
     * still cannot get in is retried a bounded number of times.
     */
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_lock_wait_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    // Short enough that the test does not wait the real five seconds out, long enough that the
    // holder below is still holding when the first attempt runs out.
    process.env.MUTE_LOCK_TIMEOUT_MS = '200';

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { lockKey, withLockRetry, LockBusyError } = await import('../src/server/locks.ts');
    const { transaction } = await import('../src/server/transaction.ts');
    t.after(async () => {
      await pool.end();
    });

    const claim = (count: () => void) => () =>
      transaction(async (client) => {
        count();
        await lockKey(client, 'thread:owner');
        return 'claimed';
      }, pool);

    // One: the holder commits partway through, so the claim retries and then gets its turn.
    const holder = await pool.connect();
    await holder.query('BEGIN');
    await lockKey(holder, 'thread:owner');
    let attempts = 0;
    const started = Date.now();
    const commit = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await holder.query('COMMIT');
    })();
    const value = await withLockRetry(claim(() => (attempts += 1)));
    await commit;
    holder.release();
    const waited = Date.now() - started;
    assert.equal(value, 'claimed');
    assert.ok(attempts >= 2, `expected a retry behind a held lock, saw ${attempts} attempt(s)`);
    assert.ok(waited < 10_000, `a claim behind a released lock took ${waited}ms`);

    // Two: a holder that never commits fails the claim with the busy sentence, inside the bound.
    const stuck = await pool.connect();
    await stuck.query('BEGIN');
    await lockKey(stuck, 'thread:owner');
    let refused = 0;
    const refusedStarted = Date.now();
    await assert.rejects(withLockRetry(claim(() => (refused += 1))), (error: unknown) => {
      assert.ok(error instanceof LockBusyError);
      assert.match(error.message, /thread was busy/);
      assert.equal(error.retryable, true);
      return true;
    });
    const refusedWaited = Date.now() - refusedStarted;
    assert.equal(refused, 3, 'a stuck lock is tried three times, not spun on');
    assert.ok(refusedWaited < 10_000, `a stuck lock took ${refusedWaited}ms to fail`);
    await stuck.query('ROLLBACK');
    stuck.release();
  },
);
