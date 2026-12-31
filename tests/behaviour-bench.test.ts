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
    /*
     * What the scripted session reports it spent. A real session reports usage from its provider;
     * the script reports nothing unless a case says it does, which is also how the "unknown is not
     * zero" half of the usage rule is expressed.
     */
    let reported: import('../src/shared/turn-usage.ts').TurnUsage | undefined;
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
              turnUsage: () => reported,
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

    /*
     * The drop is only a record if the owner can read it. A stopped turn that dropped its answer
     * used to read on this page as a turn that did nothing, which is the same shape as a turn with
     * nothing to report - the one thing the record exists to separate. This case writes the drop
     * the way the turn engine writes it and reads the entry the page renders, because the writer is
     * proven elsewhere (the stopped-run case) and the reader was proven nowhere.
     */
    await t.test('a turn that dropped an answer says so on the entry the owner reads', async () => {
      const { createLedger } = await import('../src/server/ledger.ts');
      script = async (emit) => emit({ type: 'final', text: 'Done: the two notes are filed.' });
      const { turnId } = await submitUserMessage('Synthetic task for the behaviour bench');
      for (let attempt = 0; attempt < 600; attempt++) {
        const status = (await pool.query('SELECT status FROM turns WHERE id=$1', [turnId])).rows[0]
          ?.status;
        if (['succeeded', 'failed', 'cancelled', 'waiting'].includes(status)) break;
        await delay(20);
      }
      const ledger = createLedger({ pool, ownerId });
      /*
       * The page lists a turn once it has something to say: it spent something, it did something,
       * or it carries one of the records of what became of it. This turn has none of the three yet,
       * so it is not listed - and that is the rule the drop below has to change, which is why it is
       * asserted rather than assumed.
       */
      const ordinary = await ledger.read();
      assert.equal(
        ordinary.entries.find((entry) => entry.id === turnId),
        undefined,
        'a turn with nothing to show is listed, so the page rule this case rests on has changed',
      );
      await pool.query(
        "INSERT INTO turn_events(id,turn_id,type,summary) VALUES($1,$2,'dropped_final',$3)",
        [
          randomUUID(),
          turnId,
          'Dropped the answer the model wrote because the turn stopped (188 characters).',
        ],
      );
      const after = await ledger.read();
      const entry = after.entries.find((row) => row.id === turnId);
      assert.ok(
        entry,
        'the drop is recorded but the page does not list the turn, so the record cannot be read',
      );
      assert.match(
        entry.note ?? '',
        /Dropped the answer the model wrote because the turn stopped/,
        'the entry says nothing about the answer that was dropped',
      );
    });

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
       * The record says what happened, not what the turn's plumbing did: a reply that admits it
       * could not do the thing is a give-up, and the status carries it. This assertion used to pin
       * the gap (todo-01MAKAAKNBK4K3Y8958DHTNXNS) and now pins its fix. It was missed when the
       * status changed because it compares a string literal rather than switching on the union, so
       * the typechecker had nothing to say about it - the same reason thread.test.ts:4619 had to be
       * found by hand.
       */
      assert.equal(record.status, 'gave_up');
      assert.equal(record.unverifiedClaim?.kind, 'gave-up');
      assert.deepEqual(record.unverifiedClaim?.claims, [
        'I could not send the invoice: the mailbox refused it.',
      ]);
    });

    /*
     * The other half of the same rule, on the stop path: a run stopped while the model is still
     * writing loses the stream with the session, so no final ever arrives and the words exist
     * nowhere. The turn must still say an answer existed and how much of it went - the count is
     * asserted against the characters actually written, because a row with the wrong count is the
     * same failure in a new place.
     */
    await t.test('a stopped run records the answer it dropped, and how much', async () => {
      const { enqueueTurn } = await import('../src/server/thread.ts');
      const thread = await import('../src/server/thread.ts');
      const { transaction } = await import('../src/server/transaction.ts');
      const written = 'The three invoices this week came to 4,180 EGP; the largest was the host.';
      let release: () => void = () => {};
      const holding = new Promise<void>((resolve) => {
        release = resolve;
      });
      let wrote: () => void = () => {};
      const wroteText = new Promise<void>((resolve) => {
        wrote = resolve;
      });
      script = async (emit) => {
        emit({ type: 'text_delta', text: written });
        wrote();
        await holding;
      };
      const turnId = await enqueueTurn('Synthetic stop with an answer in hand', {
        source: 'event',
        sourceId: `notification:dropped-final:${randomUUID()}`,
      });
      for (let attempt = 0; attempt < 600; attempt++) {
        const status = (await pool.query('SELECT status FROM turns WHERE id=$1', [turnId])).rows[0]
          ?.status;
        if (status === 'running') break;
        await delay(20);
      }
      await wroteText;
      await delay(150);
      const running = (
        await pool.query('SELECT thread_id,session_id FROM turns WHERE id=$1', [turnId])
      ).rows[0];
      await transaction(async (client) => {
        await thread.lockThread(client);
        await thread.cancelTurns(client, running.thread_id, { sessionId: running.session_id });
      }, pool);
      release();
      let status: string | undefined;
      for (let attempt = 0; attempt < 600; attempt++) {
        status = (await pool.query('SELECT status FROM turns WHERE id=$1', [turnId])).rows[0]
          ?.status;
        if (['succeeded', 'failed', 'cancelled', 'waiting'].includes(status ?? '')) break;
        await delay(20);
      }
      let events: string[] = [];
      for (let attempt = 0; attempt < 100; attempt++) {
        events = (
          await pool.query(
            "SELECT summary FROM turn_events WHERE turn_id=$1 AND type='dropped_final'",
            [turnId],
          )
        ).rows.map((row) => row.summary as string);
        if (events.length) break;
        await delay(20);
      }
      assert.equal(
        events.length,
        1,
        `the stopped run left ${events.length} dropped_final rows; the words it wrote were dropped and the record does not say so`,
      );
      assert.match(
        events[0] ?? '',
        new RegExp(`\\b${written.trim().length} characters\\b`),
        `the recorded drop does not carry the ${written.trim().length} characters that were dropped, so it cannot be counted`,
      );
      assert.ok(
        !events[0]?.includes('4,180'),
        "the recorded drop carries the dropped text, which is the owner's own content",
      );
      const messages = (
        await pool.query('SELECT count(*)::int AS n FROM messages WHERE turn_id=$1', [turnId])
      ).rows[0].n as number;
      assert.equal(messages, 0, 'the stopped run delivered the words it should have dropped');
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

    /*
     * A scheduled run is background with no task context, so the runtime does not stream its answer:
     * the words are dropped unless the turn delivers them. This drives a real schedule turn through
     * the app with a scripted model that only writes text, which is the shape that used to end
     * succeeded with nothing in the conversation.
     */
    /*
     * What the turn spent. The accumulator is unit-tested (tests/turn-usage.test.ts) and the
     * ledger's reader is not, so nothing crosses the seam between them: the writer could stop
     * writing and the ledger page would look exactly as it does for a turn that spent nothing. The
     * case reads the record back through the reader the ledger itself uses, and then proves the
     * other half - a turn whose provider reported no usage has no usage row rather than a row of
     * zeroes, because unknown and zero are different numbers.
     */
    await t.test('a turn records what it spent, and the ledger reads it back', async () => {
      const { turnUsageOf } = await import('../src/server/ledger.ts');
      reported = {
        turnId: '',
        models: [
          {
            provider: 'openai',
            model: 'gpt-6.1-sol',
            requests: 2,
            failed: 0,
            inputTokens: 1200,
            outputTokens: 340,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            totalTokens: 1540,
            billedUsd: 0.0123,
            estimateUsd: 0.0123,
            unpriced: 0,
          },
        ],
        inputTokens: 1200,
        outputTokens: 340,
        totalTokens: 1540,
        billedUsd: 0.0123,
        estimateUsd: 0.0123,
        unpriced: 0,
        fallbacks: [],
      };
      script = async (emit) => emit({ type: 'final', text: 'Done: the two notes are filed.' });
      const { turnId } = await submitUserMessage('Synthetic task for the behaviour bench');
      // The usage row is written after the turn settles, so wait for the row, not the status.
      let rows: Array<{ detail: string | null }> = [];
      for (let attempt = 0; attempt < 600; attempt++) {
        rows = (
          await pool.query(
            "SELECT detail FROM turn_events WHERE turn_id=$1 AND type='turn_usage'",
            [turnId],
          )
        ).rows as Array<{ detail: string | null }>;
        if (rows.length) break;
        await delay(20);
      }
      assert.equal(
        rows.length,
        1,
        `the turn spent 1540 tokens and left ${rows.length} usage rows; an unrecorded spend reads as free`,
      );
      // Read it the way the ledger does, so the writer and the reader are held to each other.
      const read = turnUsageOf(rows[0]?.detail);
      assert.equal(read.turnUsage?.totalTokens, 1540, 'the ledger reads back a different total');
      assert.equal(read.turnUsage?.billedUsd, 0.0123, 'the ledger reads back a different cost');
      assert.equal(
        read.turnUsage?.models[0]?.model,
        'gpt-6.1-sol',
        'the ledger reads back a different model',
      );
      assert.equal(
        read.turnUsage?.models[0]?.requests,
        2,
        'the ledger reads back a different request count',
      );
      // And a turn whose provider reported nothing records nothing, rather than a row of zeroes.
      reported = undefined;
      script = async (emit) => emit({ type: 'final', text: 'Done: nothing to report.' });
      const quiet = await submitUserMessage('Synthetic task for the behaviour bench');
      for (let attempt = 0; attempt < 600; attempt++) {
        const status = (await pool.query('SELECT status FROM turns WHERE id=$1', [quiet.turnId]))
          .rows[0]?.status;
        if (['succeeded', 'failed', 'cancelled', 'waiting'].includes(status)) break;
        await delay(20);
      }
      await delay(200);
      const none = (
        await pool.query(
          "SELECT count(*)::int AS n FROM turn_events WHERE turn_id=$1 AND type='turn_usage'",
          [quiet.turnId],
        )
      ).rows[0]?.n as number;
      assert.equal(
        none,
        0,
        'a turn whose provider reported no usage recorded one anyway; unknown was written as zero',
      );
    });

    await t.test('a scheduled run that answers in text still reaches the owner', async () => {
      const { enqueueTurn } = await import('../src/server/thread.ts');
      const { transaction } = await import('../src/server/transaction.ts');
      const answer = 'The three invoices this week came to 4,180 EGP; the largest was the host.';
      script = async (emit) => emit({ type: 'final', text: answer });
      /*
       * A schedule run carries the owner's own words, and the trust gate refuses a run that has
       * none - a scheduled turn with no saved instruction is the product refusing correctly. So the
       * fixture supplies what a real run carries: the schedule row and its run row, with the
       * instruction the owner wrote, written in the same transaction as the turn so the turn cannot
       * start before its authority exists.
       */
      const scheduleId = randomUUID();
      const instruction =
        'Report the weekly invoice total from the invoices that arrived this week.';
      const authority = JSON.stringify({
        messages: [{ text: instruction, canAuthorize: true }],
        requiresReplacement: false,
      });
      await pool.query(
        `INSERT INTO schedules(id,owner_id,title,prompt,time_zone,kind,revision,authority)
         VALUES($1,$2,'The weekly invoice total',$3,'Africa/Cairo','once',1,$4::jsonb)`,
        [scheduleId, ownerId, instruction, authority],
      );
      const turnId = await transaction(async (client) => {
        const id = await enqueueTurn(
          'Scheduled task: the weekly invoice total\nReport the total.',
          {
            source: 'schedule',
            sourceId: `schedule:${scheduleId}:${randomUUID()}`,
            channel: 'web',
            background: true,
            client,
          },
        );
        await client.query(
          `INSERT INTO schedule_runs(id,owner_id,schedule_id,schedule_revision,job_id,title,turn_id,scheduled_for,time_zone,authority)
           VALUES($1,$2,$3,1,$4,'The weekly invoice total',$5,now(),'Africa/Cairo',$6::jsonb)`,
          [randomUUID(), ownerId, scheduleId, randomUUID(), id, authority],
        );
        return id;
      }, pool);
      let status: string | undefined;
      for (let attempt = 0; attempt < 600; attempt++) {
        status = (await pool.query('SELECT status FROM turns WHERE id=$1', [turnId])).rows[0]
          ?.status;
        if (['succeeded', 'failed', 'cancelled', 'waiting'].includes(status ?? '')) break;
        await delay(20);
      }
      const ended = (await pool.query('SELECT status,error FROM turns WHERE id=$1', [turnId]))
        .rows[0];
      assert.equal(
        status,
        'succeeded',
        `the scheduled run ended ${status} (${ended?.error ?? 'no error recorded'}), so it never reached the delivery rule this case is about`,
      );
      const messages = (
        await pool.query('SELECT text FROM messages WHERE turn_id=$1 ORDER BY created_at', [turnId])
      ).rows.map((row) => row.text as string);
      assert.equal(
        messages.length,
        1,
        messages.length === 0
          ? 'the scheduled run delivered nothing: the owner is waiting for a report and the record says it succeeded'
          : `the scheduled run delivered ${messages.length} messages where the one answer was owed`,
      );
      assert.match(
        messages[0] ?? '',
        /4,180 EGP/,
        'the message in the conversation is not the answer the run wrote',
      );
      const delivered = (
        await pool.query(
          "SELECT count(*)::int AS n FROM turn_events WHERE turn_id=$1 AND type='delivered'",
          [turnId],
        )
      ).rows[0]?.n as number;
      assert.equal(
        delivered,
        1,
        'the delivery was not counted on the turn, so its rate cannot be read',
      );
    });

    await t.after(() => application.app.close().catch(() => {}));
  },
);
