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
    let script = async (_emit: (event: { type: string; text?: string }) => void) => {};
    const application = await createApplication(
      {
        models,
        traces: createModelTraces(),
        agent: {
          async open(options: { onEvent: (event: { type: string; text?: string }) => void }) {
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
        await pool.query('SELECT status, error, unverified_claim FROM turns WHERE id=$1', [turnId])
      ).rows[0];
      const messages = (
        await pool.query('SELECT text FROM messages WHERE turn_id=$1 ORDER BY created_at', [turnId])
      ).rows.map((row) => row.text as string);
      const stored = turn.unverified_claim as string | null;
      return {
        status: turn.status,
        messages,
        unverifiedClaim: stored ? (JSON.parse(stored) as { claims: string[] }) : undefined,
        mutations: [],
        reads: [],
        approvals: [],
        elapsedMs: 0,
        deadlineMs: 30_000,
      };
    };

    const runCase = async (
      reply: string,
      expectation: BehaviourCase,
    ): Promise<{ record: BehaviourRecord; outcomes: string[] }> => {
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
      // The bench can name it and the record cannot: this turn says succeeded and carries no error.
      // When the runtime starts saying it too (todo-01MAKAAKNBK4K3Y8958DHTNXNS), this assertion is
      // the one that goes red, so the change is deliberate rather than silent.
      assert.equal(record.status, 'succeeded');
      assert.equal(record.unverifiedClaim, undefined);
    });

    await t.after(() => application.app.close().catch(() => {}));
  },
);
