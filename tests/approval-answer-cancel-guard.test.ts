/*
 * Answering a card cancels the turn that was waiting on it, and only that turn.
 *
 * The card's row is created the way the app creates it - through the approval service's own
 * `request(...)` - rather than by hand. A hand-built row would satisfy the matcher by construction
 * whether or not the production code does, and the matcher is exactly where a wrong cancel would
 * come from.
 *
 * The guard is `status='waiting' AND waiting_reason='approval'`: a turn in the same conversation
 * waiting on a question, not a card, must not be touched.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';

test(
  'answering an approval card cancels the turn waiting on it and leaves a waiting question alone',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_card_${suffix}`;
    const bossSchema = `test_card_boss_${suffix}`;
    const root = await mkdtemp(join(tmpdir(), 'card-test-'));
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
    const { transaction } = await import('../src/server/transaction.ts');
    const { createApprovals } = await import('../src/server/approvals.ts');
    const { ownerId } = await import('../src/server/config.ts');
    await db.initializeDatabase();
    await thread.initializeThreads();
    t.after(() => thread.stopThreadWorkers().catch(() => {}));

    const chat = (await thread.activeThread(db.pool)).id;
    const askTurn = randomUUID();
    const questionTurn = randomUUID();
    const message = randomUUID();
    /*
     * `message_id` points at the owner's message on purpose: the approval service refuses an action
     * that has no direct request behind it ("This action needs a direct request from the user"), and
     * that check reads this link. A hand-built approval row would have hidden it.
     */
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,message_id)
       VALUES($1,$2,$3,$3,'user','Pause that schedule.','running',$4)`,
      [askTurn, ownerId, chat, message],
    );
    await db.pool.query(
      "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'user','Pause that schedule.',$3,$4)",
      [message, ownerId, chat, askTurn],
    );

    // The card, raised the way the app raises it.
    const approvals = await createApprovals(
      async () => ({ ok: true }),
      undefined,
      undefined,
      /*
       * The card's own words. `createApprovals` refuses to raise a card at all without a formatter
       * ("The confirmation formatter is unavailable"), so this stub is load-bearing for the fixture
       * even though nothing here depends on its content. The production one is a model call.
       */
      async () => 'Pause the synthetic schedule?',
    );
    await approvals.request(
      { turnId: askTurn, threadId: chat, sessionId: chat },
      'schedule_pause',
      { id: randomUUID() },
    );
    const card = (
      await db.pool.query<{ id: string; confirmation_message_id: string }>(
        'SELECT id,confirmation_message_id FROM approvals WHERE turn_id=$1 AND owner_id=$2',
        [askTurn, ownerId],
      )
    ).rows[0];
    assert.ok(card, 'the request raised no card to answer');

    // The state the runtime leaves behind: the turn waiting on its card, and a second turn in the
    // same conversation waiting on a question rather than a card.
    await db.pool.query(
      "UPDATE turns SET status='waiting',waiting_reason='approval' WHERE id=$1 AND owner_id=$2",
      [askTurn, ownerId],
    );
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,waiting_reason)
       VALUES($1,$2,$3,$3,'user','Which account?','waiting','question')`,
      [questionTurn, ownerId, chat],
    );

    await transaction(
      (client) =>
        approvals.chat.accept(client, {
          text: 'yes',
          channel: 'web',
          threadId: chat,
          clicked: true,
          replyToMessageId: card.confirmation_message_id,
          answer: { approvalId: card.id, approved: true },
        }),
      db.pool,
    );

    const rows = (
      await db.pool.query('SELECT id,status FROM turns WHERE id=ANY($1::uuid[])', [
        [askTurn, questionTurn],
      ])
    ).rows;
    assert.equal(rows.find((row) => row.id === askTurn)?.status, 'cancelled');
    assert.equal(
      rows.find((row) => row.id === questionTurn)?.status,
      'waiting',
      'a turn waiting on a question was cancelled when a card was answered',
    );
    const events = (
      await db.pool.query('SELECT type,summary FROM turn_events WHERE turn_id=$1', [askTurn])
    ).rows;
    assert.deepEqual(
      events.map((event) => event.type),
      ['cancelled'],
      'the turn the card was waiting on carries no line saying why it ended',
    );
    assert.match(String(events[0]?.summary), /answered the approval/);

    /*
     * The race the guard exists for: the turn moves between the card and the answer - a resume puts
     * it back in `running` - and then the owner answers. It must not be cancelled back out of the
     * state it moved to. This is the case `statuses: ['waiting']` is load-bearing for.
     */
    const movedTurn = randomUUID();
    const movedMessage = randomUUID();
    await db.pool.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,message_id)
       VALUES($1,$2,$3,$3,'user','Pause the other schedule.','running',$4)`,
      [movedTurn, ownerId, chat, movedMessage],
    );
    await db.pool.query(
      "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'user','Pause the other schedule.',$3,$4)",
      [movedMessage, ownerId, chat, movedTurn],
    );
    await approvals.request(
      { turnId: movedTurn, threadId: chat, sessionId: chat },
      'schedule_pause',
      { id: randomUUID() },
    );
    const movedCard = (
      await db.pool.query<{ id: string; confirmation_message_id: string }>(
        'SELECT id,confirmation_message_id FROM approvals WHERE turn_id=$1 AND owner_id=$2',
        [movedTurn, ownerId],
      )
    ).rows[0];
    assert.ok(movedCard, 'the second request raised no card');
    await transaction(
      (client) =>
        approvals.chat.accept(client, {
          text: 'yes',
          channel: 'web',
          threadId: chat,
          clicked: true,
          replyToMessageId: movedCard.confirmation_message_id,
          answer: { approvalId: movedCard.id, approved: true },
        }),
      db.pool,
    );
    const moved = (
      await db.pool.query('SELECT status FROM turns WHERE id=$1 AND owner_id=$2', [
        movedTurn,
        ownerId,
      ])
    ).rows[0];
    assert.equal(
      moved?.status,
      'running',
      'a turn that had moved on before its card was answered was cancelled anyway',
    );
  },
);
