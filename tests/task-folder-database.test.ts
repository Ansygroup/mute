import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import type { RuntimeContext, RuntimeResult } from '../src/ports/agent.ts';
import { taskFolderPath } from '../src/server/task-workspace.ts';

/*
 * The folder, written against a real schema by a real settle.
 *
 * The PR that added this folder shipped 375 lines that read the database and not one test that
 * touched one, so the first thing to notice its settle query was broken was an unrelated test: the
 * settle asked `turns` for a column the task schema owns, and in a database that never created that
 * schema no turn ever finished. This file is the check that could have failed instead, and it fails
 * against the line that was there before: `RETURNING id,task_id`.
 *
 * What it proves, in one run: a task turn settles, the folder is written from the rows, the state
 * line says where the work got to rather than "planned", and the manifest names the file the task
 * was handed, taken from the owner message's own attachments.
 */
test(
  'a settled task turn writes a folder that names the file it was handed',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_task_folder_${suffix}`;
    const bossSchema = `test_task_folder_boss_${suffix}`;
    const dataRoot = await mkdtemp(join(tmpdir(), 'mute-task-folder-db-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.MUTE_DATA_ROOT = dataRoot;

    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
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
    const tasks = createTasks({ pool: db.pool, ownerId });
    await tasks.initialize();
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

    const invoice = {
      id: randomUUID(),
      name: 'invoice-november.pdf',
      mimeType: 'application/pdf',
      size: 48_213,
      url: '/files/invoice-november.pdf',
    };
    // The message row is what the manifest is read from, so the file is attached where the writer
    // reads it. Retention is a separate path with its own tests; this one is about the folder.
    const submitted = await thread.submitUserMessage('Send the invoice to the accountant.', []);
    const started = Date.now();
    while (!context && Date.now() - started < 20_000) await delay(20);
    assert.ok(context, 'the turn never started');

    // The task and the link to this turn exist only once the turn is running, so the settle that
    // follows is the one under test rather than a folder written for a task that had no turn.
    const taskId = randomUUID();
    const messageId = (
      await db.pool.query<{ message_id: string }>('SELECT message_id FROM turns WHERE id=$1', [
        submitted.turnId,
      ])
    ).rows[0]!.message_id;
    await db.pool.query(
      `INSERT INTO tasks(id,owner_id,turn_id,title,done_when,now_text,message_id,brief)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        taskId,
        ownerId,
        submitted.turnId,
        'Send the invoice',
        'The accountant has it.',
        'Send the invoice.',
        messageId,
        'The invoice for November is in the message.',
      ],
    );
    await db.pool.query('UPDATE turns SET task_id=$1 WHERE id=$2', [taskId, submitted.turnId]);
    await db.pool.query('UPDATE messages SET attachments=$1::jsonb WHERE id=$2', [
      JSON.stringify([invoice]),
      messageId,
    ]);

    await context.reply('sent', 'Sent the invoice to the accountant.');
    release!({ status: 'succeeded' });
    const settled = Date.now();
    let status = '';
    while (Date.now() - settled < 20_000) {
      status = (
        await db.pool.query<{ status: string }>('SELECT status FROM turns WHERE id=$1', [
          submitted.turnId,
        ])
      ).rows[0]!.status;
      if (status === 'succeeded') break;
      await delay(20);
    }
    const why = (
      await db.pool.query<{ error: string | null }>('SELECT error FROM turns WHERE id=$1', [
        submitted.turnId,
      ])
    ).rows[0]?.error;
    assert.equal(
      status,
      'succeeded',
      `the turn did not settle, which is the failure this test is for: ${why ?? 'no error recorded'}`,
    );

    const threadId = (
      await db.pool.query<{ thread_id: string }>('SELECT thread_id FROM turns WHERE id=$1', [
        submitted.turnId,
      ])
    ).rows[0]!.thread_id;
    const dir = taskFolderPath({ dataRoot, ownerId }, threadId, taskId);
    const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    const manifest = JSON.parse(await readFile(join(dir, 'inputs', 'manifest.json'), 'utf8'));

    // Where the work got to: a finished turn on a task that is still open is not "planned".
    assert.equal(state.verdict, 'waiting');
    assert.equal(state.reason, 'the last turn finished and the task is still open');
    // What it was handed: the owner message's own file, not an empty list.
    assert.deepEqual(manifest.attachments, [
      {
        id: invoice.id,
        name: invoice.name,
        mimeType: invoice.mimeType,
        bytes: invoice.size,
        url: invoice.url,
      },
    ]);
    assert.equal(manifest.ownerMessage?.messageId, messageId);
  },
);
