import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import {
  deleteLockKey,
  legacyLocksTable,
  lockKey,
  lockSetup,
  locksBackfill,
  locksTable,
  muteLocksTable,
} from '../src/server/locks.ts';

// The expand phase of the lock-table rename: both tables exist, every lock
// is taken on both rows (legacy first), and existing sentinel keys are
// merged into the new table idempotently. A process from before the rename
// locks only the legacy row and must still exclude a new process, and the
// other way round; the contract phase is a later release.
const legacy = 'nod_locks';

type FakeClient = {
  statements: string[];
  query: (statement: string, values?: unknown[]) => Promise<{ rowCount: number; rows: never[] }>;
};

function fakeClient(selectRowCounts: number[] = []): FakeClient {
  const statements: string[] = [];
  return {
    statements,
    query: async (statement: string) => {
      statements.push(statement);
      const rowCount = statement.startsWith('SELECT 1 FROM') ? (selectRowCounts.shift() ?? 1) : 1;
      return { rowCount, rows: [] };
    },
  };
}

const asClient = (fake: FakeClient) => fake as unknown as Parameters<typeof lockKey>[0];

test('the schema statements create both lock tables, legacy first', () => {
  assert.equal(legacyLocksTable, `CREATE TABLE IF NOT EXISTS ${legacy} (key text PRIMARY KEY)`);
  assert.equal(muteLocksTable, 'CREATE TABLE IF NOT EXISTS mute_locks (key text PRIMARY KEY)');
  assert.equal(locksTable, `${legacyLocksTable}; ${muteLocksTable}`);
});

test('the backfill merges sentinel keys idempotently and skips held rows', () => {
  assert.equal(
    locksBackfill,
    `WITH source AS (SELECT key FROM ${legacy} FOR UPDATE SKIP LOCKED) ` +
      'INSERT INTO mute_locks(key) SELECT key FROM source ON CONFLICT DO NOTHING',
  );
});

test('lockKey locks the legacy row before the new row', async () => {
  const fake = fakeClient();
  await lockKey(asClient(fake), 'thread:owner');
  assert.deepEqual(fake.statements, [
    `SELECT 1 FROM ${legacy} WHERE key=$1 FOR UPDATE`,
    'SELECT 1 FROM mute_locks WHERE key=$1 FOR UPDATE',
  ]);
});

test('lockKey creates a missing sentinel in each table, then locks it', async () => {
  const fake = fakeClient([0, 1, 0, 1]);
  await lockKey(asClient(fake), 'thread:owner');
  assert.deepEqual(fake.statements, [
    `SELECT 1 FROM ${legacy} WHERE key=$1 FOR UPDATE`,
    `INSERT INTO ${legacy}(key) VALUES($1) ON CONFLICT DO NOTHING`,
    `SELECT 1 FROM ${legacy} WHERE key=$1 FOR UPDATE`,
    'SELECT 1 FROM mute_locks WHERE key=$1 FOR UPDATE',
    'INSERT INTO mute_locks(key) VALUES($1) ON CONFLICT DO NOTHING',
    'SELECT 1 FROM mute_locks WHERE key=$1 FOR UPDATE',
  ]);
});

test('deleteLockKey deletes both sentinels in lock order', async () => {
  const fake = fakeClient();
  await deleteLockKey(asClient(fake), 'per-turn-key');
  assert.deepEqual(fake.statements, [
    `DELETE FROM ${legacy} WHERE key=$1`,
    'DELETE FROM mute_locks WHERE key=$1',
  ]);
});

test('lockSetup creates each table in its own savepoint, then locks both rows', async () => {
  const fake = fakeClient();
  await lockSetup(asClient(fake), 'lanes');
  assert.deepEqual(fake.statements, [
    'SAVEPOINT mute_locks',
    legacyLocksTable,
    'RELEASE SAVEPOINT mute_locks',
    'SAVEPOINT mute_locks',
    muteLocksTable,
    'RELEASE SAVEPOINT mute_locks',
    `SELECT 1 FROM ${legacy} WHERE key=$1 FOR UPDATE`,
    'SELECT 1 FROM mute_locks WHERE key=$1 FOR UPDATE',
  ]);
});

