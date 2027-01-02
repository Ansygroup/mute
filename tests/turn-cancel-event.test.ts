/*
 * A cancelled turn says so.
 *
 * Every cancellation in the engine goes through one helper now, and the helper writes the status and
 * the line that explains it in the same transaction. Before it, a turn could be cancelled with no
 * event at all: the owner sees a turn that stopped, and nothing on the record says whether it was
 * stopped, replaced, or broke.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

test(
  'cancelling a turn writes the line that says why, in the same transaction',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_cancel_${suffix}`;
    const bossSchema = `test_cancel_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'cancel-test-'));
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
    const { transaction } = await import('../src/server/transaction.ts');
    const { ownerId } = await import('../src/server/config.ts');
    await db.initializeDatabase();

    const active = (await thread.activeThread(db.pool)).id;
    const queued = randomUUID();
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status)
       VALUES($1,$2,$3,$4,'user','Synthetic queued turn','queued')`,
      [queued, ownerId, active, randomUUID()],
    );

    await transaction((client) => thread.cancelTurns(client, active), db.pool);

    const row = (
      await db.pool.query('SELECT status FROM turns WHERE id=$1 AND owner_id=$2', [queued, ownerId])
    ).rows[0];
    assert.equal(row?.status, 'cancelled');
    const events = (
      await db.pool.query('SELECT type,summary FROM turn_events WHERE turn_id=$1', [queued])
    ).rows;
    assert.deepEqual(
      events.map((event) => event.type),
      ['cancelled'],
      'a cancelled turn carries no line saying it was cancelled',
    );
    assert.notEqual(String(events[0]?.summary ?? '').trim(), '', 'the line says nothing');
  },
);
