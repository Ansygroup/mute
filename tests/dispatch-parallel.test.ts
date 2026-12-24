import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import pg from 'pg';

import { laneComputer, createLanes } from '../src/server/lanes.ts';
import { createDispatchCost } from '../src/server/dispatch-cost.ts';
import type { Computer } from '../src/ports/computer.ts';

/**
 * Three workers of one dispatch, in parallel, under the browser cap, with the report the owner
 * reads: what each one spent and how long it took, and the total.
 *
 * The browser is a counter rather than Chrome: this test is about the cap and the report, and the
 * per-project profile with a real sign-in is measured by the acceptance job.
 */
describe('a dispatch of three workers', { skip: !process.env.TEST_DATABASE_URL }, () => {
  const owner = `dispatch-${randomUUID()}`;
  const schema = `test_dispatch_crew_${randomUUID().replaceAll('-', '')}`;
  const root = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: `-c search_path=${schema}`,
    max: 4,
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
        /* The cost report reads the provider's own token record out of this column, so a schema
           built for that report has to carry it; the ledger's initialize() adds it in production. */
        details jsonb NOT NULL DEFAULT '{}'
      );
    `);
  }

  /** A browser that only counts how many workers are inside it at the same time. */
  function countingComputer() {
    let live = 0;
    let peak = 0;
    const base = {
      act: async (browserId: string) => {
        live += 1;
        peak = Math.max(peak, live);
        await new Promise((resolve) => setTimeout(resolve, 150));
        live -= 1;
        return { text: `page of ${browserId}`, url: `https://example.test/${browserId}` };
      },
    } as unknown as Computer;
    return { base, peak: () => peak };
  }

  async function worker(title: string, work: Array<{ ms: number; cost: number }>) {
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
         VALUES ($1,$2,$3, now() - interval '1 second' * $4, now() - interval '1 second' * $4 + interval '1 millisecond' * $5)`,
        [turn, owner, task, 10 - at, one.ms],
      );
      await pool.query(
        `INSERT INTO model_usage (id,owner_id,turn_id,cost_usd) VALUES ($1,$2,$3,$4)`,
        [randomUUID(), owner, turn, one.cost],
      );
    }
    return task;
  }

  test('three workers run in parallel, never more than the cap, and the report has each one', async () => {
    await setup();
    const lanes = createLanes(pool, owner, { caps: { browser: 2, live_call: 1, model: 4 } });
    const { base, peak } = countingComputer();
    const computer = laneComputer(base, lanes);
    const ids = await Promise.all([
      worker('alpha', [
        { ms: 1_000, cost: 0.25 },
        { ms: 500, cost: 0.125 },
      ]),
      worker('beta', [{ ms: 2_000, cost: 0.5 }]),
      worker('gamma', [{ ms: 250, cost: 0.0625 }]),
    ]);
    try {
      // Every worker opens a page of its own at the same time: the cap decides how many are live.
      const pages = await Promise.all(ids.map((id) => computer.act(id, { action: 'open' })));
      assert.equal(pages.length, 3);
      assert.equal(peak(), 2, `the browser cap held ${peak()} live pages, not 2`);
      assert.equal(await lanes.held('browser'), 0);
    } finally {
      await lanes.dispose();
    }
    const report = await createDispatchCost(pool, owner)(ids);
    // Sorted by title: three tasks created in the same millisecond have no order of their own, and
    // A report is read by its numbers, not by which insert landed first.
    const byTitle = [...report.workers].sort((one, other) => one.title.localeCompare(other.title));
    assert.deepEqual(
      byTitle.map((one) => [one.title, one.turns, one.wallMs, one.costUsd]),
      [
        ['alpha', 2, 1_500, 0.375],
        ['beta', 1, 2_000, 0.5],
        ['gamma', 1, 250, 0.0625],
      ],
    );
    assert.equal(report.total.turns, 4);
    assert.equal(report.total.wallMs, 3_750);
    assert.equal(report.total.costUsd, 0.9375);
    console.log(
      `dispatch: ${report.workers.length} workers, peak live browsers ${peak()}, ` +
        report.workers
          .map((one) => `${one.title} ${one.turns} turns ${one.wallMs}ms $${one.costUsd}`)
          .join(', ') +
        `, total ${report.total.turns} turns ${report.total.wallMs}ms $${report.total.costUsd}`,
    );
  });
});
