import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { contextGapInsertSql, contextGapStreamId } from '../src/shared/context-gap.ts';

/*
 * The marker must never be posted twice, and the guarantee is one statement: the UPDATE sets the
 * stamp only where it was null, and the INSERT takes its rows from that UPDATE. Two turns landing
 * at once must still produce one row.
 *
 * Runs only where TEST_DATABASE_URL is set, like the other database tests: no server here.
 */
test(
  'the gap marker posts once, even from two turns at the same moment',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const schema = `test_gap_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    try {
      await pool.query(
        'CREATE TABLE threads (id uuid PRIMARY KEY, trimmed_noticed_at timestamptz)',
      );
      await pool.query(
        `CREATE TABLE messages (id uuid PRIMARY KEY, owner_id text, thread_id uuid, turn_id uuid,
           role text, text text, stream_id text, created_at timestamptz)`,
      );
      const threadId = randomUUID();
      const ownerId = 'owner';
      await pool.query('INSERT INTO threads(id) VALUES($1)', [threadId]);
      const post = (turnId: string) =>
        pool.query(contextGapInsertSql, [
          threadId,
          randomUUID(),
          ownerId,
          threadId,
          turnId,
          'Earlier messages are out of context now.',
          contextGapStreamId(turnId),
        ]);
      // Two turns landing at once: one stamps, the other finds the stamp already set.
      const first = post(randomUUID());
      const second = post(randomUUID());
      const results = await Promise.all([first, second]);
      assert.equal(
        results.reduce((total, result) => total + (result.rowCount ?? 0), 0),
        1,
        'the marker was posted more than once',
      );
      const rows = await pool.query('SELECT count(*)::int AS n FROM messages');
      assert.equal(rows.rows[0].n, 1);
      // A later turn posts nothing either.
      const third = await post(randomUUID());
      assert.equal(third.rowCount, 0);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);
