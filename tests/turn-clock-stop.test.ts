import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { runtimeLimitText } from '../src/shared/failure-text.ts';

/*
 * A turn the wall clock stopped has to say so on its row. The body usually settles the row itself
 * when it notices the abort, but a body that never notices is settled by the lease sweep, and the
 * sweep can only say what the row recorded. Before this, the sweep called every one of them
 * interrupted - true of the lease, false about why the turn stopped.
 *
 * This has its own database because it needs the module's pool to itself.
 */
test(
  'a lease sweep settles a clock-stopped turn as stopped by the clock, and an unnamed one as interrupted',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_clock_stop_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const environment = {
      DATABASE_URL: process.env.DATABASE_URL,
      PGBOSS_SCHEMA: process.env.PGBOSS_SCHEMA,
    };
    t.after(() => {
      for (const [key, value] of Object.entries(environment))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = `test_boss_${suffix}`;
    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    t.after(async () => {
      await thread.stopThreadWorkers().catch(() => {});
      await db.pool.end();
      await admin.end();
    });
    await db.initializeDatabase();
    // enqueueTurn sends a drain job, so the queue has to be started before a turn exists, and
    // failTurn reads the tasks table when it settles, so that has to exist too.
    await thread.initializeThreads();
    const { ownerId } = await import('../src/server/config.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const tasks = createTasks({ pool: db.pool, ownerId });
    await tasks.initialize();
    const threadId = (await thread.activeThread()).id;

    // A turn whose lease ran out with the clock's reason already on it.
    const clockStopped = await thread.enqueueTurn('probe: the clock stopped this turn', {
      source: 'event',
      background: false,
      sessionId: threadId,
    });
    // The same expired lease with nothing naming the reason, which the clock then names.
    const unnamed = await thread.enqueueTurn('probe: nothing named this one', {
      source: 'event',
      background: false,
      sessionId: threadId,
    });
    // And one the clock never touches, so the sweep has to fall back to interrupted.
    const neverNamed = await thread.enqueueTurn('probe: the clock never named this one', {
      source: 'event',
      background: false,
      sessionId: threadId,
    });
    for (const [id, reason] of [
      [clockStopped, 'runtime_limit'],
      [unnamed, null],
      [neverNamed, null],
    ] as const)
      await db.pool.query(
        `UPDATE turns SET status='running',started_at=now(),fence_token=fence_token+1,
           lease_expires_at=now()-interval '1 second',stop_reason=$2
         WHERE id=$1`,
        [id, reason],
      );

    // The clock writes its reason on a running row, and never on one that already settled.
    const settledBefore = await thread.enqueueTurn('probe: this one had already finished', {
      source: 'event',
      background: false,
      sessionId: threadId,
    });
    await db.pool.query(
      `UPDATE turns SET status='succeeded',started_at=now(),finished_at=now() WHERE id=$1`,
      [settledBefore],
    );
    await thread.recordClockStop(unnamed, undefined);
    await thread.recordClockStop(settledBefore, undefined);
    const reasons = await db.pool.query<{ id: string; stop_reason: string | null }>(
      'SELECT id,stop_reason FROM turns WHERE id=ANY($1::uuid[])',
      [[unnamed, settledBefore]],
    );
    const reasonsById = new Map(reasons.rows.map((row) => [row.id, row.stop_reason]));
    assert.equal(reasonsById.get(unnamed), 'runtime_limit');
    assert.equal(reasonsById.get(settledBefore), null);

    const swept = await thread.sweepExpiredTurns({});
    assert.equal(swept, 3);

    const rows = await db.pool.query<{ id: string; status: string; error: string | null }>(
      'SELECT id,status,error FROM turns WHERE id=ANY($1::uuid[])',
      [[clockStopped, unnamed, neverNamed]],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    const clockRow = byId.get(clockStopped)!;
    assert.equal(clockRow.status, 'failed');
    assert.ok(
      clockRow.error?.startsWith(runtimeLimitText(30 * 60_000)),
      `expected the clock's own sentence, read: ${clockRow.error}`,
    );
    // The clock named this one between the lease expiring and the sweep, so the sweep reads the
    // reason the clock wrote rather than calling it interrupted.
    const unnamedRow = byId.get(unnamed)!;
    assert.equal(unnamedRow.status, 'failed');
    assert.ok(
      unnamedRow.error?.startsWith(runtimeLimitText(30 * 60_000)),
      `expected the reason the clock wrote, read: ${unnamedRow.error}`,
    );
    const neverNamedRow = byId.get(neverNamed)!;
    assert.equal(neverNamedRow.status, 'failed');
    assert.ok(
      neverNamedRow.error?.startsWith('Interrupted.'),
      `expected interrupted with no reason recorded, read: ${neverNamedRow.error}`,
    );
  },
);
