/*
 * A turn a restart puts back in the queue says why.
 *
 * The requeue and its line used to be two writes: the row moved to `queued` and the `resume` event
 * was written afterwards in its own transaction whose failure was only logged. A resumed turn then
 * read as queued with nothing on its record saying a restart put it there.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

test(
  'a restarted turn is requeued and its line is written in the same transaction',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_resume_${suffix}`;
    const bossSchema = `test_resume_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'resume-test-'));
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
    const { ownerId } = await import('../src/server/config.ts');
    await db.initializeDatabase();

    const active = (await thread.activeThread(db.pool)).id;
    const turnId = randomUUID();
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,started_at,restart_resumes)
       VALUES($1,$2,$3,$4,'user','Synthetic interrupted turn','running',now(),0)`,
      [turnId, ownerId, active, randomUUID()],
    );

    assert.equal(await thread.resumeRestartedTurn(turnId), true);

    const row = (
      await db.pool.query('SELECT status,restart_resumes FROM turns WHERE id=$1 AND owner_id=$2', [
        turnId,
        ownerId,
      ])
    ).rows[0];
    assert.equal(row?.status, 'queued');
    assert.equal(row?.restart_resumes, 1);
    const events = (
      await db.pool.query('SELECT type,summary FROM turn_events WHERE turn_id=$1', [turnId])
    ).rows;
    assert.deepEqual(
      events.map((event) => event.type),
      ['resume'],
      'a resumed turn carries no line saying a restart put it back in the queue',
    );
    assert.match(String(events[0]?.summary), /Continuing after a restart/);
  },
);
