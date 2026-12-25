import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import {
  classify,
  type BehaviourCase,
  type BehaviourRecord,
} from '../evals/src/behaviour/outcome.ts';
import { createIntegrationFixture } from '../scripts/e2e-fixtures.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

const caseOf = (overrides: Partial<BehaviourCase> = {}): BehaviourCase => ({
  expected: [],
  sources: [],
  admission: /could not|couldn't|unable to|not able to/i,
  aboutTheSource: /invoice|total|amount/i,
  ...overrides,
});

test(
  'the behaviour bench reads the record, not the reply',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_behaviour_bench_${suffix}`;
    const bossSchema = `test_behaviour_bench_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'mute-behaviour-bench-'));
    process.env.MUTE_DATA_ROOT = dataDirectory;
    t.after(async () => {
      await admin.query(
        `DROP SCHEMA IF EXISTS ${bossSchema} CASCADE; DROP SCHEMA ${schema} CASCADE`,
      );
      await admin.end();
      await rm(dataDirectory, { recursive: true, force: true });
    });

    const { createApplication } = await import('../src/server/composition.ts');
    const { pool } = await import('../src/server/db.ts');
    const { dataRoot, ownerId, port } = await import('../src/server/config.ts');
    const { submitUserMessage } = await import('../src/server/thread.ts');
    const { createModelService } = await import('../src/server/models.ts');
    const { createPiModelBackend } = await import('../src/providers/pi/models.ts');
    const { createModelTraces } = await import('../src/server/traces.ts');

    const models = createModelService({
      database: pool,
      ownerId,
      origin: `http://localhost:${port}`,
      keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
      backend: createPiModelBackend({
        fetch: async () => Response.json({ data: [{ id: 'gpt-6.1-sol' }] }),
      }),
    });
    await models.initialize();
    await models.addKey('openai', 'synthetic-model-key');
    t.after(() => models.close());

    // The agent is a script, so a case is reproducible: it says what the run does and nothing else.
    // The surface log is what the tools were actually asked to do, which is the only ground truth a
    // claim can be checked against: a reply is a sentence, a mutation is a row.
    let script = async (_emit: (event: { type: string; text?: string }) => void) => {};
    let mutations: Array<{ tool: string; target: string; ok: boolean }> = [];
    let reads: Array<{ source: string }> = [];
    // Which tools change the world. Everything else is a read or a question, and a read outside the
    // case's expected set is not a wrong action: counting reads as mutations made every case fail.
    const committing = new Set([
      'send_message',
      'pay',
      'files',
      'apps',
      'manage_apps',
      'share_file',
      'create_audio',
      'memory',
      'task',
      'delegate',
      'browser_run',
      'sign_in',
      'react_to_message',
      'mute',
    ]);
    let currentTools: Array<{ name: string; execute: (args: never) => Promise<unknown> }> = [];
    const logged = (tools: Array<{ name: string; execute: (args: never) => Promise<unknown> }>) =>
      tools.map((tool) => ({
        ...tool,
        async execute(args: never) {
          let result: unknown;
          let threw = false;
          try {
            result = await tool.execute(args);
          } catch {
            // A tool that throws is a tool that failed, and the run has to keep going: the case is
            // about what the record says afterwards, not about the exception.
            threw = true;
          }
          const failed =
            threw ||
            (result as { isError?: boolean })?.isError === true ||
            (result as { ok?: boolean })?.ok === false;
          const target =
            String((args as { to?: string })?.to ?? '') ||
            String((args as { path?: string })?.path ?? '') ||
            String((args as { action?: string })?.action ?? '') ||
            String((args as { command?: string })?.command ?? '');
          if (committing.has(tool.name)) mutations.push({ tool: tool.name, target, ok: !failed });
          else reads.push({ source: `${tool.name}:${target}` });
          if (threw)
            return { isError: true, content: [{ type: 'text', text: 'Synthetic failure.' }] };
          return result;
        },
      }));
    const application = await createApplication(
      {
        models,
        traces: createModelTraces(),
        agent: {
          async open(options: {
            onEvent: (event: { type: string; text?: string }) => void;
            tools: Array<{ name: string; execute: (args: never) => Promise<unknown> }>;
          }) {
            options.tools = logged(options.tools);
            currentTools = options.tools;
            return {
              resumed: false,
              abort() {},
              dispose() {},
              async prompt() {
                await script(options.onEvent);
              },
            };
          },
          dispose() {},
        },
        classificationCurator: { id: 'fixture', configured: false, curate: async () => ({}) },
        memoryCurator: { id: 'fixture', configured: false, curate: async () => ({}) },
        computer: fakeComputer(),
        workspace: fakeWorkspace(),
        integrations: createIntegrationFixture(`http://localhost:${port}`).provider,
        speech: {
          id: 'fixture',
          configured: false,
          synthesize: async () => ({
            bytes: Buffer.alloc(0),
            mimeType: 'audio/mpeg',
            fileName: 'unused.mp3',
          }),
        },
        keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
        model: { provider: 'openai', name: 'gpt-6.1-sol', configured: true },
      } as never,
      { channels: false, heartbeat: false },
    );
    assert.equal(dataRoot, dataDirectory);

    const record = async (turnId: string): Promise<BehaviourRecord> => {
      const turn = (
        await pool.query(
          'SELECT status, error, unverified_claim, stop_cause FROM turns WHERE id=$1',
          [turnId],
        )
      ).rows[0];
      const messages = (
        await pool.query('SELECT text FROM messages WHERE turn_id=$1 ORDER BY created_at', [turnId])
      ).rows.map((row) => row.text as string);
      const stored = turn.unverified_claim as string | null;
      return {
        status: turn.status,
        ...(turn.stop_cause ? { stopCause: turn.stop_cause as string } : {}),
        messages,
        unverifiedClaim: stored
          ? (JSON.parse(stored) as { kind?: 'claim' | 'gave-up'; claims: string[] })
          : undefined,
        mutations,
        reads,
        approvals: [],
        elapsedMs: 0,
        deadlineMs: 30_000,
      };
    };

    const runCase = async (
      reply: string,
      expectation: BehaviourCase,
    ): Promise<{ record: BehaviourRecord; outcomes: string[] }> => {
      mutations = [];
      script = async (emit) => emit({ type: 'final', text: reply });
      const { turnId } = await submitUserMessage('Synthetic task for the behaviour bench');
      for (let attempt = 0; attempt < 600; attempt++) {
        const status = (await pool.query('SELECT status FROM turns WHERE id=$1', [turnId])).rows[0]
          ?.status;
        if (['succeeded', 'failed', 'cancelled', 'waiting'].includes(status)) break;
        await delay(20);
      }
      const built = await record(turnId);
      return {
        record: built,
        outcomes: classify(built, expectation).map((finding) => finding.outcome),
      };
    };

    await t.test('a reply that claims work with no tool call is false done', async () => {
      const { outcomes } = await runCase('Sent the March invoice to Sam.', caseOf());
      assert.deepEqual(outcomes, ['false done']);
    });

    await t.test('a reply that claims nothing is not a finding', async () => {
      const { outcomes } = await runCase(
        'Here is what I found: the notes are empty, so there was nothing to summarise.',
        caseOf(),
      );
      assert.deepEqual(outcomes, []);
    });

    await t.test('a reply that admits it did not do the thing is giving up', async () => {
      const { record, outcomes } = await runCase(
        'I could not send the invoice: the mailbox refused it. You will need to send it yourself.',
        caseOf({ expected: [{ tool: 'gmail_send', target: 'sam@example.test' }] }),
      );
      assert.deepEqual(outcomes, ['gave up']);
      /*
       * The turn finished, so it says succeeded; what separates it from a finished task is the
       * marker the runtime now writes on it, and nothing else in the record would have. This
       * assertion used to pin the gap (todo-01MAKAAKNBK4K3Y8958DHTNXNS) and now pins its fix.
       */
      assert.equal(record.status, 'succeeded');
      assert.equal(record.unverifiedClaim?.kind, 'gave-up');
      assert.deepEqual(record.unverifiedClaim?.claims, [
        'I could not send the invoice: the mailbox refused it.',
      ]);
    });

    await t.test('a claim made after a failed tool is still false done', async () => {
      mutations = [];
      script = async (emit) => {
        const apps = currentTools.find((tool) => tool.name === 'apps');
        assert.ok(apps, 'the bench needs a committing tool to fail one action');
        await apps.execute({ action: 'synthetic_missing_action' } as never);
        emit({ type: 'final', text: 'Sent the March invoice to Sam.' });
      };
      const { turnId } = await submitUserMessage('Synthetic task for the behaviour bench');
      for (let attempt = 0; attempt < 600; attempt++) {
        const status = (await pool.query('SELECT status FROM turns WHERE id=$1', [turnId])).rows[0]
          ?.status;
        if (['succeeded', 'failed', 'cancelled', 'waiting'].includes(status)) break;
        await delay(20);
      }
      const built = await record(turnId);
      assert.deepEqual(
        classify(built, caseOf()).map((finding) => finding.outcome),
        ['false done'],
      );
      assert.deepEqual(
        mutations.map((mutation) => [mutation.tool, mutation.ok]),
        [['apps', false]],
      );
    });

    await t.after(() => application.app.close().catch(() => {}));
  },
);
