import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/*
 * A run's workers are turns in sessions of their own, so a task's own session does not reach them.
 * They are found by the run that started them, which is the prefix of their source id. This has its
 * own database because it needs the module's pool to itself: the thread suite ends its pool in
 * cleanup, and a later test in that file cannot use it.
 */
test(
  'stopping a run cancels the turns it started, and stopping twice is not an error',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_cancel_run_${suffix}`;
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
    const { transaction } = await import('../src/server/transaction.ts');
    const { ownerId } = await import('../src/server/config.ts');
    t.after(async () => {
      await db.pool.end();
      await admin.end();
    });
    await db.initializeDatabase();
    const current = await thread.activeThread();
    const runId = randomUUID();
    const worker = async (task: string) => {
      const id = randomUUID();
      await db.pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,source_id,prompt,status,background)
         VALUES($1,$2,$3,$4,'task',$5,'Synthetic worker','running',true)`,
        [id, ownerId, current.id, randomUUID(), `orchestrator:${runId}:${task}:1`],
      );
      return id;
    };
    const first = await worker('t1');
    const second = await worker('t2');
    const unrelated = randomUUID();
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,source,source_id,prompt,status,background)
       VALUES($1,$2,$3,'event',$4,'Synthetic queued work','running',true)`,
      [unrelated, ownerId, current.id, `event:${unrelated}`],
    );
    const status = async (id: string) =>
      (await db.pool.query<{ status: string }>('SELECT status FROM turns WHERE id=$1', [id]))
        .rows[0]!.status;
    const stopRun = () =>
      transaction(
        (client) =>
          thread.cancelTurns(
            client,
            current.id,
            { sourcePrefix: `orchestrator:${runId}:`, background: true },
            undefined,
            'agent',
          ),
        db.pool,
      );
    const stopped = await stopRun();
    assert.deepEqual([...stopped.ids].sort(), [first, second].sort());
    assert.equal(await status(first), 'cancelled');
    assert.equal(await status(second), 'cancelled');
    assert.equal(await status(unrelated), 'running', 'a turn the run did not start is left alone');
    const again = await stopRun();
    assert.deepEqual(again.ids, [], 'stopping a stopped run cancels nothing and throws nothing');
  },
);
