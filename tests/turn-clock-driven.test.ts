import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import type { RuntimeContext, RuntimeResult } from '../src/ports/agent.ts';
import { runtimeLimitText } from '../src/shared/failure-text.ts';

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
    const armed: Array<{ afterMs: number; fire: () => void }> = [];
    const fakeClock = {
      setTimeout: ((callback: () => void, ms?: number) => {
        armed.push({ afterMs: Number(ms), fire: callback });
        return {
          unref() {},
          ref() {},
          hasRef: () => false,
          refresh: () => {},
          [Symbol.toPrimitive]: () => 0,
        } as unknown as NodeJS.Timeout;
      }) as typeof setTimeout,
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
      source: 'user',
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
    await waitFor(
      async () => (await row(noticingTurn)).status !== 'running',
      'the first row never settled.',
    );
    const noticed = await row(noticingTurn);
    assert.equal(noticed.status, 'failed');
    assert.ok(
      noticed.error?.startsWith(runtimeLimitText(wallClockLimitMs)),
      `the first row did not record the clock: ${noticed.error}`,
    );

    // Case two: the work never settles, so the lease sweep is what settles the row, and it has to
    // find the reason the timer wrote rather than invent one from an expired lease.
    armed.length = 0;
    const stuckTurn = await thread.enqueueTurn('probe: this one never settles', {
      source: 'user',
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
    assert.equal((await row(stuckTurn)).status, 'running');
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
  },
);
