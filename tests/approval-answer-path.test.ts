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
    await thread.boss.start();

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

    const args = { to: 'owner@example.test', subject: 'Synthetic draft' };
    const card = await raiseToolApproval({
      pool: db.pool,
      ownerId,
      threadId,
      turnId: null,
      initiativeId: null,
      action: 'gmail_send_email',
      target: 'gmail',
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
    assert.equal(turn.source, 'approval');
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
      action: 'gmail_send_email',
      target: 'gmail',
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
  },
);
