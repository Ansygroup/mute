import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import pg from 'pg';
import { reviewTaskClose, taskReviewLimit, taskVerdict } from '../src/server/task-review.ts';

describe('task review', () => {
  test('nothing to fix is done, a first defect is one more pass, and a second is failed', () => {
    assert.equal(taskVerdict({ defects: 0, reviews: 0, elapsedMs: 0 }), 'done');
    assert.equal(taskVerdict({ defects: 1, reviews: 0, elapsedMs: 0 }), 'needs-work');
    assert.equal(taskVerdict({ defects: 1, reviews: taskReviewLimit - 1, elapsedMs: 0 }), 'failed');
  });

  test('a task that has run past the window is failed instead of reopened', () => {
    assert.equal(taskVerdict({ defects: 1, reviews: 0, elapsedMs: 31 * 60_000 }), 'failed');
    assert.equal(
      taskVerdict({ defects: 1, reviews: 0, elapsedMs: 5 * 60_000, windowMs: 60_000 }),
      'failed',
    );
  });
});

describe(
  'task review on Postgres',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  () => {
    async function schema(t: { after: (fn: () => Promise<void>) => void }) {
      const name = `test_task_review_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
      const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
      await admin.query(`CREATE SCHEMA ${name}`);
      const url = new URL(process.env.TEST_DATABASE_URL!);
      url.searchParams.set('options', `-c search_path=${name}`);
      const pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
      await pool.query(`CREATE TABLE tasks (
      id uuid PRIMARY KEY, owner_id text NOT NULL, state text NOT NULL,
      result text NOT NULL DEFAULT '', activity_key text,
      review_count integer NOT NULL DEFAULT 0, review_verdict text,
      created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz, next_check timestamptz,
      revision integer NOT NULL DEFAULT 1, brief text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now())`);
      t.after(async () => {
        await pool.end().catch(() => {});
        await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
        await admin.end();
      });
      return pool;
    }

    async function task(pool: pg.Pool, fields: Partial<Record<string, unknown>> = {}) {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO tasks(id,owner_id,state,result,activity_key,created_at,brief)
       VALUES($1,'owner-a',$2,$3,$4,COALESCE($5,now()),'Ship it')`,
        [
          id,
          fields.state ?? 'done',
          fields.result ?? '',
          fields.activity_key ?? null,
          fields.created_at ?? null,
        ],
      );
      return id;
    }

    const row = async (pool: pg.Pool, id: string) =>
      (
        await pool.query<{
          state: string;
          review_count: number;
          review_verdict: string | null;
          brief: string;
        }>('SELECT state,review_count,review_verdict,brief FROM tasks WHERE id=$1', [id])
      ).rows[0]!;

    const missingFile = async () => [
      { code: 'file-missing', detail: 'src/server/thing.ts is not there.' },
    ];

    test('a note that claims work and names nothing is recorded and left closed', async (t) => {
      const pool = await schema(t);
      const id = await task(pool, { result: 'Integrated the change.' });
      const review = await reviewTaskClose(pool, 'owner-a', id);
      assert.equal(review.verdict, 'failed');
      assert.equal(review.reopened, false, 'an errand is not run twice');
      const after = await row(pool, id);
      assert.equal(after.state, 'done');
      assert.equal(after.review_count, 1);
      assert.equal(after.review_verdict, 'failed');
      assert.match(after.brief, /Review: /);
    });

    test('a check that finds nothing reopens once, then the verdict is failed', async (t) => {
      const pool = await schema(t);
      const id = await task(pool, { result: 'Added src/server/thing.ts and tests pass 48.' });
      const first = await reviewTaskClose(pool, 'owner-a', id, { verify: missingFile });
      assert.equal(first.verdict, 'needs-work');
      assert.equal(first.reopened, true);
      const after = await row(pool, id);
      assert.equal(after.state, 'open');
      assert.equal(after.review_count, 1);
      assert.match(after.brief, /Review: src\/server\/thing\.ts is not there\./);
      await pool.query(`UPDATE tasks SET state='done',closed_at=now() WHERE id=$1`, [id]);
      const second = await reviewTaskClose(pool, 'owner-a', id, { verify: missingFile });
      assert.equal(second.verdict, 'failed');
      assert.equal(second.reopened, false);
      const closed = await row(pool, id);
      assert.equal(closed.state, 'done', 'a task that never lands is left alone');
      assert.equal(closed.review_count, 2);
    });

    test('a note that names what changed is left alone and nothing is written', async (t) => {
      const pool = await schema(t);
      const id = await task(pool, { result: 'Added src/server/task-review.ts and tests pass 48.' });
      const review = await reviewTaskClose(pool, 'owner-a', id, { verify: async () => [] });
      assert.equal(review.verdict, 'done');
      const after = await row(pool, id);
      assert.equal(after.review_count, 0);
      assert.equal(after.review_verdict, null);
      assert.equal(after.state, 'done');
    });

    test('a task past the window is failed instead of reopened', async (t) => {
      const pool = await schema(t);
      const id = await task(pool, {
        result: 'Added src/server/thing.ts.',
        created_at: new Date(Date.now() - 2 * 60 * 60_000),
      });
      const review = await reviewTaskClose(pool, 'owner-a', id, { verify: missingFile });
      assert.equal(review.verdict, 'failed');
      assert.equal(review.reopened, false);
      assert.equal((await row(pool, id)).state, 'done');
    });

    test('a project item is left to the project review', async (t) => {
      const pool = await schema(t);
      const id = await task(pool, {
        result: 'Integrated the change.',
        activity_key: `project:alpha:${randomUUID()}`,
      });
      const review = await reviewTaskClose(pool, 'owner-a', id);
      assert.equal(review.verdict, 'done');
      assert.equal((await row(pool, id)).review_count, 0);
    });
  },
);
