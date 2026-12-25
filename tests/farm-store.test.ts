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
  const owner = `farm-${randomUUID()}`;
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
    overrides: Partial<{
      budgetUsd: number;
      workers: number;
      deadlineAt: number;
      estimateUsdPerWorker: number;
      estimateCallsPerWorker: number;
      dailyPoolCalls: number;
    }> = {},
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
      bounds: bounds({ workers: 20, budgetUsd: 20, dailyPoolCalls: 100 }),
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
    // No turn exists yet: the claimed item's open reservation holds the one slot.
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
    assert.equal(await store.spentUsd(run.id), 0.06);
    assert.equal(await store.claim(run.id), undefined);
  });

  test('reservations claim only what the ceiling can hold, then settle', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id.toUpperCase() })),
      bounds: bounds({ budgetUsd: 2, workers: 5, estimateUsdPerWorker: 1 }),
    });
    const claims = await Promise.all(Array.from({ length: 5 }, () => store.claim(run.id)));
    assert.deepEqual(
      claims.flatMap((claim) => (claim ? [claim.id] : [])).sort(),
      ['a', 'b'],
    );
    assert.equal(await store.reservedUsd(run.id), 2);
    // Settling one worker at no recorded spend frees its reservation for the next item.
    await store.settleReservation(run.id, 'a');
    await store.settleReservation(run.id, 'a');
    assert.equal(await store.reservedUsd(run.id), 1);
    assert.equal((await store.claim(run.id))?.id, 'c');
  });

  test("today's call pool refuses a claim the dollar ceiling would allow", async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds({
        budgetUsd: 10,
        workers: 2,
        estimateUsdPerWorker: 0,
        estimateCallsPerWorker: 3,
        dailyPoolCalls: 3,
      }),
    });
    assert.equal((await store.claim(run.id))?.id, 'a');
    await store.settleReservation(run.id, 'a');
    // The settled reservation still counts against today's pool.
    assert.equal(await store.reservedCallsToday(), 3);
    assert.equal(await store.claim(run.id), undefined);
  });

  test('a stop fences later claims and a closed run keeps its outcome', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
      ],
      bounds: bounds(),
    });
    await store.requestStop(run.id, 'The owner stopped the run.');
    assert.equal(await store.claim(run.id), undefined);
    assert.equal(await store.finish(run.id, 'done'), false);
    assert.equal(await store.finish(run.id, 'stopped'), true);
    assert.equal(await store.finish(run.id, 'done'), false);
    assert.equal((await store.read(run.id))?.state, 'stopped');

    const finished = await store.create({
      threadId: randomUUID(),
      items: [{ id: 'a', title: 'A' }],
      bounds: bounds(),
    });
    assert.equal(await store.finish(finished.id, 'failed'), true);
    assert.equal(await store.finish(finished.id, 'stopped'), false);
    assert.equal((await store.read(finished.id))?.state, 'failed');
  });

  test('queued worker turns are cancelled by the stop, running ones are named', async () => {
    const store = await setup();
    const run = await store.create({
      threadId: randomUUID(),
      items: [{ id: 'a', title: 'A' }],
      bounds: bounds(),
    });
    const queuedId = randomUUID();
    const runningId = randomUUID();
    await pool.query(
      "INSERT INTO turns(id,owner_id,farm_run_id,status) VALUES($1,$2,$3,'queued'),($4,$2,$3,'running')",
      [queuedId, owner, run.id, runningId],
    );
    assert.deepEqual((await store.workerTurnIds(run.id)).sort(), [queuedId, runningId].sort());
    assert.deepEqual(await store.cancelQueuedTurns(run.id), [queuedId]);
    assert.deepEqual(await store.workerTurnIds(run.id), [runningId]);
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
