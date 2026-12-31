/*
 * A new turn taking over a task's conversation cancels the turns that were waiting, and only those.
 *
 * The cancel used to be a bare UPDATE with no event. It now goes through `cancelTurn` with the same
 * guard it always had - `waiting` - and this case pins the guard at the call site rather than at the
 * helper: a turn in the same conversation that has already finished must not be touched, and the one
 * that is cancelled must carry the takeover sentence rather than a generic one.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

test(
  'a task takeover cancels the waiting turn and leaves the finished one alone',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_takeover_${suffix}`;
    const bossSchema = `test_takeover_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'takeover-test-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    const environment = {
      DATABASE_URL: process.env.DATABASE_URL,
      PGBOSS_SCHEMA: process.env.PGBOSS_SCHEMA,
      MUTE_DATA_ROOT: process.env.MUTE_DATA_ROOT,
    };
    t.after(() => {
      for (const [key, value] of Object.entries(environment))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    });
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.MUTE_DATA_ROOT = root;

    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const { ownerId } = await import('../src/server/config.ts');
    await db.initializeDatabase();
    await thread.initializeThreads();
    t.after(() => thread.stopThreadWorkers().catch(() => {}));
    const { createSchedules } = await import('../src/server/schedules.ts');
    // `createTasks` reads the schedules table when a task carries a wake check; it only has to exist.
    await createSchedules({
      pool: db.pool,
      ownerId,
      scheduler: thread.boss,
      enqueueTurn: thread.enqueueTurn,
      refresh() {},
    }).initialize({ workers: false });
    const tasks = createTasks({ pool: db.pool, ownerId });
    await tasks.initialize();

    const chat = (await thread.activeThread(db.pool)).id;
    const session = randomUUID();
    const callerTurn = randomUUID();
    const message = randomUUID();
    const taskId = randomUUID();
    const taskTurn = randomUUID();
    const waiting = randomUUID();
    const finished = randomUUID();

    // The turn doing the replying: in the main chat, with no task of its own.
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status)
       VALUES($1,$2,$3,$3,'user','Send this to the task.','running')`,
      [callerTurn, ownerId, chat],
    );
    await db.pool.query(
      "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'user','Send this to the task.',$3,$4)",
      [message, ownerId, chat, callerTurn],
    );
    // The task and the turn that started it.
    await db.pool.query(
      `INSERT INTO tasks(id,owner_id,title,done_when,now_text,state,session_id,brief)
       VALUES($1,$2,'Synthetic task','It is done.','Do it.','open',$3,'The work.')`,
      [taskId, ownerId, session],
    );
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,started_at,finished_at,task_id)
       VALUES($1,$2,$3,$4,'task','Synthetic task work.','succeeded',now(),now(),$5)`,
      [taskTurn, ownerId, chat, session, taskId],
    );
    await db.pool.query('UPDATE tasks SET turn_id=$1 WHERE id=$2', [taskTurn, taskId]);
    // One waiting turn in the task's conversation, and one that already finished there.
    for (const [id, status] of [
      [waiting, 'waiting'],
      [finished, 'succeeded'],
    ] as const)
      await db.pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,finished_at)
         VALUES($1,$2,$3,$4,'task','Synthetic older turn.',$5, CASE WHEN $5='succeeded' THEN now() ELSE NULL END)`,
        [id, ownerId, chat, session, status],
      );

    await tasks.execute(
      { turnId: callerTurn, threadId: chat, sessionId: chat },
      { action: 'reply', ids: [taskId] },
      message,
    );

    const rows = (
      await db.pool.query('SELECT id,status FROM turns WHERE id=ANY($1::uuid[])', [
        [waiting, finished],
      ])
    ).rows;
    assert.equal(rows.find((row) => row.id === waiting)?.status, 'cancelled');
    assert.equal(
      rows.find((row) => row.id === finished)?.status,
      'succeeded',
      'a turn that had already finished was cancelled by the takeover',
    );
    const events = (
      await db.pool.query('SELECT type,summary FROM turn_events WHERE turn_id=$1', [waiting])
    ).rows;
    assert.deepEqual(
      events.map((event) => event.type),
      ['cancelled'],
      'the cancelled turn carries no line saying why',
    );
    assert.match(String(events[0]?.summary), /took over this conversation/);
  },
);
