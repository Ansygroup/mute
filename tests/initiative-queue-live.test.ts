import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import { PgBoss } from 'pg-boss';

// D2, proved rather than argued: initiative work runs on its own queue, and the claim that takes a
// Turn for a worker cannot take one from the other lane.
//
// Two halves, both against real infrastructure - a real Postgres and a real pg-boss:
//
// The first half is two queues and two workers at the concurrency the product uses, with an
// Initiative job sent first and an owner job second, recording the order the handlers ran in.
// The second half is `claimTurns(threadId, lane)` against real rows: an owner drain cannot claim an
// Initiative turn, and an initiative drain cannot claim the owner's.
//
// Together they are the ordering property the design asks for. The turn loop between the claim and
// The answer is the one every other test already covers; what D2 changes is only which lane sees
// Which turn and which worker picks it up.

test(
  'an owner message is answered before an initiative job that was queued first',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_initiative_queue_${suffix}`;
    const bossSchema = `test_initiative_queue_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const connectionString = url.href;

    const boss = new PgBoss({ connectionString, schema: bossSchema });
    await boss.start();
    const ownerQueue = 'thread-drain';
    const initiativeQueue = 'initiative-drain';
    await boss.createQueue(ownerQueue);
    await boss.createQueue(initiativeQueue);

    const order: string[] = [];
    const settings = {
      localConcurrency: 1,
      pollingIntervalSeconds: 0.5,
      batchSize: 20,
      burstWhenBatchFull: true,
    };
    // The initiative handler holds its worker for a second: with one shared queue that second is
    // Exactly what the owner's message would have waited behind.
    const initiativeWorker = await boss.work(initiativeQueue, settings, async () => {
      await delay(1_000);
      order.push('initiative');
    });
    const ownerWorker = await boss.work(ownerQueue, settings, async () => {
      order.push('owner');
    });

    t.after(async () => {
      await boss.offWork(initiativeQueue, { id: initiativeWorker, wait: true });
      await boss.offWork(ownerQueue, { id: ownerWorker, wait: true });
      await boss.stop({ graceful: false });
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      await admin.end();
    });

    await boss.send(initiativeQueue, { threadId: 'thread-1' });
    await delay(150);
    await boss.send(ownerQueue, { threadId: 'thread-1' });

    const deadline = Date.now() + 20_000;
    while (order.length < 2 && Date.now() < deadline) await delay(50);

    assert.deepEqual(
      order,
      ['owner', 'initiative'],
      `the order the handlers ran in was ${JSON.stringify(order)}`,
    );
  },
);

test(
  'the owner lane cannot claim an initiative turn, and the initiative lane cannot claim an owner turn',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_initiative_lane_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = `test_initiative_lane_boss_${suffix}`;
    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    t.after(async () => {
      // The thread module owns a boss and a pool of its own; a live test that leaves either open
      // Hangs the file until the runner's timeout and reports a failure the subtests did not have.
      await thread.boss.stop({ graceful: false }).catch(() => {});
      await db.pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP SCHEMA IF EXISTS ${process.env.PGBOSS_SCHEMA} CASCADE`);
      await admin.end();
    });
    await db.initializeDatabase();
    await thread.initializeThreads();
    const ownerId = (await import('../src/server/config.ts')).ownerId;
    const threadId = randomUUID();
    // The active thread: `lockThread` locks that one, and a claim on an archived thread returns
    // Nothing for the wrong reason.
    await db.pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    const insert = async (source: string) => {
      const id = randomUUID();
      await db.pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,channel,status)
         VALUES($1,$2,$3,$1,$4,'seeded','web','queued')`,
        [id, ownerId, threadId, source],
      );
      return id;
    };
    // The initiative turn is queued first, so a shared claim would take it first.
    const initiativeTurn = await insert('initiative');
    const ownerTurn = await insert('user');

    const ownerClaim = await thread.claimTurns(threadId, 'owner');
    assert.deepEqual(
      ownerClaim.map((turn) => turn.id),
      [ownerTurn],
      'the owner lane claimed a turn that is not its own',
    );

    const initiativeClaim = await thread.claimTurns(threadId, 'initiative');
    assert.deepEqual(
      initiativeClaim.map((turn) => turn.id),
      [initiativeTurn],
      'the initiative lane claimed a turn that is not its own',
    );
  },
);
