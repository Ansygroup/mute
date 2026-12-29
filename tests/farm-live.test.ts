import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/*
 * The farm running, not the farm tested.
 *
 * Every claim in src/server/farm was proved against a fake, and nothing in production ever called
 * it: the scheduler had no deps, `startWorker` existed only in a test, and `turns.farm_run_id` was
 * never written, which is why settle() had nothing to match on. This case starts a run through the
 * production wiring, lets a worker take the first item, stops the task the way an owner stops it,
 * and then shows the two things the fake could not: the worker's turn carries the run, and a run
 * whose workers have drained claims no next item.
 *
 * It runs against real rows because the claim is a SQL statement and the stop is a transaction.
 */
test(
  'a stopped run claims no next item and its workers carry the run',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_farm_live_${suffix}`;
    const bossSchema = `test_farm_live_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const { createPersonalService } = await import('../src/server/personal.ts');
    const { createFarmRuntime } = await import('../src/server/farm/live.ts');
    const { ownerId } = await import('../src/server/config.ts');
    t.after(async () => {
      await thread.stopThreadWorkers().catch(() => {});
      await db.pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await db.initializeDatabase();
    await thread.initializeThreads();
    await createPersonalService({
      pool: db.pool,
      ownerId,
      scheduler: thread.boss,
      enqueueTurn: thread.enqueueTurn,
      refresh() {},
    }).initialize({ workers: false });
    const tasks = createTasks({ pool: db.pool, ownerId });
    await tasks.initialize();
    /*
     * The spend ledger owns this table in production and the farm only reads it, so the test writes
     * the same shape the ledger writes: a claim that cannot read the run's spend is not a claim.
     */
    await db.pool.query(`CREATE TABLE IF NOT EXISTS model_usage (
      id text PRIMARY KEY, owner_id text NOT NULL, turn_id uuid REFERENCES turns(id) ON DELETE SET NULL,
      cost_usd double precision, created_at timestamptz NOT NULL DEFAULT now(),
      details jsonb NOT NULL DEFAULT '{}'
    )`);

    /* The owner asks for one task. That task is what a stop arrives on. */
    const submitted = await thread.submitUserMessage('Read three records.', []);
    const threadId = (await thread.activeThread()).id;
    const runTurn = async (id: string) =>
      db.pool.query(
        "UPDATE turns SET status='running',started_at=now(),finished_at=NULL WHERE id=$1",
        [id],
      );
    await runTurn(submitted.turnId);
    const task = (await tasks.execute(
      { threadId, turnId: submitted.turnId },
      {
        action: 'start',
        title: 'Read three records',
        message: 'Read all three of them.',
        doneWhen: 'All three records are read.',
      },
      submitted.messageId ?? null,
    )) as { id: string };
    await db.pool.query("UPDATE turns SET status='succeeded',finished_at=now() WHERE id=$1", [
      submitted.turnId,
    ]);

    const farm = createFarmRuntime({
      pool: db.pool,
      ownerId,
      pollMs: 50,
      startWorker: (input) => tasks.startWorker(input),
    });

    const running = farm.start({
      taskId: task.id,
      threadId,
      items: [
        { id: 'a', title: 'Read record a' },
        { id: 'b', title: 'Read record b' },
        { id: 'c', title: 'Read record c' },
      ],
      bounds: { budgetUsd: 5, workers: 1, deadlineAt: Date.now() + 600_000 },
    });

    /* One worker takes the first item, and its row says which run it works for. */
    const workers = await until(async () => {
      const { rows } = await db.pool.query<{
        id: string;
        task_id: string | null;
        session_id: string;
        source_id: string;
        farm_run_id: string | null;
      }>(
        `SELECT id,task_id,session_id,source_id,farm_run_id FROM turns
         WHERE owner_id=$1 AND source_id LIKE 'orchestrator:%'`,
        [ownerId],
      );
      return rows.length === 1 ? rows : undefined;
    });
    const first = workers[0]!;
    const runId = first.source_id.split(':')[1]!;
    assert.equal(first.source_id, `orchestrator:${runId}:a`, 'the first item got the first worker');
    assert.equal(first.farm_run_id, runId, 'the worker turn carries the run it works for');
    assert.ok(first.task_id, 'the worker turn belongs to a task of its own');
    const workerTask = (
      await db.pool.query<{ title: string; state: string; session_id: string }>(
        'SELECT title,state,session_id FROM tasks WHERE id=$1 AND owner_id=$2',
        [first.task_id, ownerId],
      )
    ).rows[0]!;
    assert.equal(workerTask.title, 'Read record a');
    assert.equal(workerTask.state, 'open');
    assert.equal(workerTask.session_id, first.task_id, 'a worker runs in its own session');
    assert.equal(
      (
        await db.pool.query<{ farm_run_id: string | null }>(
          'SELECT farm_run_id FROM tasks WHERE id=$1 AND owner_id=$2',
          [task.id, ownerId],
        )
      ).rows[0]!.farm_run_id,
      runId,
      'the task the owner is watching is bound to the run',
    );

    /* One lane, one worker: the other two items wait, which is the cap and not the stop. */
    assert.equal(
      (
        await db.pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM turns WHERE owner_id=$1 AND source_id LIKE 'orchestrator:%'",
          [ownerId],
        )
      ).rows[0]!.n,
      1,
    );

    /* The owner stops the task, from the chat the task was started in. */
    await runTurn(submitted.turnId);
    await tasks.execute(
      { threadId, turnId: submitted.turnId },
      { action: 'stop', id: task.id },
      submitted.messageId ?? null,
    );

    /*
     * The lane is empty now - the worker's turn was cancelled - so the only thing left that can
     * refuse the next item is the run's own state. Before the stop() change this is where the
     * scheduler claimed item b and started a second worker.
     */
    await until(async () => {
      const { rows } = await db.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM turns WHERE owner_id=$1 AND farm_run_id=$2
           AND status IN ('queued','running')`,
        [ownerId, runId],
      );
      return rows[0]!.n === 0 ? true : undefined;
    });
    assert.equal(await farm.store.claim(runId), undefined, 'a stopped run claims no next item');
    assert.deepEqual(
      (
        await db.pool.query<{ item_id: string }>(
          'SELECT item_id FROM farm_items WHERE owner_id=$1 AND run_id=$2 AND claimed_at IS NOT NULL',
          [ownerId, runId],
        )
      ).rows.map((row) => row.item_id),
      ['a'],
      'only the item that got a worker was ever claimed',
    );

    const outcome = await Promise.race([
      running,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('the run did not stop')), 30_000),
      ),
    ]);
    assert.ok(outcome, 'the scheduler wound the run down');
    const run = (
      await db.pool.query<{ state: string; stop_reason: string | null }>(
        'SELECT state,stop_reason FROM farm_runs WHERE id=$1 AND owner_id=$2',
        [runId, ownerId],
      )
    ).rows[0]!;
    assert.equal(run.state, 'stopped', 'the run is stopped, not merely empty');
    assert.match(run.stop_reason ?? '', /stopped the task/);
    assert.equal(
      (
        await db.pool.query<{ status: string }>(
          'SELECT status FROM turns WHERE id=$1 AND owner_id=$2',
          [first.id, ownerId],
        )
      ).rows[0]!.status,
      'cancelled',
      'the worker it had started was cancelled',
    );
    assert.equal(
      (
        await db.pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM turns WHERE owner_id=$1 AND source_id LIKE 'orchestrator:'||$2||':%'",
          [ownerId, runId],
        )
      ).rows[0]!.n,
      1,
      'no second worker was ever started',
    );
  },
);

/** Polls until the check answers, or gives up loudly rather than hanging the suite. */
async function until<T>(check: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const answer = await check();
    if (answer !== undefined) return answer;
    if (Date.now() > deadline) throw new Error('The state this case waits for never arrived.');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
