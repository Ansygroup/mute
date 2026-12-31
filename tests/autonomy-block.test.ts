import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// A refused call is kept with what it wanted to act on and the reason it was stopped.
// Without this row a gate that fails closed is silent about the capability it costs.

test(
  'a blocked call is stored with its tool, its target and its reason',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_autonomy_block_${suffix}`;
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
    const { createPendingCalls } = await import('../src/server/pending-calls.ts');
    const store = createPendingCalls({ pool, ownerId: 'local-development' });
    await store.initialize();

    const turnId = randomUUID();
    await store.recordBlocked(turnId, {
      id: 'blocked-1',
      tool: 'send_message',
      kind: 'send',
      target: 'to=telegram:owner',
      args: { to: 'telegram:owner', text: 'hello' },
      reason:
        'send_message reaches outside the turn. Nobody is in this turn and it carries no approval.',
      idempotencyKey: 'key-1',
    });

    const rows = await pool.query(
      'SELECT tool, kind, status, target, reason FROM pending_tool_calls WHERE owner_id=$1 AND turn_id=$2',
      ['local-development', turnId],
    );
    assert.equal(rows.rowCount, 1);
    assert.equal(rows.rows[0].tool, 'send_message');
    assert.equal(rows.rows[0].status, 'refused');
    assert.equal(rows.rows[0].target, 'to=telegram:owner');
    assert.match(rows.rows[0].reason, /no approval/);

    // Recording the same refusal twice does not pile up rows.
    await store.recordBlocked(turnId, {
      id: 'blocked-1',
      tool: 'send_message',
      kind: 'send',
      target: 'to=telegram:owner',
      args: { to: 'telegram:owner', text: 'hello' },
      reason: 'same',
      idempotencyKey: 'key-1',
    });
    const again = await pool.query(
      'SELECT count(*)::int AS n FROM pending_tool_calls WHERE turn_id=$1',
      [turnId],
    );
    assert.equal(again.rows[0].n, 1);

    // Clearing the turn's in-flight calls is what a resumed turn does; the refusal survives it.
    await store.record(turnId, {
      id: 'in-flight-1',
      tool: 'read_source',
      kind: 'read',
      status: 'started',
      attempt: 1,
      idempotencyKey: 'key-2',
    });
    await store.clear(turnId);
    const left = await pool.query(
      'SELECT tool, status FROM pending_tool_calls WHERE owner_id=$1 AND turn_id=$2',
      ['local-development', turnId],
    );
    assert.deepEqual(
      left.rows.map((row) => row.tool),
      ['send_message'],
    );
    assert.equal(left.rows[0].status, 'refused');
  },
);
