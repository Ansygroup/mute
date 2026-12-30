import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// The sweep must not stack drains behind a thread that is not moving. Its own file because db.ts
// caches a pool on first import: a second test that needs a different schema cannot share a file
// with one that already imported it.

test(
  'the sweep keeps one due drain per thread, and drops a drain that missed its moment',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    /*
     * Rule 1: at most one due drain per thread. Every reconcile used to add a job, so a thread
     * whose lock was held collected one drain per sweep, all of them running after the lock
     * freed. The second reconcile here is the one that fails on main.
     *
     * Rule 2: a drain queued longer than the bound is dropped rather than run, because it is a
     * nudge that missed its moment. The turns are still in the table and the next reconcile sends
     * a fresh one.
     *
     * And the trap: a delayed drain is a different job with its own moment. It must not be
     * swallowed by the dedupe, and it must not stop a due drain from being sent.
     */
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_drain_backlog_${suffix}`;
    const bossSchema = `test_drain_backlog_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;

    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { ownerId } = await import('../src/server/config.ts');
    t.after(async () => {
      // The thread module owns a boss and a pool of its own; a live test that leaves either open
      // hangs the file until the runner's timeout.
      await thread.boss.stop({ graceful: false }).catch(() => {});
      await db.pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      await admin.end();
    });
    await db.initializeDatabase();
    await thread.initializeThreads();

    const threadId = randomUUID();
    await db.pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,channel,status)
       VALUES($1,$2,$3,$1,'user','seeded','web','queued')`,
      [randomUUID(), ownerId, threadId],
    );

    async function drains() {
      const { rows } = await admin.query<{
        id: string;
        state: string;
        start_after: Date;
        data: { threadId?: string };
      }>(`SELECT id,state,start_after,data FROM "${bossSchema}"."job" WHERE name='thread-drain'`);
      return rows.filter((row) => row.data?.threadId === threadId);
    }
    const due = async () =>
      (await drains()).filter((row) => row.start_after.getTime() <= Date.now());

    // Rule 1.
    await thread.reconcileQueuedTurns();
    await thread.reconcileQueuedTurns();
    assert.equal(
      (await due()).length,
      1,
      'a second sweep added a second drain for the same thread',
    );

    // Rule 2.
    const [stale] = await drains();
    assert.ok(stale, 'the first sweep sent no drain at all');
    await admin.query(
      `UPDATE "${bossSchema}"."job" SET start_after=now()-interval '20 minutes' WHERE id=$1`,
      [stale.id],
    );
    await thread.reconcileQueuedTurns();
    const afterSweep = await drains();
    assert.equal(
      afterSweep.some((row) => row.id === stale.id),
      false,
      'the stale drain was still queued after the sweep',
    );
    assert.equal((await due()).length, 1, 'the sweep dropped the stale drain and sent nothing');

    // A delayed drain is its own job: it is sent, and it does not swallow the due one.
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await thread.wakeThreadAt(client, new Date(Date.now() + 10 * 60_000));
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    await thread.reconcileQueuedTurns();
    const withDelayed = await drains();
    assert.equal(
      withDelayed.filter((row) => row.start_after.getTime() > Date.now()).length,
      1,
      'the delayed drain was not sent, or was swallowed by the dedupe',
    );
    assert.equal((await due()).length, 1, 'a delayed drain stopped the due one from being sent');
  },
);
