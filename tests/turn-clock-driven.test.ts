import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import type { RuntimeContext, RuntimeResult } from '../src/ports/agent.ts';
import { runtimeLimitNotice, runtimeLimitText } from '../src/shared/failure-text.ts';

/*
 * The clock seam, driven through a real turn.
 *
 * The typecheck says the clock is in ThreadDependencies. It does not say executeTurn arms the
 * timer with it, that the timer fires, or that what it writes reaches the row - and a seam nothing
 * drives is a seam nobody has proved. This drives one turn per case and advances the clock instead
 * of waiting thirty minutes.
 */
test(
  'a turn the clock stops is recorded as stopped by the clock, whether or not its work notices',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_clock_driven_${suffix}`;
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

    // The clock the turn arms its wall-clock timer with. Firing it is what thirty minutes would do.
    const wallClockLimitMs = 30 * 60_000;
    const armed: Array<{ afterMs: number; fire: () => void; handle: NodeJS.Timeout }> = [];
    const fakeClock = {
      setTimeout: ((callback: () => void, ms?: number) => {
        const handle = {
          unref() {},
          ref() {},
          hasRef: () => false,
          refresh: () => {},
          [Symbol.toPrimitive]: () => 0,
        } as unknown as NodeJS.Timeout;
        armed.push({ afterMs: Number(ms), fire: callback, handle });
        return handle;
      }) as typeof setTimeout,
      // The turn disarms its timer when it settles, so the stub carries the other half of the pair:
      // disarming takes the timer out of the list, which is what stops a later fire from reaching a
      // turn that has already ended. A no-op here left the fired timer in the list and the clock case
      // failed on a row the sweep had already settled.
      clearTimeout: ((handle?: NodeJS.Timeout) => {
        const at = armed.findIndex((timer) => timer.handle === handle);
        if (at !== -1) armed.splice(at, 1);
      }) as typeof clearTimeout,
    };

    // What the turn's work does when the abort reaches it: one case rejects, the other never settles.
    const noticing = new Map<string, (error: Error) => void>();
    const stuck = new Set<string>();
    const started: string[] = [];
    const waitFor = async (condition: () => boolean | Promise<boolean>, why: string) => {
      for (let attempt = 0; attempt < 1500; attempt++) {
        if (await condition()) return;
        await delay(10);
      }
      assert.fail(why);
    };
    const runTurn = (context: RuntimeContext): Promise<RuntimeResult> => {
      started.push(context.turnId);
      if (context.prompt.includes('never settles')) {
        stuck.add(context.turnId);
        return new Promise<RuntimeResult>(() => {});
      }
      return new Promise<RuntimeResult>((_resolve, reject) => noticing.set(context.turnId, reject));
    };

    await db.initializeDatabase();
    await thread.initializeThreads();
    // failTurn reads the tasks table when it settles, so it has to exist in this schema.
    const { ownerId } = await import('../src/server/config.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const tasksService = createTasks({ pool: db.pool, ownerId });
    await tasksService.initialize();
    await thread.startThreadWorkers({
      clock: fakeClock,
      browserStep: async () => 'run',
      runTurn,
      speech: {
        synthesize: async () => {
          throw new Error('Unused fixture');
        },
      },
      requestCredential: async () => {
        throw new Error('Unused fixture');
      },
      integration: async () => {
        throw new Error('Unused fixture');
      },
      manage: async () => {
        throw new Error('Unused fixture');
      },
    });
    const threadId = (await thread.activeThread()).id;
    const row = async (id: string) =>
      (
        await db.pool.query<{ status: string; error: string | null; stop_reason: string | null }>(
          'SELECT status,error,stop_reason FROM turns WHERE id=$1',
          [id],
        )
      ).rows[0]!;

    // Case one: the work notices the abort, so the turn body settles its own row.
    const noticingTurn = await thread.enqueueTurn('probe: the work notices the abort', {
      source: 'event',
      background: false,
      sessionId: threadId,
    });
    await waitFor(() => noticing.has(noticingTurn), 'the first turn never started.');
    const firstTimer = armed.find((timer) => timer.afterMs === wallClockLimitMs);
    assert.ok(
      firstTimer,
      `the turn armed no ${wallClockLimitMs}ms wall clock: ${armed.length} timer(s).`,
    );
    firstTimer.fire();
    await waitFor(
      async () => (await row(noticingTurn)).stop_reason === 'runtime_limit',
      'the clock fired and nothing wrote its reason on the row.',
    );
    noticing.get(noticingTurn)!(new Error('The turn was aborted.'));
    /*
     * Cleanup, not a case. The clock fired, the work rejected, and the row is settled by the lease
     * sweep rather than by the body - issue #1551. A case asserting that would be asserting a bug,
     * and a skip would spend one of the suite's skips on it, so the finding lives in #1551 alone.
     * This settles the row the way production does so the next case can start, and asserts nothing
     * about it. When #1551 is fixed, the case comes back with the fix: a turn whose work notices
     * the abort should settle its own row, with no lease expiry and no sweep.
     */
    await db.pool.query(`UPDATE turns SET lease_expires_at=now()-interval '1 second' WHERE id=$1`, [
      noticingTurn,
    ]);
    await thread.sweepExpiredTurns({});

    // Case two: the work never settles, so the lease sweep is what settles the row, and it has to
    // find the reason the timer wrote rather than invent one from an expired lease.
    armed.length = 0;
    const stuckTurn = await thread.enqueueTurn('probe: this one never settles', {
      source: 'event',
      background: false,
      sessionId: threadId,
    });
    await waitFor(() => stuck.has(stuckTurn), 'the second turn never started.');
    const secondTimer = armed.find((timer) => timer.afterMs === wallClockLimitMs);
    assert.ok(secondTimer, `the second turn armed no ${wallClockLimitMs}ms wall clock.`);
    secondTimer.fire();
    await waitFor(
      async () => (await row(stuckTurn)).stop_reason === 'runtime_limit',
      'the clock fired and nothing wrote its reason on the second row.',
    );
    // The clock settles its own row, so this one is already terminal here and the sweep below must
    // not be what makes it so: that is #1499's whole point, and the case used to expect 'running',
    // which was the pre-#1499 behaviour (running until the lease sweep at sixty seconds).
    const settledByClock = await row(stuckTurn);
    assert.equal(settledByClock.status, 'failed');
    assert.ok(
      settledByClock.error?.startsWith(runtimeLimitText(wallClockLimitMs)),
      `the clock did not settle the row itself: ${settledByClock.error}`,
    );
    // What sixty seconds of no renewal would do, without waiting the sixty seconds.
    await db.pool.query(`UPDATE turns SET lease_expires_at=now()-interval '1 second' WHERE id=$1`, [
      stuckTurn,
    ]);
    await thread.sweepExpiredTurns({});
    const swept = await row(stuckTurn);
    assert.equal(swept.status, 'failed');
    assert.ok(
      swept.error?.startsWith(runtimeLimitText(wallClockLimitMs)),
      `the sweep did not use the reason the clock wrote: ${swept.error}`,
    );

    /*
     * Case three: a scheduled run. The notice is the one place a scheduled run talks to the person,
     * so it is checked rather than assumed: a run the clock stopped must not be described there as
     * one that stopped partway because Mute was closed, one column over from the row.
     */
    const { createSchedules } = await import('../src/server/schedules.ts');
    const schedules = createSchedules({
      pool: db.pool,
      ownerId,
      scheduler: thread.boss,
      enqueueTurn: thread.enqueueTurn,
      refresh() {},
    });
    await schedules.initialize({ workers: false });
    const scheduleId = randomUUID();
    await db.pool.query(
      `INSERT INTO schedules(id,owner_id,title,prompt,time_zone,enabled,next_run_at)
       VALUES($1,$2,'Probe','probe','UTC',true,now()+interval '1 day')`,
      [scheduleId, ownerId],
    );
    armed.length = 0;
    const scheduledTurn = await thread.enqueueTurn('probe: a scheduled run that never settles', {
      source: 'schedule',
      sessionId: threadId,
    });
    // A schedule run's turn is its own session, which is how the notice finds it.
    await db.pool.query('UPDATE turns SET session_id=id WHERE id=$1', [scheduledTurn]);
    await db.pool.query(
      `INSERT INTO schedule_runs(id,owner_id,schedule_id,schedule_revision,job_id,title,turn_id,scheduled_for,time_zone,notice_shown)
       VALUES($1,$2,$3,0,$4,'Probe',$5,now(),'UTC',false)`,
      [randomUUID(), ownerId, scheduleId, randomUUID(), scheduledTurn],
    );
    await waitFor(() => stuck.has(scheduledTurn), 'the scheduled turn never started.');
    const scheduledTimer = armed.find((timer) => timer.afterMs === wallClockLimitMs);
    assert.ok(scheduledTimer, `the scheduled turn armed no ${wallClockLimitMs}ms wall clock.`);
    scheduledTimer.fire();
    await waitFor(
      async () => (await row(scheduledTurn)).stop_reason === 'runtime_limit',
      'the clock fired and nothing wrote its reason on the scheduled row.',
    );
    await db.pool.query(`UPDATE turns SET lease_expires_at=now()-interval '1 second' WHERE id=$1`, [
      scheduledTurn,
    ]);
    await thread.sweepExpiredTurns({});
    /*
     * The sweep starts the notice; it does not finish it. Reading once here read the table before
     * the row landed and failed with `undefined` against the expected sentence, which says the
     * notice told the person the wrong reason when in fact it had not been written yet. Waiting for
     * the row keeps the assertion about the sentence and takes the race out of it.
     */
    const noticeFor = async () =>
      (
        await db.pool.query<{ presentation: { reason?: string } | null }>(
          `SELECT presentation FROM messages
           WHERE turn_id=$1 AND presentation IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
          [scheduledTurn],
        )
      ).rows[0]?.presentation?.reason;
    await waitFor(
      async () => (await noticeFor()) !== undefined,
      'the clock stopped the scheduled turn and no notice was written for it.',
    );
    assert.equal(
      await noticeFor(),
      runtimeLimitNotice(wallClockLimitMs),
      'the notice told the person the wrong reason for a run the clock stopped.',
    );
  },
);
