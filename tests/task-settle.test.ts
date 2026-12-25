import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/*
 * A task's fate is the turn's outcome, not the caller's optimism. The turn row is the record: a
 * turn recorded as cancelled did not finish its work, so it cannot leave a task marked done.
 */

test(
  'only a turn that succeeded closes its task',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_task_settle_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { createTasks } = await import('../src/server/tasks.ts');
    const ownerId = 'local-development';
    const tasks = createTasks({ pool, ownerId });
    await tasks.initialize();

    const openTask = async (turnStatus: string) => {
      const threadId = randomUUID();
      const sessionId = randomUUID();
      const taskId = randomUUID();
      const turnId = randomUUID();
      await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
      await pool.query(
        `INSERT INTO tasks(id,owner_id,session_id,title,done_when,now_text,state,revision,applied_revision,waiting_for)
         VALUES($1,$2,$3,'Synthetic task','It is finished','Working','open',1,1,'[]'::jsonb)`,
        [taskId, ownerId, sessionId],
      );
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,task_id)
         VALUES($1,$2,$3,$4,'task','Work on it',$5,$6)`,
        [turnId, ownerId, threadId, sessionId, turnStatus, taskId],
      );
      return { threadId, taskId, turnId };
    };

    // The case that did not exist: the turn is cancelled, so the work did not finish.
    const cancelled = await openTask('cancelled');
    await tasks.settle({ threadId: cancelled.threadId, turnId: cancelled.turnId }, 'Finished.');
    assert.equal(
      (await pool.query('SELECT state FROM tasks WHERE id=$1', [cancelled.taskId])).rows[0].state,
      'open',
      'a cancelled turn must leave its task open: the record cannot say the work finished',
    );

    // The common path still closes the task, so the fix is not a leak.
    const succeeded = await openTask('succeeded');
    await tasks.settle({ threadId: succeeded.threadId, turnId: succeeded.turnId }, 'Finished.');
    assert.equal(
      (await pool.query('SELECT state FROM tasks WHERE id=$1', [succeeded.taskId])).rows[0].state,
      'done',
      'a succeeded turn must still close its task',
    );

    // A waiting turn is not finished either.
    const waiting = await openTask('waiting');
    await tasks.settle({ threadId: waiting.threadId, turnId: waiting.turnId }, 'Finished.');
    assert.equal(
      (await pool.query('SELECT state FROM tasks WHERE id=$1', [waiting.taskId])).rows[0].state,
      'open',
      'a turn waiting on the owner has not finished the work, so its task stays open',
    );
  },
);
