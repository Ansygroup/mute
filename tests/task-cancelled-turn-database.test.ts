import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { taskFolderPath } from '../src/server/task-workspace.ts';

/*
 * A cancelled turn on a task that is still open.
 *
 * The turn runner has a branch that marks a turn cancelled with its own statement and does not touch
 * the task row (src/server/thread.ts, the `signal.aborted && !stopping` branch in the runner's
 * finally), so "turn cancelled, task open" is a row state this code produces on purpose. The folder
 * has to say what the rows say: the task is open, so the task is not over. Saying cancelled there
 * would make the view disagree with the rows, which is the defect this whole file exists to catch.
 *
 * The rows are written here rather than driven through an abort, because the abort path needs a
 * runtime that aborts mid-turn; what is under test is the folder for the row state that path leaves.
 */
test(
  'a cancelled turn on an open task leaves the task open, not cancelled',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_task_cancelled_${suffix}`;
    const dataRoot = await mkdtemp(join(tmpdir(), 'mute-task-cancelled-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.MUTE_DATA_ROOT = dataRoot;

    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const { createTaskFolders } = await import('../src/server/task-workspace.ts');
    const ownerId = 'local-development';

    t.after(async () => {
      await thread.stopThreadWorkers().catch(() => {});
      await db.pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
      await rm(dataRoot, { recursive: true, force: true });
    });

    await db.initializeDatabase();
    await thread.initializeThreads();
    await createTasks({ pool: db.pool, ownerId }).initialize();

    const activeThread = await thread.activeThread();
    const taskId = randomUUID();
    const turnId = randomUUID();
    const sessionId = randomUUID();
    // The two rows point at each other, so each is written with the other's link left empty and the
    // link is filled in after. This is the schema's order, not a choice.
    await db.pool.query(
      `INSERT INTO tasks(id,owner_id,title,done_when,now_text,state,session_id,brief)
       VALUES($1,$2,'Send the invoice','The accountant has it.','Send it.','open',$3,'The invoice.')`,
      [taskId, ownerId, sessionId],
    );
    // The turn is cancelled, the task is open: the state the runner's own abort branch leaves.
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,started_at,finished_at,task_id)
       VALUES($1,$2,$3,$4,'user','Send the invoice.','cancelled',now(),now(),$5)`,
      [turnId, ownerId, activeThread.id, sessionId, taskId],
    );
    await db.pool.query('UPDATE tasks SET turn_id=$1 WHERE id=$2', [turnId, taskId]);
    await createTaskFolders({ dataRoot, ownerId }).record(db.pool as never, taskId);
    const state = JSON.parse(
      await readFile(
        join(taskFolderPath({ dataRoot, ownerId }, activeThread.id, taskId), 'state.json'),
        'utf8',
      ),
    );
    const row = (
      await db.pool.query<{ state: string; status: string }>(
        'SELECT t.state, u.status FROM tasks t JOIN turns u ON u.id=$2 WHERE t.id=$1',
        [taskId, turnId],
      )
    ).rows[0]!;
    assert.equal(row.state, 'open');
    assert.equal(row.status, 'cancelled');
    assert.equal(
      state.verdict,
      'waiting',
      `the folder says ${state.verdict} while the row is open`,
    );
    assert.equal(state.reason, 'the turn was cancelled and the task is still open');
  },
);