test('lockSetup survives a create race on one table and still creates the other', async () => {
  const fake = fakeClient();
  const query = fake.query;
  fake.query = async (statement: string, values?: unknown[]) => {
    if (statement === legacyLocksTable) {
      fake.statements.push(statement);
      throw Object.assign(new Error('duplicate'), { code: '42710' });
    }
    return query(statement, values);
  };
  await lockSetup(asClient(fake), 'lanes');
  assert.deepEqual(fake.statements, [
    'SAVEPOINT mute_locks',
    legacyLocksTable,
    'ROLLBACK TO SAVEPOINT mute_locks',
    'SAVEPOINT mute_locks',
    muteLocksTable,
    'RELEASE SAVEPOINT mute_locks',
    `SELECT 1 FROM ${legacy} WHERE key=$1 FOR UPDATE`,
    'SELECT 1 FROM mute_locks WHERE key=$1 FOR UPDATE',
  ]);
});

test(
  'an existing install gains the new table, merges its keys, and old and new locks exclude each other',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const schema = 'test_locks_' + randomUUID().replaceAll('-', '');
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const database = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    t.after(async () => {
      await database.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const keys = async (table: string) =>
      (await database.query<{ key: string }>(`SELECT key FROM ${table} ORDER BY key`)).rows.map(
        (row) => row.key,
      );

    // An install from before the rename: only the legacy table, with rows.
    await database.query(`CREATE TABLE ${legacy} (key text PRIMARY KEY)`);
    await database.query(`INSERT INTO ${legacy}(key) VALUES('held'),('thread:owner')`);

    // Startup creates the new table and merges; both steps are idempotent.
    await database.query(locksTable);
    await database.query(locksBackfill);
    await database.query(locksTable);
    await database.query(locksBackfill);
    assert.deepEqual(await keys('mute_locks'), ['held', 'thread:owner']);
    assert.deepEqual(await keys(legacy), ['held', 'thread:owner']);

    // A key held by a live transaction is skipped by the merge, not waited
    // on, and is merged by the next run once the holder commits.
    const holder = await database.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT 1 FROM ${legacy} WHERE key='held' FOR UPDATE`);
      await database.query(`INSERT INTO ${legacy}(key) VALUES('late')`);
      await database.query(`DELETE FROM mute_locks WHERE key='held'`);
      await database.query(locksBackfill);
      assert.deepEqual(await keys('mute_locks'), ['late', 'thread:owner']);
      await holder.query('COMMIT');
    } finally {
      await holder.query('ROLLBACK').catch(() => {});
      holder.release();
    }
    await database.query(locksBackfill);
    assert.deepEqual(await keys('mute_locks'), ['held', 'late', 'thread:owner']);

    // Old-style lock (legacy row only) blocks a new dual lock, and a new
    // dual lock blocks the old-style lock: neither process can slip past
    // the other during the transition.
    for (const oldFirst of [true, false]) {
      const first = await database.connect();
      const second = await database.connect();
      try {
        await first.query('BEGIN');
        await second.query('BEGIN');
        if (oldFirst)
          await first.query(`SELECT 1 FROM ${legacy} WHERE key='thread:owner' FOR UPDATE`);
        else await lockKey(first, 'thread:owner');
        let settled = false;
        const pending = (
          oldFirst
            ? lockKey(second, 'thread:owner')
            : second.query(`SELECT 1 FROM ${legacy} WHERE key='thread:owner' FOR UPDATE`)
        ).then(() => {
          settled = true;
        });
        await delay(250);
        assert.equal(settled, false, `oldFirst=${oldFirst}: second lock must wait`);
        await first.query('COMMIT');
        await pending;
        assert.equal(settled, true);
        await second.query('COMMIT');
      } finally {
        await first.query('ROLLBACK').catch(() => {});
        await second.query('ROLLBACK').catch(() => {});
        first.release();
        second.release();
      }
    }

    // Deleting a per-turn sentinel removes it from both tables.
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      await lockKey(client, 'per-turn-key');
      await deleteLockKey(client, 'per-turn-key');
      await client.query('COMMIT');
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
    assert.deepEqual(await keys('mute_locks'), ['held', 'late', 'thread:owner']);
    assert.deepEqual(await keys(legacy), ['held', 'late', 'thread:owner']);
  },
);
