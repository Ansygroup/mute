import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// A yes whose execution turn dies while the server is up must not stay confirmed for ever.
// The boot sweep cannot cover it: the turn is still running when the sweep runs, and a turn that
// fails in the same process never sees a sweep at all. Its own file because db.ts caches a pool on
// first import, so a second schema cannot share a file with a test that already imported it.

test(
  'a yes whose turn fails is settled with the turn',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_fail_${suffix}`;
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
    const thread = await import('../src/server/thread.ts');
    const ownerId = 'local-development';

    const threadId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);

    /** A running turn with a confirmed approval on it, and a lease that has already run out. */
    const running = async (expired: boolean) => {
      const turnId = randomUUID();
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,lease_expires_at)
         VALUES($1,$2,$3,$4,'user','send the report','running',
           CASE WHEN $5::boolean THEN now()-interval '1 minute' ELSE now()+interval '10 minutes' END)`,
        [turnId, ownerId, threadId, randomUUID(), expired],
      );
      const id = randomUUID();
      await pool.query(
        `INSERT INTO approvals(id,owner_id,thread_id,turn_id,execution_turn_id,action,target,args,status,expires_at)
         VALUES($1,$2,$3,$4,$4,'send_message','to=telegram:owner','{}'::jsonb,'confirmed',now()+interval '30 minutes')`,
        [id, ownerId, threadId, turnId],
      );
      return { turnId, id };
    };

    const status = async (id: string) =>
      (await pool.query<{ status: string }>('SELECT status FROM approvals WHERE id=$1', [id]))
        .rows[0]?.status;

    // The turn dies while the server is up: its lease runs out and the sweep fails it.
    const failed = await running(true);
    await thread.sweepExpiredTurns({});
    assert.equal(
      (await pool.query('SELECT status FROM turns WHERE id=$1', [failed.turnId])).rows[0].status,
      'failed',
      'the expired turn is failed',
    );
    assert.equal(
      await status(failed.id),
      'uncertain',
      'the yes must not keep saying confirmed after the turn it was for failed',
    );

    // A turn that is still working keeps its yes: the call may still run.
    const live = await running(false);
    await thread.sweepExpiredTurns({});
    assert.equal(await status(live.id), 'confirmed', 'a running turn keeps its yes');
  },
);
