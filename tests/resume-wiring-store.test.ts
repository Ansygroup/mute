import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

// The store half of the wiring.
// A call is recorded before it goes out and marked done only when it returns.
// The turn's rows are cleared once a resumed turn has been told about them.

test(
  'a started call is asked about, a returned call is skipped, and clearing empties the turn',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_resume_wiring_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'mute-resume-wiring-'));
    process.env.MUTE_DATA_ROOT = dataDirectory;
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { createPendingCalls } = await import('../src/server/pending-calls.ts');
    const store = createPendingCalls({ pool, ownerId: 'local-development' });
    await store.initialize();
    const turnId = randomUUID();
    const call = {
      id: 'call-1',
      tool: 'send_message',
      kind: 'send' as const,
      status: 'started' as const,
      attempt: 1,
      idempotencyKey: randomUUID(),
    };

    await store.record(turnId, call);
    const interrupted = await store.decide(turnId);
    assert.equal(interrupted.length, 1);
    assert.equal(interrupted[0]?.decision.kind, 'ask');
    assert.equal(interrupted[0]?.call.idempotencyKey, call.idempotencyKey);

    await store.setStatus(turnId, call.id, 'done');
    const returned = await store.decide(turnId);
    assert.equal(returned[0]?.decision.kind, 'skip');
    assert.equal(returned[0]?.call.attempt, 1);

    await store.clear(turnId);
    assert.deepEqual(await store.load(turnId), []);
  },
);
