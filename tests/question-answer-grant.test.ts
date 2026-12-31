import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

/*
 * An answer to a question a scheduled turn asked authorizes the one call that turn had refused,
 * and nothing else: the turn that asked resumes instead of a second turn opening beside it, the
 * grant is bound to the refused call's action, target and argument digest, and it expires.
 *
 * The decision itself is proven without a database in tests/question-grant.test.ts. These cases
 * are the wiring: the row, the requeue, and the grant the gate later spends.
 */

test(
  'an answer to a scheduled question resumes that turn with one grant for the refused call',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_question_grant_${suffix}`;
    const bossSchema = `test_question_grant_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const dataRoot = await mkdtemp(join(tmpdir(), 'mute-question-grant-'));
    process.env.MUTE_DATA_ROOT = dataRoot;
    const db = await import('../src/server/db.ts');
    const { transaction } = await import('../src/server/transaction.ts');
    const thread = await import('../src/server/thread.ts');
    const { grantToolApproval } = await import('../src/server/approvals.ts');
    const { createPendingCalls } = await import('../src/server/pending-calls.ts');
    t.after(async () => {
      await thread.boss.stop({ graceful: false }).catch(() => {});
      await db.pool.end().catch(() => {});
      delete process.env.DATABASE_URL;
      delete process.env.PGBOSS_SCHEMA;
      delete process.env.MUTE_DATA_ROOT;
      await rm(dataRoot, { recursive: true, force: true });
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`).catch(() => {});
      await admin.end();
    });
    await db.initializeDatabase();
    await thread.initializeThreads();

    const ownerId = 'local-development';
    const blocked = createPendingCalls({ pool: db.pool, ownerId });
    await blocked.initialize();

    /* A scheduled turn parked on its question, with the calls it refused before it asked. */
    const parked = async (
      calls: Array<{ tool: string; target: string; args: Record<string, unknown> }>,
    ) => {
      const threadId = randomUUID();
      /*
       * One active thread per owner is an index, not a convention: `threads_active_owner` is unique
       * on owner_id where archived_at is null. This case opens a parked turn more than once, so the
       * previous thread is archived first - the second insert otherwise fails on that index before
       * anything under test runs.
       */
      await db.pool.query(
        'UPDATE threads SET archived_at=now() WHERE owner_id=$1 AND archived_at IS NULL',
        [ownerId],
      );
      await db.pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
      const turnId = randomUUID();
      await db.pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,channel,status,waiting_reason)
         VALUES($1,$2,$3,$3,'schedule','Send the report','web','waiting','question')`,
        [turnId, ownerId, threadId],
      );
      const questionMessageId = randomUUID();
      await db.pool.query(
        "INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text) VALUES($1,$2,$3,$4,'assistant',$5)",
        [questionMessageId, ownerId, threadId, turnId, 'Which one do you mean?'],
      );
      for (const [index, call] of calls.entries())
        await blocked.recordBlocked(turnId, {
          id: `blocked-${index}`,
          tool: call.tool,
          kind: 'send',
          target: call.target,
          args: call.args,
          reason: "nothing of the owner's started this",
          idempotencyKey: `key-${index}`,
        });
      return { threadId, turnId, questionMessageId };
    };

    const answer = (input: {
      threadId: string;
      turnId: string;
      questionMessageId: string;
      previousSignature: string | null;
      previousHistory?: string | null;
    }) =>
      transaction(
        (client) =>
          thread.answerScheduledQuestion(client, {
            ownerId,
            previousHistory: input.previousHistory ?? null,
            ...input,
          }),
        db.pool,
      );

    const turnRow = async (turnId: string) =>
      (
        await db.pool.query<{ status: string; waiting_reason: string | null; turns: string }>(
          'SELECT status,waiting_reason,(SELECT count(*)::text FROM turns) AS turns FROM turns WHERE id=$1',
          [turnId],
        )
      ).rows[0]!;

    await t.test(
      'one refused call is granted, the turn resumes, and no card is raised',
      async () => {
        const args = { to: 'ada@example.com', subject: 'Report', body: 'attached' };
        const { threadId, turnId, questionMessageId } = await parked([
          { tool: 'send_email', target: 'ada@example.com', args },
        ]);
        await answer({ threadId, turnId, questionMessageId, previousSignature: null });

        const granted = await grantToolApproval({
          pool: db.pool,
          ownerId,
          action: 'send_email',
          target: 'ada@example.com',
          args,
        });
        assert.ok(granted, 'the answer authorized exactly the call the turn had refused');
        const again = await grantToolApproval({
          pool: db.pool,
          ownerId,
          action: 'send_email',
          target: 'ada@example.com',
          args,
        });
        assert.equal(again, null, 'one answer is spent once, not carried');

        const row = await turnRow(turnId);
        assert.equal(row.status, 'queued', 'the turn that asked runs again');
        assert.equal(row.waiting_reason, null);
        assert.equal(row.turns, '1', 'no second turn was opened beside it');
        const pending = await db.pool.query(
          "SELECT 1 FROM approvals WHERE owner_id=$1 AND status='pending'",
          [ownerId],
        );
        assert.equal(pending.rowCount, 0, 'the person is not asked again for what they answered');
      },
    );

    await t.test('an answer for a turn that is already gone authorizes nothing', async () => {
      const args = { to: 'ada@example.com', subject: 'Report', body: 'attached' };
      const { threadId, turnId, questionMessageId } = await parked([
        { tool: 'send_email', target: 'ada@example.com', args },
      ]);
      /*
       * The turn is stopped between the question and the answer - the owner stopped it, or it was
       * cancelled, or it timed out. The answer still arrives, because the person was reading the
       * question when it happened.
       */
      await db.pool.query("UPDATE turns SET status='failed',waiting_reason=NULL WHERE id=$1", [
        turnId,
      ]);
      await answer({ threadId, turnId, questionMessageId, previousSignature: null });

      const granted = await grantToolApproval({
        pool: db.pool,
        ownerId,
        action: 'send_email',
        target: 'ada@example.com',
        args,
      });
      assert.equal(granted, null, 'an answer for a turn that is gone authorizes nothing');
      const rows = await db.pool.query(
        'SELECT status FROM approvals WHERE owner_id=$1 AND turn_id=$2',
        [ownerId, turnId],
      );
      assert.equal(rows.rowCount, 0, 'no approval row outlives the turn it was for');
      const row = await turnRow(turnId);
      assert.equal(row.status, 'failed', 'a turn that is not waiting is not resumed by an answer');
    });

    await t.test(
      'the same answer does not authorize a different action or a different target',
      async () => {
        const args = { to: 'ada@example.com', subject: 'Report', body: 'attached' };
        const { threadId, turnId, questionMessageId } = await parked([
          { tool: 'send_email', target: 'ada@example.com', args },
        ]);
        await answer({ threadId, turnId, questionMessageId, previousSignature: null });
        assert.equal(
          await grantToolApproval({
            pool: db.pool,
            ownerId,
            action: 'delete_file',
            target: 'ada@example.com',
            args,
          }),
          null,
          'a different action is refused',
        );
        assert.equal(
          await grantToolApproval({
            pool: db.pool,
            ownerId,
            action: 'send_email',
            target: 'grace@example.com',
            args,
          }),
          null,
          'a different target is refused',
        );
        assert.equal(
          await grantToolApproval({
            pool: db.pool,
            ownerId,
            action: 'send_email',
            target: 'ada@example.com',
            args: { ...args, body: 'something else' },
          }),
          null,
          'different arguments are refused',
        );
      },
    );

    await t.test('two refused calls authorize neither, and the turn still resumes', async () => {
      const { threadId, turnId, questionMessageId } = await parked([
        { tool: 'send_email', target: 'ada@example.com', args: { to: 'ada@example.com' } },
        { tool: 'book', target: 'table-1', args: { id: 'table-1' } },
      ]);
      await answer({ threadId, turnId, questionMessageId, previousSignature: null });
      assert.equal(
        await grantToolApproval({
          pool: db.pool,
          ownerId,
          action: 'send_email',
          target: 'ada@example.com',
          args: { to: 'ada@example.com' },
        }),
        null,
      );
      assert.equal((await turnRow(turnId)).status, 'queued');
    });

    await t.test('the same question asked twice ends the turn instead of looping', async () => {
      const calls = [
        { tool: 'send_email', target: 'ada@example.com', args: { to: 'ada@example.com' } },
        { tool: 'book', target: 'table-1', args: { id: 'table-1' } },
      ];
      const { threadId, turnId, questionMessageId } = await parked(calls);
      await answer({ threadId, turnId, questionMessageId, previousSignature: null });
      const signature = (
        await db.pool.query<{ question_grant_key: string }>(
          'SELECT question_grant_key FROM turns WHERE id=$1',
          [turnId],
        )
      ).rows[0]!.question_grant_key;
      assert.ok(signature, 'the turn records what it had refused when it asked');
      await db.pool.query(
        "UPDATE turns SET status='waiting',waiting_reason='question' WHERE id=$1",
        [turnId],
      );
      await answer({ threadId, turnId, questionMessageId, previousSignature: signature });

      const row = await turnRow(turnId);
      assert.equal(
        row.status,
        'gave_up',
        'a turn that stopped rather than guess is not recorded as a success',
      );
      const events = await db.pool.query<{ type: string }>(
        'SELECT type FROM turn_events WHERE turn_id=$1',
        [turnId],
      );
      assert.deepEqual(
        events.rows.map((event) => event.type),
        ['gave_up'],
        'the record says which ending this was',
      );
      const said = await db.pool.query<{ text: string }>(
        "SELECT text FROM messages WHERE turn_id=$1 AND role='assistant' ORDER BY created_at DESC LIMIT 1",
        [turnId],
      );
      assert.match(said.rows[0]!.text, /same question twice/);
    });

    await t.test('the grant is refused once it has expired', async () => {
      const args = { to: 'ada@example.com' };
      const { threadId, turnId, questionMessageId } = await parked([
        { tool: 'send_email', target: 'ada@example.com', args },
      ]);
      await answer({ threadId, turnId, questionMessageId, previousSignature: null });
      await db.pool.query(
        "UPDATE approvals SET expires_at=now()-interval '1 minute' WHERE owner_id=$1 AND status='approved'",
        [ownerId],
      );
      assert.equal(
        await grantToolApproval({
          pool: db.pool,
          ownerId,
          action: 'send_email',
          target: 'ada@example.com',
          args,
        }),
        null,
        'an expired grant is refused, not deleted',
      );
    });
  },
);
