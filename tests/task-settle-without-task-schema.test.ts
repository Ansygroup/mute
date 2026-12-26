import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import type { RuntimeContext, RuntimeResult } from '../src/ports/agent.ts';

/*
 * A turn settles in a database where the task schema was never created.
 *
 * This is the coverage that would have caught the 42703 in the file that caused it. The settle path
 * named `turns.task_id`, a column the task schema adds when it initialises, and in a database that
 * never ran that initialisation no turn ever finished - the turn sat `running` with the error thrown
 * out of the settle. Every test that touched the task schema had the column, so every one of them
 * passed, and the first thing to notice was an unrelated test.
 *
 * So this file does the one thing the others cannot: it never calls `tasks.initialize()`. The first
 * assertion proves the precondition - the column is absent - because a test that assumes it is
 * absent is the same defect one level up: it would pass on a database that had it and prove nothing.
 *
 * The property: the turn reaches a terminal status, and if the folder write cannot run, that is
 * recorded rather than thrown. A settle that throws leaves the row `running` for ever, which is the
 * record saying something untrue - the class this repository has spent a night on.
 *
 * Needs a database: `TEST_DATABASE_URL`.
 */
test(
  'a turn settles in a database where the task schema was never created',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_settle_no_task_schema_${suffix}`;
    const bossSchema = `test_settle_no_task_schema_boss_${suffix}`;
    const dataRoot = await mkdtemp(join(tmpdir(), 'mute-settle-no-task-schema-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.MUTE_DATA_ROOT = dataRoot;

    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const ownerId = 'local-development';
    let release: ((value: RuntimeResult) => void) | undefined;
    let context: RuntimeContext | undefined;

    t.after(async () => {
      release?.({ status: 'succeeded' });
      await thread.stopThreadWorkers().catch(() => {});
      await db.pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
      await rm(dataRoot, { recursive: true, force: true });
    });

    await db.initializeDatabase();
    await thread.initializeThreads();
    /*
     * Deliberately NOT `createTasks({ pool: db.pool, ownerId }).initialize()`. That call is what
     * creates the task tables and adds `turns.task_id`, and the failure this file exists for is what
     * happens when it never ran.
     */

    const columns = await db.pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='turns' AND column_name='task_id'",
    );
    assert.deepEqual(
      columns.rows.map((row) => row.column_name),
      [],
      'the precondition is that turns has no task_id column; if it has one this test proves nothing',
    );

    await thread.startThreadWorkers({
      browserStep: async () => 'run',
      async runTurn(running) {
        context = running;
        return new Promise<RuntimeResult>((resolve) => {
          release = resolve;
        });
      },
      speech: {
        synthesize: async () => {
          throw new Error('Unused fixture');
        },
      },
      requestCredential: async () => {
        throw new Error('Unused fixture');
      },
      integration: async () => {
        throw new Error('Unused fixture');
      },
      manage: async () => {
        throw new Error('Unused fixture');
      },
    });

    const submitted = await thread.submitUserMessage('What is on the calendar today?', []);
    const started = Date.now();
    while (!context && Date.now() - started < 20_000) await delay(20);
    assert.ok(context, 'the turn never started');

    await context.reply('Nothing today.', 'Nothing is on the calendar today.');
    release!({ status: 'succeeded' });

    let status = '';
    let why: string | null = null;
    const settled = Date.now();
    while (Date.now() - settled < 20_000) {
      const row = (
        await db.pool.query<{ status: string; error: string | null }>(
          'SELECT status,error FROM turns WHERE id=$1',
          [submitted.turnId],
        )
      ).rows[0];
      status = row?.status ?? '';
      why = row?.error ?? null;
      if (status === 'succeeded' || status === 'failed') break;
      await delay(20);
    }

    assert.equal(
      status,
      'succeeded',
      `the turn did not settle without the task schema, which is the 42703 this file is for: ${why ?? 'no error recorded'}`,
    );
    assert.equal(why, null, 'a settle that records an error on a clean turn is its own defect');
  },
);
