import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import pg from 'pg';

import { createFarmStore } from '../src/server/farm/store.ts';

/*
 * The farm's record against real rows: an item claimed exactly once, the ceiling and the deadline
 * refusing before a worker starts, a permit that a hundred workers cannot share, and an answer that
 * names the item nobody started.
 *
 * Live rather than sharded because the claims are what SQL decides, and a test that fakes the
 * database would only prove the fake agrees with itself.
 */
describe('the farm record', { skip: !process.env.TEST_DATABASE_URL }, () => {
  /* One owner per test. The ceiling is the owner's across runs now, so an owner shared between
   * tests would let one test's spend decide another's claim. */
  let owner = `farm-${randomUUID()}`;
  const schema = `test_farm_${randomUUID().replaceAll('-', '')}`;
  const root = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    options: `-c search_path=${schema}`,
    max: 8,
    idleTimeoutMillis: 0,
  });

  after(async () => {
    await pool.end();
    await root.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await root.end();
  });

  async function setup() {
    owner = `farm-${randomUUID()}`;
    await root.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS turns (
        id uuid PRIMARY KEY, owner_id text NOT NULL, task_id uuid, session_id uuid,
        farm_run_id uuid, status text NOT NULL DEFAULT 'queued',
        started_at timestamptz, finished_at timestamptz,
        prompt_tokens integer, completion_tokens integer, error text, created_at timestamptz DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id uuid PRIMARY KEY, owner_id text NOT NULL, title text NOT NULL,
        state text NOT NULL DEFAULT 'open', result text NOT NULL DEFAULT '',
        farm_run_id uuid, created_at timestamptz DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS model_usage (
        id text PRIMARY KEY, owner_id text NOT NULL, turn_id uuid, session_id uuid,
        cost_usd double precision, details jsonb NOT NULL DEFAULT '{}'
      );
    `);
    const store = createFarmStore(pool, owner);
    await store.initialize();
    return store;
  }

  const bounds = (
    overrides: Partial<{ budgetUsd: number; workers: number; deadlineAt: number }> = {},
  ) => ({
    budgetUsd: 1,
    workers: 3,
    deadlineAt: Date.now() + 600_000,
    ...overrides,
  });

  test('twenty schedulers claim twenty items and no item twice', async () => {
    const store = await setup();
    const items = Array.from({ length: 20 }, (_, index) => ({
      id: `i${index}`,
      title: `Item ${index}`,
    }));
    const run = await store.create({
      threadId: randomUUID(),
      items,
      bounds: bounds({ workers: 20 }),
    });
    const claims = await Promise.all(Array.from({ length: 20 }, () => store.claim(run.id)));
    const claimed = claims.flatMap((claim) => (claim ? [claim.id] : []));
    assert.equal(claimed.length, 20);
    assert.equal(new Set(claimed).size, 20);
    assert.equal(await store.claim(run.id), undefined);
  });

  test('a worker in flight holds its slot, so the cap is a fact rather than a hope', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds({ workers: 1 }),
    });
    assert.equal((await store.claim(run.id))?.id, 'a');
    await pool.query(
      "INSERT INTO turns(id,owner_id,farm_run_id,status) VALUES($1,$2,$3,'running')",
      [randomUUID(), owner, run.id],
    );
    assert.equal(await store.claim(run.id), undefined);
  });

  test('the ceiling refuses the next item before it starts', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds({ budgetUsd: 0.05 }),
    });
    const turnId = randomUUID();
    await pool.query(
      "INSERT INTO turns(id,owner_id,farm_run_id,status) VALUES($1,$2,$3,'succeeded')",
      [turnId, owner, run.id],
    );
    await pool.query('INSERT INTO model_usage(id,owner_id,turn_id,cost_usd) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      owner,
      turnId,
      0.06,
    ]);
    assert.equal((await store.spend(run.id)).spentUsd, 0.06);
    assert.equal(await store.claim(run.id), undefined);
  });

  /*
   * The hole the owner's ceiling closes: a run that spent its budget, stopped, and left its spend
   * behind. The second run declares the same budget and has spent nothing of its own, so a
   * run-scoped ceiling would let the same money be spent again. The test is across both, because
   * that is the only place the difference shows.
   */
  test('a second run cannot spend past the ceiling the first one reached', async () => {
    const store = await setup();
    const first = await store.create({
      threadId: randomUUID(),
      items: [{ id: 'a', title: 'A' }],
      bounds: bounds({ budgetUsd: 0.05 }),
    });
    const turnId = randomUUID();
    await pool.query(
      "INSERT INTO turns(id,owner_id,farm_run_id,status) VALUES($1,$2,$3,'succeeded')",
      [turnId, owner, first.id],
    );
    await pool.query('INSERT INTO model_usage(id,owner_id,turn_id,cost_usd) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      owner,
      turnId,
      0.06,
    ]);
    await store.requestStop(first.id, 'spent');
    await store.finish(first.id, 'stopped');

    const second = await store.create({
      threadId: randomUUID(),
      items: [{ id: 'b', title: 'B' }],
      bounds: bounds({ budgetUsd: 0.05 }),
    });
    assert.equal(
      (await store.spend(second.id)).spentUsd,
      0.06,
      'the second run sees the money the first one spent',
    );
    assert.equal(
      await store.claim(second.id),
      undefined,
      'the ceiling is the owner’s, so the second run cannot start past it',
    );
  });

  test('a call with no price refuses the next item instead of counting as free', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds({ budgetUsd: 100 }),
    });
    const turnId = randomUUID();
    await pool.query(
      "INSERT INTO turns(id,owner_id,farm_run_id,status) VALUES($1,$2,$3,'succeeded')",
      [turnId, owner, run.id],
    );
    await pool.query(
      'INSERT INTO model_usage(id,owner_id,turn_id,cost_usd) VALUES($1,$2,$3,NULL)',
      [randomUUID(), owner, turnId],
    );
    const spend = await store.spend(run.id);
    assert.equal(spend.spentUsd, 0);
    assert.equal(spend.unpricedCalls, 1);
    // The ceiling alone would allow it: 100 dollars against nothing spent.
    assert.equal(await store.claim(run.id), undefined);
  });

  test('a passed deadline refuses the next item', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [{ id: 'a', title: 'A' }],
      bounds: bounds({ deadlineAt: Date.now() - 1_000 }),
    });
    assert.equal(await store.claim(run.id), undefined);
  });

  test('one permit shared by twenty workers is one yes', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds(),
      permits: [{ action: 'send_message', target: 'to=ana@example.com', remaining: 1 }],
    });
    const permits = store.permitsFor(run.id, randomUUID());
    const takes = await Promise.all(
      Array.from({ length: 20 }, () =>
        permits.take('send_message', 'to=ana@example.com', Date.now()),
      ),
    );
    assert.equal(takes.filter(Boolean).length, 1);
  });

  test('the answer names the item nobody started', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds(),
    });
    const claimed = await store.claim(run.id);
    const taskId = randomUUID();
    await pool.query('INSERT INTO tasks(id,owner_id,title,farm_run_id) VALUES($1,$2,$3,$4)', [
      taskId,
      owner,
      claimed!.title,
      run.id,
    ]);
    await store.attach(run.id, claimed!.id, taskId);
    const facts = await store.workers(run.id);
    assert.equal(facts.length, 2);
    assert.equal(facts.find((fact) => fact.title === 'A')?.taskId, taskId);
    assert.equal(facts.find((fact) => fact.title === 'B')?.taskId, 'b');
  });
});
