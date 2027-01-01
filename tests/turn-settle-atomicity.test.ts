/*
 * A turn that is settled has its line in the same write.
 *
 * `settleAnsweredTurn` used to move the row to succeeded and then write the event that says why in
 * a second transaction whose failure was only logged. The row then read 'succeeded' with no event,
 * and the only place that said why was a log line on another host. The case here makes the event
 * write fail and asserts the row did not move: either the owner gets both, or the turn stays
 * running for the next sweep.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

test(
  'a settle whose event cannot be written leaves the turn running, not a success with no line',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_settle_${suffix}`;
    const bossSchema = `test_settle_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'settle-test-'));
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

    const expiredThread = (await thread.activeThread(db.pool)).id;
    const turnId = randomUUID();
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,started_at,lease_expires_at,answered_at)
       VALUES($1,$2,$3,$4,'user','Synthetic answered turn','running',now()-interval '2 minutes',now()-interval '1 minute',now()-interval '90 seconds')`,
      [turnId, ownerId, expiredThread, randomUUID()],
    );
    await db.pool.query(
      "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'assistant','The answer that was already sent.',$3,$4)",
      [randomUUID(), ownerId, expiredThread, turnId],
    );

    // The event write is made to fail the way a broken database makes it fail, not by mocking it.
    await db.pool.query('ALTER TABLE turn_events RENAME TO turn_events_unwritable');
    try {
      await thread.sweepExpiredTurns({});
    } finally {
      await db.pool.query('ALTER TABLE turn_events_unwritable RENAME TO turn_events');
    }

    const row = (
      await db.pool.query('SELECT status FROM turns WHERE id=$1 AND owner_id=$2', [turnId, ownerId])
    ).rows[0];
    assert.equal(
      row?.status,
      'running',
      'the turn was settled as a success while the line that says why could not be written',
    );
    const events = (
      await db.pool.query('SELECT count(*)::int AS n FROM turn_events WHERE turn_id=$1', [turnId])
    ).rows[0].n;
    assert.equal(events, 0, 'a settle wrote an event the failing write should have taken with it');

    // With the table back, the same sweep settles it and says why.
    await thread.sweepExpiredTurns({});
    const settled = (
      await db.pool.query('SELECT status FROM turns WHERE id=$1 AND owner_id=$2', [turnId, ownerId])
    ).rows[0];
    assert.equal(settled?.status, 'succeeded');
    const written = (
      await db.pool.query('SELECT type,summary FROM turn_events WHERE turn_id=$1', [turnId])
    ).rows;
    assert.deepEqual(
      written.map((event) => event.type),
      ['finished'],
    );
    assert.match(
      String(written[0]?.summary),
      /its answer was already sent, and the end of the turn was not recorded/,
    );
  },
);
