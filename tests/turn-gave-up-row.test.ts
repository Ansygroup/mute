/*
 * A turn that gave up ends its row with the ending, and the analytics event counts it.
 *
 * The unit case (`turn-outcome-gave-up.test.ts`) proves the mapping; this one proves the wiring: a
 * turn run through the real worker, with a runtime that returns a give-up claim, leaves
 * `turns.stop_cause='gave_up'` on the row and emits `turn_completed` with outcome `gave_up`. The
 * third case is the other half - an ordinary success must carry neither, so the fixture cannot pass
 * by labelling everything a give-up.
 *
 * What each stub stands in for:
 *   runTurn            - load-bearing: it is the runtime, and the give-up claim is its answer.
 *   analytics          - load-bearing: it is the capture the assertion reads.
 *   speech             - inert: nothing is synthesised for a text reply; it throws if reached.
 *   requestCredential  - inert: the turn asks for no credential; throws if reached.
 *   integration        - inert: the turn reaches no app; throws if reached.
 *   browserStep        - inert: the turn drives no browser; throws if reached.
 *   manage             - inert: the turn changes no Mute setting; throws if reached.
 *
 * An inert stub that quietly starts being used fails loudly instead of doing nothing - that is the
 * difference between a stub and a lie.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

type Captured = { event: string; properties: Record<string, unknown> };

test(
  'a turn that gave up ends its row with stop_cause=gave_up and is counted as gave_up',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_gaveup_${suffix}`;
    const bossSchema = `test_gaveup_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'gaveup-test-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    const environment = {
      DATABASE_URL: process.env.DATABASE_URL,
      PGBOSS_SCHEMA: process.env.PGBOSS_SCHEMA,
      MUTE_DATA_ROOT: process.env.MUTE_DATA_ROOT,
    };
    t.after(() => {
      for (const [key, value] of Object.entries(environment))
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    });
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.MUTE_DATA_ROOT = root;

    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { ownerId } = await import('../src/server/config.ts');
    await db.initializeDatabase();

    const captured: Captured[] = [];
    const unused = (name: string) => async () => {
      throw new Error(`${name} was reached and this fixture does not stand in for it`);
    };
    const giveUp =
      'I could not send the invoice: the mailbox refused it. You will need to send it yourself.';
    await thread.initializeThreads();
    // The worker holds timers and a pg-boss connection; without this the runner never exits.
    t.after(() => thread.stopThreadWorkers());
    await thread.startThreadWorkers({
      runTurn: async (context) => {
        if (context.prompt.includes('give up')) {
          await context.reply(giveUp);
          return {
            status: 'succeeded',
            spokenReply: giveUp,
            unverifiedClaim: { kind: 'gave-up', claims: ['send the invoice'], toolCalls: 0 },
          };
        }
        await context.reply('Done: the synthetic work is finished.');
        return { status: 'succeeded', spokenReply: 'Done: the synthetic work is finished.' };
      },
      analytics: (input) => {
        captured.push({ event: input.event, properties: input.properties });
      },
      speech: { synthesize: unused('speech.synthesize') },
      requestCredential: unused('requestCredential'),
      integration: unused('integration'),
      browserStep: unused('browserStep'),
      manage: unused('manage'),
    } as Parameters<typeof thread.startThreadWorkers>[0]);

    const settle = async (turnId: string) => {
      for (let attempt = 0; attempt < 600; attempt++) {
        const row = (
          await db.pool.query('SELECT status,stop_cause FROM turns WHERE id=$1 AND owner_id=$2', [
            turnId,
            ownerId,
          ])
        ).rows[0];
        if (row && ['succeeded', 'failed', 'waiting', 'cancelled'].includes(row.status)) return row;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail('the synthetic turn never settled');
    };
    const run = async (text: string) => {
      captured.length = 0;
      const submitted = await thread.submitUserMessage(text);
      const turnId = submitted.turnId;
      assert.ok(turnId, 'the submitted message opened no turn');
      const row = await settle(turnId);
      const completed = captured.filter((event) => event.event === 'turn_completed');
      assert.equal(completed.length, 1, 'the turn completed without exactly one completed event');
      return { row, completed: completed[0]! };
    };

    const gave = await run('give up on this one: send the invoice and stop.');
    assert.equal(gave.row.status, 'succeeded');
    assert.equal(
      gave.row.stop_cause,
      'gave_up',
      'the row of a give-up carries no ending, so only the status can be read from it',
    );
    assert.equal(gave.completed.properties.outcome, 'gave_up');
    assert.equal(gave.completed.properties.result, 'gave_up');

    // The other half: an ordinary success must carry neither the cause nor the outcome.
    const finished = await run('finish the synthetic work.');
    assert.equal(finished.row.status, 'succeeded');
    assert.equal(
      finished.row.stop_cause,
      null,
      'a turn that finished was recorded with an ending it did not have',
    );
    assert.equal(finished.completed.properties.outcome, 'succeeded');
  },
);
