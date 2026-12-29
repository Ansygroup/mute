import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

// A card raised by background work has no turn behind it (composition raises it with turnId null).
// The confirmation lookup joined turns, so answering one matched nothing and the card hung until
// It expired. These two cases are the proof: the null-turn card answers and runs, and a card that
// Does have a turn still resumes that turn in its own session.

test(
  'a card raised without a turn is answered by a chat reply, starts its own turn, and runs',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_answer_${suffix}`;
    const bossSchema = `test_approval_answer_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const dataRoot = await mkdtemp(join(tmpdir(), 'mute-approval-answer-'));
    process.env.MUTE_DATA_ROOT = dataRoot;
    const db = await import('../src/server/db.ts');
    const { transaction } = await import('../src/server/transaction.ts');
    const thread = await import('../src/server/thread.ts');
    const { createApprovals, raiseToolApproval } = await import('../src/server/approvals.ts');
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
    // initializeThreads starts the queue and creates it; boss.start() alone leaves it missing.
    await thread.initializeThreads();

    const ownerId = 'local-development';
    const threadId = randomUUID();
    await db.pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);

    const executed: Array<{ action: string; args: Record<string, unknown> }> = [];
    const approvals = await createApprovals(
      async (action, args) => {
        executed.push({ action, args });
        return { sent: true };
      },
      undefined,
      async () => true,
      async () => 'Mute wants to send the saved draft.',
    );

    const args = { action: 'remember', text: 'Synthetic note' };
    const card = await raiseToolApproval({
      pool: db.pool,
      ownerId,
      threadId,
      turnId: null,
      initiativeId: null,
      action: 'memory',
      target: 'memory',
      args,
      timeZone: 'UTC',
      ttlMinutes: 30,
    });

    // The same path a chat reply takes: interpret the words, then accept inside a transaction.
    const reply = {
      text: 'Yes',
      channel: 'web',
      threadId,
      replyToMessageId: card.messageId,
      clientMessageId: randomUUID(),
    };
    const answer = await approvals.chat.answer(reply);
    assert.ok(answer, 'the reply is matched to the card that has no turn');
    assert.equal(answer.approvalId, card.id);
    assert.equal('approved' in answer && answer.approved, true);

    const accepted = await transaction(
      (client) => approvals.chat.accept(client, { ...reply, answer }),
      db.pool,
    );
    if (!accepted || !('turnId' in accepted)) assert.fail('answering the card starts a turn');
    const turnId = accepted.turnId;

    const turn = (
      await db.pool.query<{
        source: string;
        background: boolean;
        parent_turn_id: string | null;
        session_id: string;
      }>('SELECT source,background,parent_turn_id,session_id FROM turns WHERE id=$1', [turnId])
    ).rows[0]!;
    assert.equal(turn.source, 'resume');
    assert.equal(turn.background, true);
    assert.equal(turn.parent_turn_id, null);

    const confirmed = (
      await db.pool.query<{ status: string; execution_turn_id: string | null }>(
        'SELECT status,execution_turn_id FROM approvals WHERE id=$1',
        [card.id],
      )
    ).rows[0]!;
    assert.equal(confirmed.status, 'confirmed');
    assert.equal(confirmed.execution_turn_id, turnId);

    await db.pool.query("UPDATE turns SET status='running' WHERE id=$1", [turnId]);
    const outcome = await approvals.executeConfirmed(turnId, new AbortController().signal);
    assert.ok(outcome, 'the confirmed row runs even though it has no turn of its own');
    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0]!.args, args);
    assert.equal(
      (await db.pool.query('SELECT status FROM approvals WHERE id=$1', [card.id])).rows[0].status,
      'completed',
    );

    // A card that does have a turn still resumes that turn, in that turn's session.
    const sessionId = randomUUID();
    const boundTurn = randomUUID();
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,background)
       VALUES($1,$2,$3,$4,'user','Synthetic request','running',false)`,
      [boundTurn, ownerId, threadId, sessionId],
    );
    const boundCard = await raiseToolApproval({
      pool: db.pool,
      ownerId,
      threadId,
      turnId: boundTurn,
      initiativeId: null,
      action: 'memory',
      target: 'memory',
      args,
      timeZone: 'UTC',
      ttlMinutes: 30,
    });
    const boundReply = {
      text: 'Yes',
      channel: 'web',
      threadId,
      replyToMessageId: boundCard.messageId,
      clientMessageId: randomUUID(),
    };
    const boundAnswer = await approvals.chat.answer(boundReply);
    assert.ok(boundAnswer, 'the reply is matched to the card that has a turn');
    const resumed = await transaction(
      (client) => approvals.chat.accept(client, { ...boundReply, answer: boundAnswer }),
      db.pool,
    );
    if (!resumed || !('turnId' in resumed)) assert.fail('the bound card resumes its turn');
    const resumedTurn = (
      await db.pool.query<{ source: string; session_id: string; parent_turn_id: string | null }>(
        'SELECT source,session_id,parent_turn_id FROM turns WHERE id=$1',
        [resumed.turnId],
      )
    ).rows[0]!;
    assert.equal(resumedTurn.source, 'resume');
    assert.equal(resumedTurn.session_id, sessionId);
    assert.equal(resumedTurn.parent_turn_id, boundTurn);

    /*
     * The other half of the same rule, on a card that also has no turn behind it: an action that
     * cannot be undone is answered by the button. The click has to start a turn, which is the same
     * null-turn proof the word makes above.
     */
    const buttonArgs = { to: 'owner@example.test', subject: 'Synthetic draft' };
    const buttonCard = await raiseToolApproval({
      pool: db.pool,
      ownerId,
      threadId,
      turnId: null,
      initiativeId: null,
      action: 'gmail_send_email',
      target: 'gmail',
      args: buttonArgs,
      timeZone: 'UTC',
      ttlMinutes: 30,
    });
    const clicked = await transaction(
      (client) =>
        approvals.chat.accept(client, {
          text: 'Send it',
          channel: 'web',
          threadId,
          replyToMessageId: buttonCard.messageId,
          clientMessageId: randomUUID(),
          clicked: true,
          answer: { approvalId: buttonCard.id, approved: true },
        }),
      db.pool,
    );
    if (!clicked || !('turnId' in clicked)) assert.fail('the button starts a turn');
    const clickedTurn = (
      await db.pool.query<{ source: string; background: boolean; parent_turn_id: string | null }>(
        'SELECT source,background,parent_turn_id FROM turns WHERE id=$1',
        [clicked.turnId],
      )
    ).rows[0]!;
    assert.equal(clickedTurn.source, 'resume');
    assert.equal(clickedTurn.background, true);
    assert.equal(clickedTurn.parent_turn_id, null);
    await db.pool.query("UPDATE turns SET status='running' WHERE id=$1", [clicked.turnId]);
    const clickedOutcome = await approvals.executeConfirmed(
      clicked.turnId,
      new AbortController().signal,
    );
    assert.ok(clickedOutcome, 'the clicked row runs even though it has no turn of its own');
    assert.equal(executed.length, 2);
    assert.deepEqual(executed[1]!.args, buttonArgs);

    /*
     * And the refusal beside it: a word does not answer a card for an action that cannot be
     * undone. No turn starts, nothing runs, and the card is still waiting for the button.
     */
    const wordCard = await raiseToolApproval({
      pool: db.pool,
      ownerId,
      threadId,
      turnId: null,
      initiativeId: null,
      action: 'gmail_send_email',
      target: 'gmail',
      args: buttonArgs,
      timeZone: 'UTC',
      ttlMinutes: 30,
    });
    const wordReply = {
      text: 'Yes',
      channel: 'web',
      threadId,
      replyToMessageId: wordCard.messageId,
      clientMessageId: randomUUID(),
    };
    const wordAnswer = await approvals.chat.answer(wordReply);
    assert.ok(wordAnswer, 'the reply is matched to the card that has no turn');
    const refused = await transaction(
      (client) => approvals.chat.accept(client, { ...wordReply, answer: wordAnswer }),
      db.pool,
    );
    assert.equal(refused, undefined, 'a word is not an answer to an action that cannot be undone');
    const said = (
      await db.pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM messages WHERE thread_id=$1 AND role='assistant' AND text LIKE '%needs the button%'",
        [threadId],
      )
    ).rows[0]!;
    assert.equal(said.n, 1, 'the owner is told why, once');
    assert.equal(
      (await db.pool.query('SELECT status FROM approvals WHERE id=$1', [wordCard.id])).rows[0]
        .status,
      'pending',
    );
    assert.equal(executed.length, 2, 'nothing ran for the refused word');
  },
);
