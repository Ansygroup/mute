import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/*
 * A run's workers are turns in sessions of their own, so the task's own turn cannot see them, and
 * a worker that was dropped leaves a part of the task missing while the task looks finished from
 * the inside. The rule is a query over those rows, so this runs against a real Postgres rather
 * than a map that mirrors the query I wrote.
 */
test(
  'a task cannot close as done while one of its workers was dropped',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_worker_drop_${suffix}`;
    const bossSchema = `test_worker_drop_boss_${suffix}`;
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

    const submitted = await thread.submitUserMessage('Read the two records.', []);
    await db.pool.query("UPDATE turns SET status='running',started_at=now() WHERE id=$1", [
      submitted.turnId,
    ]);
    const threadId = (await thread.activeThread()).id;
    const started = (await tasks.execute(
      { threadId, turnId: submitted.turnId },
      {
        action: 'start',
        title: 'Read the two records',
        message: 'Read both of them.',
        doneWhen: 'Both records are read.',
      },
      submitted.messageId ?? null,
    )) as { id: string };
    await db.pool.query(
      "UPDATE turns SET status='succeeded',finished_at=now() WHERE id=$1 AND owner_id=$2",
      [submitted.turnId, ownerId],
    );
    const child = (
      await db.pool.query<{ id: string }>(
        'SELECT id FROM turns WHERE owner_id=$1 AND task_id=$2 ORDER BY created_at LIMIT 1',
        [ownerId, started.id],
      )
    ).rows[0]!;

    /* The run, and one worker of it that never finished its part. */
    const runId = randomUUID();
    const workerSource = `orchestrator:${runId}:${started.id}:1`;
    await db.pool.query(
      `UPDATE tasks SET farm_run_id=$1,revision=1,applied_revision=1,waiting_for='[]'::jsonb,next_check=NULL
       WHERE id=$2 AND owner_id=$3`,
      [runId, started.id, ownerId],
    );
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,source,source_id,prompt,channel,background,session_id,status,finished_at)
       VALUES($1,$2,$3,'task',$4,'read the second record','task',true,$3,'failed',now())`,
      [randomUUID(), ownerId, threadId, workerSource],
    );

    const finish = async (status: 'done' | 'cancelled') => {
      await db.pool.query("UPDATE turns SET status='running',finished_at=NULL WHERE id=$1", [
        child.id,
      ]);
      return tasks.execute(
        { threadId, turnId: child.id },
        { action: 'finish', id: started.id, status, result: 'Both records are read.' },
        null,
      );
    };
    await assert.rejects(finish('done'), /did not finish/, 'a missing part blocks done');
    assert.equal(
      (await db.pool.query('SELECT state FROM tasks WHERE id=$1', [started.id])).rows[0].state,
      'open',
      'the task stays open while the worker is missing',
    );

    /* The part arrives: the same finish now goes through. */
    await db.pool.query(
      "UPDATE turns SET status='succeeded',finished_at=now() WHERE owner_id=$1 AND source_id=$2",
      [ownerId, workerSource],
    );
    await finish('done');
    assert.equal(
      (await db.pool.query('SELECT state FROM tasks WHERE id=$1', [started.id])).rows[0].state,
      'done',
      'a task whose workers all finished closes as done',
    );
  },
);
