import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// The initiative layer writes what it noticed before it decides anything.
// A finding is keyed by the watcher and what it is about.
// The same thing seen again moves last_seen instead of piling up rows, and two things stay two.

test(
  'the same finding seen three times leaves one row, and two findings stay two',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_initiative_candidates_${suffix}`;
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
    const { createInitiativeCandidates } = await import('../src/server/initiative-candidates.ts');
    const store = createInitiativeCandidates({ pool, ownerId: 'local-development' });
    await store.initialize();

    const first = await store.record({
      watcher: 'unfinished-turn',
      key: 'turn-1',
      evidence: { turnId: 'turn-1', threadId: 'thread-1' },
    });
    const second = await store.record({
      watcher: 'unfinished-turn',
      key: 'turn-1',
      evidence: { turnId: 'turn-1', threadId: 'thread-1' },
    });
    await store.record({
      watcher: 'unfinished-turn',
      key: 'turn-2',
      evidence: { turnId: 'turn-2', threadId: 'thread-2' },
    });

    const rows = await store.list();
    assert.equal(rows.length, 2);
    assert.equal(second.id, first.id);
    assert.ok(new Date(second.lastSeen).getTime() >= new Date(first.lastSeen).getTime());
    assert.deepEqual(rows.map((row) => row.key).sort(), ['turn-1', 'turn-2']);
    const kept = rows.find((row) => row.key === 'turn-1')!;
    assert.deepEqual(kept.evidence, { turnId: 'turn-1', threadId: 'thread-1' });
    assert.equal(kept.state, 'open');

    // Running the sweep twice changes no row count.
    const before = rows.length;
    await store.record({ watcher: 'unfinished-turn', key: 'turn-1', evidence: {} });
    await store.record({ watcher: 'unfinished-turn', key: 'turn-2', evidence: {} });
    assert.equal((await store.list()).length, before);
  },
);
