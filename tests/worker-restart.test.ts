import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';

// A worker that is started again after a stop must still drain. Its own file because db.ts caches
// a pool on first import: a second test that needs a different schema cannot share a file with one
// that already imported it.

test(
  'a worker started after a stop still drains a queued turn',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    /*
     * stopThreadWorkers sets the stopping flag; initializeThreads was the only place that cleared
     * it. So a stop followed by a start left every drain guard reading "stopped": the reconcile
     * returned nothing, no drain was sent, and a turn submitted afterwards sat queued with no
     * error anywhere. The flag is cleared in startThreadWorkers now, and this is the test that
     * says so: stop, start again, submit a turn, and the worker claims it.
     *
     * The turn is claimed rather than executed: observeTurn stands in for the turn loop, so what
     * is proved here is that the queue moves again, which is the thing the flag was blocking.
     */
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_worker_restart_${suffix}`;
    const bossSchema = `test_worker_restart_boss_${suffix}`;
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
      await thread.stopThreadWorkers().catch(() => {});
      await thread.boss.stop({ graceful: false }).catch(() => {});
      await db.pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      await admin.end();
    });
    await db.initializeDatabase();
    // failTurn reads the tasks table when it settles, and initializeDatabase does not create it.
    const { createTasks } = await import('../src/server/tasks.ts');
    await createTasks({ pool: db.pool, ownerId }).initialize();
    await thread.initializeThreads();

    const threadId = randomUUID();
    await db.pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);

    // The worker claims turns and stops there: the turn loop itself is every other test's job.
    const claimed: string[] = [];
    const workers: { start?: () => Promise<unknown> } = {};
    const dependencies = {
      observeTurn: async (turnId: string) => {
        claimed.push(turnId);
      },
      // The worker is held rather than started, and started by hand at the two points where this
      // test is about the worker. A worker that is already polling can claim the turn the reconcile
      // is supposed to find, and then reconcile legitimately returns nothing: that race made this
      // test fail four times in twenty on unmodified main, with the message saying the stopping flag
      // was never cleared. It was not the flag.
      consumers: {
        register: async (registered: { start: () => Promise<unknown> }) => {
          workers.start = registered.start;
        },
      },
    };

    const queued = async (sessionId: string) => {
      await db.pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,channel,status)
         VALUES($1,$2,$3,$4,'user','seeded','web','queued')`,
        [randomUUID(), ownerId, threadId, sessionId],
      );
    };
    const until = async (label: string, ready: () => Promise<boolean>) => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (await ready()) return;
        await delay(50);
      }
      assert.fail(`timed out waiting for ${label}`);
    };
    // The drains themselves, by id, not a count of them. A count of zero is satisfied before the
    // row is written as well as after it is consumed, so a wait on it can pass without anything
    // having been sent - which is what this file used to do, and why it could pass and fail on the
    // same code.
    const drainRows = async () => {
      const { rows } = await admin.query<{ id: string; state: string }>(
        `SELECT id::text AS id, state FROM "${bossSchema}"."job" WHERE name='thread-drain'`,
      );
      return rows;
    };

    // First start: a turn queued now is claimed, which proves the harness itself has a consumer.
    await thread.startThreadWorkers(dependencies as never);
    await workers.start!();
    await queued(randomUUID());
    await until('the first start to claim its turn', async () => claimed.length === 1);

    // Stop, then start again without initializing anything in between: boss is brought back up,
    // because a restart path that reuses the queue has no reason to run initializeThreads, and
    // that call is the only thing on main that clears the stopping flag.
    const drainsBeforeRestart = new Set((await drainRows()).map((row) => row.id));
    await thread.stopThreadWorkers();
    await thread.boss.start();
    await thread.startThreadWorkers(dependencies as never);
    // The drain the start itself sends must be written and then consumed before the next turn goes
    // in, so the only thing that can claim that turn is the reconcile below. Waiting on the row
    // appearing is the part that says the start sent anything at all.
    await until('the start to send its own drain', async () =>
      (await drainRows()).some((row) => !drainsBeforeRestart.has(row.id)),
    );
    await until('the start drain to be consumed', async () =>
      (await drainRows()).every(
        (row) => drainsBeforeRestart.has(row.id) || row.state !== 'created',
      ),
    );

    const second = randomUUID();
    await queued(second);
    // No worker is running here, so the turn is still queued when the reconcile looks: this asserts
    // the flag, which is what the file is for, instead of asserting a race.
    const reconciled = await thread.reconcileQueuedTurns();
    assert.deepEqual(
      reconciled,
      [threadId],
      'a reconcile after a restart returned no thread, so the stopping flag was never cleared',
    );
    await workers.start!();
    await until('the restarted worker to claim the second turn', async () => claimed.length === 2);
  },
);
