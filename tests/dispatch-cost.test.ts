import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import pg from 'pg';

import { createDispatchCost } from '../src/server/dispatch-cost.ts';

/**
 * What each worker of a dispatch spent.
 *
 * The numbers are read from rows that already exist, so the test writes the rows the app writes:
 * a task, its turns with their start and finish, and one model call per turn with its cost.
 */
describe('dispatch cost', { skip: !process.env.TEST_DATABASE_URL }, () => {
  const owner = `dispatch-${randomUUID()}`;
  const schema = `test_dispatch_${randomUUID().replaceAll('-', '')}`;
  const root = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: `-c search_path=${schema}`,
    max: 2,
    idleTimeoutMillis: 0,
  });

  after(async () => {
    await pool.end();
    await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await root.end();
  });

  async function setup() {
    await root.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS tasks (
        id uuid PRIMARY KEY, owner_id text NOT NULL, title text NOT NULL,
        state text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS turns (
        id uuid PRIMARY KEY, owner_id text NOT NULL, task_id uuid, status text NOT NULL DEFAULT 'done',
        started_at timestamptz, finished_at timestamptz
      );
      CREATE TABLE IF NOT EXISTS model_usage (
        id text PRIMARY KEY, owner_id text NOT NULL, turn_id uuid, cost_usd double precision,
        details jsonb NOT NULL DEFAULT '{}'
      );
    `);
  }

  async function worker(
    title: string,
    work: Array<{
      ms: number;
      cost: number | null;
      tokens?: { input: number; cacheRead?: number; cacheWrite?: number; output: number };
    }>,
  ) {
    const task = randomUUID();
    await pool.query(`INSERT INTO tasks (id,owner_id,title) VALUES ($1,$2,$3)`, [
      task,
      owner,
      title,
    ]);
    for (const [at, one] of work.entries()) {
      const turn = randomUUID();
      await pool.query(
        `INSERT INTO turns (id,owner_id,task_id,started_at,finished_at)
         VALUES ($1,$2,$3,now() - interval '1 second' * $4, now() - interval '1 second' * $4 + interval '1 millisecond' * $5)`,
        [turn, owner, task, 10 - at, one.ms],
      );
      await pool.query(
        `INSERT INTO model_usage (id,owner_id,turn_id,cost_usd,details) VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [
          randomUUID(),
          owner,
          turn,
          one.cost,
          JSON.stringify({
            inputTokens: one.tokens?.input ?? 0,
            cacheReadTokens: one.tokens?.cacheRead ?? 0,
            cacheWriteTokens: one.tokens?.cacheWrite ?? 0,
            outputTokens: one.tokens?.output ?? 0,
          }),
        ],
      );
    }
    return task;
  }

  test('each worker reports its own turns, wall time and cost, and the total adds them up', async () => {
    await setup();
    const alpha = await worker('alpha', [
      {
        ms: 1_000,
        cost: 0.25,
        tokens: { input: 1_000, cacheRead: 9_000, cacheWrite: 500, output: 200 },
      },
      { ms: 500, cost: 0.125, tokens: { input: 300, cacheRead: 4_000, output: 100 } },
    ]);
    const beta = await worker('beta', [{ ms: 2_000, cost: 0.5 }]);
    const gamma = await worker('gamma', [{ ms: 250, cost: 0.0625 }]);
    const report = await createDispatchCost(pool, owner)([alpha, beta, gamma]);
    assert.deepEqual(
      report.workers.map((one) => [one.title, one.turns, one.wallMs, one.costUsd]),
      [
        ['alpha', 2, 1_500, 0.375],
        ['beta', 1, 2_000, 0.5],
        ['gamma', 1, 250, 0.0625],
      ],
    );
    assert.deepEqual(report.workers[0]?.tokens, {
      input: 1_300,
      cacheRead: 13_000,
      cacheWrite: 500,
      output: 300,
      total: 15_100,
    });
    assert.equal(report.total.tokens.total, 15_100);
    assert.equal(report.total.turns, 4);
    assert.equal(report.total.wallMs, 3_750);
    assert.equal(report.total.costUsd, 0.9375);
    assert.equal(report.total.running, false);
  });

  test('a worker with a turn still running is marked, so its total is not read as final', async () => {
    await setup();
    const task = await worker('running', [{ ms: 100, cost: 0.1 }]);
    await pool.query(
      `INSERT INTO turns (id,owner_id,task_id,status,started_at) VALUES ($1,$2,$3,'running',now())`,
      [randomUUID(), owner, task],
    );
    const report = await createDispatchCost(pool, owner)([task]);
    assert.equal(report.total.running, true);
    assert.equal(report.workers[0]?.turns, 2);
  });

  test('a call that recorded no cost is counted as unpriced rather than read as free', async () => {
    await setup();
    const task = await worker('unpriced', [
      { ms: 100, cost: 0.2 },
      { ms: 100, cost: null },
    ]);
    const report = await createDispatchCost(pool, owner)([task]);
    assert.equal(report.workers[0]?.costUsd, 0.2);
    assert.equal(report.workers[0]?.unpriced, 1);
    assert.equal(report.total.unpriced, 1);
  });

  test('a task of another owner is not read', async () => {
    await setup();
    const task = await worker('mine', [{ ms: 100, cost: 0.1 }]);
    const report = await createDispatchCost(pool, `${owner}-other`)([task]);
    assert.deepEqual(report.workers, []);
    assert.equal(report.total.costUsd, 0);
  });
});
