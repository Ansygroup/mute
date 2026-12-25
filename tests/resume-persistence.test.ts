import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

// The stored half of resume: one row per call.
// The idempotency key survives a re-record.
// The decision is read back from the row, not from a value the runtime rebuilt from memory.

test(
  'a stored call keeps one row and decides from its status and kind',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_pending_calls_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'mute-pending-calls-'));
    process.env.MUTE_DATA_ROOT = dataDirectory;
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { createPendingCalls } = await import('../src/server/pending-calls.ts');
    const store = createPendingCalls({ pool, ownerId: 'local-development' });
    await store.initialize();
    const turnId = randomUUID();

    await store.record(turnId, {
      id: 'call-1',
      tool: 'read_file',
      kind: 'read',
      status: 'pending',
      attempt: 1,
      idempotencyKey: 'key-1',
    });
    await store.record(turnId, {
      id: 'call-2',
      tool: 'send_message',
      kind: 'send',
      status: 'started',
      attempt: 1,
      idempotencyKey: 'key-2',
    });

    const decisions = await store.decide(turnId);
    assert.equal(decisions.length, 2);
    assert.equal(decisions[0].decision.kind, 'run', 'a call that never started runs');
    assert.equal(decisions[1].decision.kind, 'ask', 'an interrupted send asks the owner');

    await store.record(turnId, {
      id: 'call-1',
      tool: 'read_file',
      kind: 'read',
      status: 'done',
      attempt: 1,
      idempotencyKey: 'key-1',
    });
    const after = await store.load(turnId);
    assert.equal(after.length, 2, 'recording the same call keeps one row');
    const first = after.find((call) => call.id === 'call-1')!;
    assert.equal(first.status, 'done');
    assert.equal(first.attempt, 2, 'a second record is a second attempt');
    assert.equal(first.idempotencyKey, 'key-1', 'the key survives a re-record');
    assert.equal((await store.decide(turnId))[0].decision.kind, 'skip');
  },
);
