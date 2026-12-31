import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/*
 * A task's fate is decided in the transaction that decides the turn's, not before it. These are the
 * three sequences that matter: the success closes the task in the same breath as the row; a write
 * that fails takes the close back with it; and a turn already recorded as cancelled cannot be
 * closed afterwards by a late caller.
 *
 * Why the order is the whole point: cancelTurns writes the row to cancelled and aborts the run; the
 * settle transaction writes the row from result.status; whichever commits last decides the row, and
 * the task close at src/server/thread.ts:4156 has already happened by then. The close must follow
 * the row, not the runtime's claim.
 *
 * What this file does not pin, and why, so nobody reads it as missing coverage: the close is
 * deliberately attempted inside that transaction for a turn that is no longer active, and the
 * rollback is what keeps the task open. A case that spies on settleTask and asserts it was never
 * called asserts the attempt rather than the outcome, and the attempt is not the invariant - the
 * task's state is. That reading closed the stop-between patch as covered rather than cutting it a
 * third time; the state assertions below are the ones that carry it.
 */

test(
  'a task closes with the turn that succeeded, and only with it',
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
    const { transaction } = await import('../src/server/transaction.ts');
    const ownerId = 'local-development';
    const tasks = createTasks({ pool, ownerId });
    await tasks.initialize();

    const runningTask = async () => {
      const threadId = randomUUID();
      const sessionId = randomUUID();
      const taskId = randomUUID();
      const turnId = randomUUID();
      /*
       * One active thread per owner is a unique index, so the case before this one has to be
       * archived first. A 23505 here is the fixture, not the code under test.
       */
      await pool.query(
        'UPDATE threads SET archived_at=now() WHERE owner_id=$1 AND archived_at IS NULL',
        [ownerId],
      );
      await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
      await pool.query(
        `INSERT INTO tasks(id,owner_id,session_id,title,done_when,now_text,state,revision,applied_revision,waiting_for)
         VALUES($1,$2,$3,'Synthetic task','It is finished','Working','open',1,1,'[]'::jsonb)`,
        [taskId, ownerId, sessionId],
      );
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,task_id)
         VALUES($1,$2,$3,$4,'task','Work on it','running',$5)`,
        [turnId, ownerId, threadId, sessionId, taskId],
      );
      return { threadId, taskId, turnId };
    };
    const stateOf = async (taskId: string) =>
      (await pool.query('SELECT state FROM tasks WHERE id=$1', [taskId])).rows[0].state;

    // The success: the close and the row are one write, so the task is done and the turn says so.
    const succeeded = await runningTask();
    await transaction(async (client) => {
      await tasks.settle(
        { threadId: succeeded.threadId, turnId: succeeded.turnId },
        'Finished.',
        client,
      );
      await client.query("UPDATE turns SET status='succeeded' WHERE id=$1", [succeeded.turnId]);
    }, pool);
    assert.equal(
      await stateOf(succeeded.taskId),
      'done',
      'a succeeded turn must still close its task',
    );

    // The same transaction failing takes the close with it: this is a cancelled turn by construction,
    // because a turn that ends any other way never writes that row and never reaches the close.
    const rolledBack = await runningTask();
    await transaction(async (client) => {
      await tasks.settle(
        { threadId: rolledBack.threadId, turnId: rolledBack.turnId },
        'Finished.',
        client,
      );
      throw new Error('the turn write failed');
    }, pool).catch(() => {});
    assert.equal(
      await stateOf(rolledBack.taskId),
      'open',
      'a close inside a transaction that did not commit must leave the task open',
    );

    // A late caller cannot close a task for a turn already recorded as cancelled. The refusal is
    // the close's own answer rather than a throw, so the caller can write it on the turn: nothing is
    // written to the task, and the reason names the turn rather than the condition.
    const cancelled = await runningTask();
    await pool.query("UPDATE turns SET status='cancelled' WHERE id=$1", [cancelled.turnId]);
    const declined = await transaction(
      (client) =>
        tasks.settle(
          { threadId: cancelled.threadId, turnId: cancelled.turnId },
          'Finished.',
          client,
        ),
      pool,
    );
    assert.equal(declined.closed, false, 'a cancelled turn cannot be settled');
    assert.equal(declined.reason, 'turn_no_longer_running');
    assert.equal(await stateOf(cancelled.taskId), 'open', 'and the task it named stays open');
    assert.equal(
      await stateOf(cancelled.taskId),
      'open',
      'a cancelled turn leaves its task open: the record cannot say the work finished',
    );
  },
);
