import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

// An automatic turn that needs an owner tool raises a request that persists.
// The owner answers it, and then exactly that tool and that target pass once.

test(
  'a raised approval persists, is answerable, and is spent exactly once',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_store_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;

    // Imported after the environment is set: approvals.ts imports db.ts, which reads
    // DATABASE_URL when it is first loaded.
    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { raiseToolApproval, grantToolApproval } = await import('../src/server/approvals.ts');
    const ownerId = 'local-development';
    const threadId = randomUUID();
    const turnId = randomUUID();
    const initiativeId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    await pool.query(
      "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$4,'schedule','scheduled run','succeeded')",
      [turnId, ownerId, threadId, randomUUID()],
    );

    // Raised by an automatic turn: nothing to ask a person mid-turn, so it is stored.
    const raised = await raiseToolApproval({
      pool,
      ownerId,
      threadId,
      turnId,
      initiativeId,
      action: 'send_message',
      target: 'to=telegram:owner',
      args: { to: 'telegram:owner', text: 'the report is ready' },
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });

    // It survives a restart: a fresh pool reads the same row back.
    const second = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    t.after(() => second.end());
    const stored = await second.query(
      'SELECT action, target, status, initiative_id, expires_at, args, args_digest FROM approvals WHERE id=$1',
      [raised.id],
    );
    assert.equal(stored.rowCount, 1);
    assert.equal(stored.rows[0].status, 'pending');
    assert.equal(stored.rows[0].action, 'send_message');
    assert.equal(stored.rows[0].target, 'to=telegram:owner');
    assert.equal(stored.rows[0].initiative_id, initiativeId);
    assert.ok(stored.rows[0].expires_at);
    // The row keeps the payload the card was raised for, and the digest of it.
    assert.deepEqual(stored.rows[0].args, { to: 'telegram:owner', text: 'the report is ready' });
    assert.match(stored.rows[0].args_digest, /^[a-f0-9]{64}$/);

    // The card says what it is for, in words.
    const card = await second.query('SELECT text FROM messages WHERE id=$1', [raised.messageId]);
    assert.match(card.rows[0].text, /send_message/);
    assert.match(card.rows[0].text, /telegram:owner/);

    // Nothing passes before it is answered.
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'send_message',
        target: 'to=telegram:owner',
        args: { to: 'telegram:owner', text: 'the report is ready' },
      }),
      null,
    );

    // Answered.
    await pool.query("UPDATE approvals SET status='approved' WHERE id=$1", [raised.id]);

    // The card was for one payload. A different body under the same action and the same target is
    // a different action: it neither spends the yes nor runs.
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'send_message',
        target: 'to=telegram:owner',
        args: { to: 'telegram:owner', text: 'send the invoice instead' },
      }),
      null,
    );

    // Exactly that tool, that target and that payload, once.
    const granted = await grantToolApproval({
      pool,
      ownerId,
      action: 'send_message',
      target: 'to=telegram:owner',
      args: { to: 'telegram:owner', text: 'the report is ready' },
    });
    assert.ok(granted);
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'send_message',
        target: 'to=telegram:owner',
        args: { to: 'telegram:owner', text: 'the report is ready' },
      }),
      null,
    );
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'send_message',
        target: 'to=elsewhere',
        args: { to: 'telegram:owner', text: 'the report is ready' },
      }),
      null,
    );

    // A consumed approval is gone; asking again needs a fresh card, not the old row.
    const again = await raiseToolApproval({
      pool,
      ownerId,
      threadId,
      turnId,
      initiativeId,
      action: 'send_message',
      target: 'to=telegram:owner',
      args: { to: 'telegram:owner', text: 'the report is ready' },
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });
    assert.notEqual(again.id, raised.id);
  },
);

test(
  'a yes whose turn never runs is settled, and stays settled across a restart',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    /*
     * The owner says yes, the confirmation turn is cancelled before the action runs, and the row
     * would keep saying 'confirmed' for ever: not done, not refused, not uncertain, with a second
     * request for the same action refused because the row still looks pending. That is a person
     * who thinks they approved something and cannot tell whether it ran.
     */
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_settle_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;

    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const thread = await import('../src/server/thread.ts');
    const { createApprovals } = await import('../src/server/approvals.ts');
    const { transaction } = await import('../src/server/transaction.ts');
    const ownerId = 'local-development';

    const raised = async (state: string) => {
      const threadId = randomUUID();
      const asked = randomUUID();
      const confirmation = randomUUID();
      const session = randomUUID();
      await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
      await pool.query(
        "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$4,'user','may I','succeeded')",
        [asked, ownerId, threadId, randomUUID()],
      );
      await pool.query(
        "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,parent_turn_id) VALUES($1,$2,$3,$4,'user','yes','queued',$5)",
        [confirmation, ownerId, threadId, session, asked],
      );
      const id = randomUUID();
      await pool.query(
        `INSERT INTO approvals(id,owner_id,thread_id,turn_id,execution_turn_id,action,target,args,status,expires_at)
         VALUES($1,$2,$3,$4,$5,'send_message','to=telegram:owner','{}'::jsonb,$6,now()+interval '30 minutes')`,
        [id, ownerId, threadId, asked, confirmation, state],
      );
      return { threadId, confirmation, session, id };
    };

    // The cancel path: the confirmation turn is cancelled before the action runs.
    const cancelled = await raised('confirmed');
    await transaction(async (client) => {
      await thread.lockThread(client);
      await thread.cancelTurns(client, cancelled.threadId, { sessionId: cancelled.session });
    }, pool);
    assert.equal(
      (await pool.query('SELECT status FROM approvals WHERE id=$1', [cancelled.id])).rows[0].status,
      'uncertain',
      'the row the owner said yes to must not keep saying confirmed after its turn was cancelled',
    );

    // The restart path: a row left confirmed whose turn is already gone is settled when the server
    // comes up, and a second restart must not move it back.
    const orphaned = await raised('confirmed');
    await pool.query("UPDATE turns SET status='cancelled' WHERE id=$1", [orphaned.confirmation]);
    await createApprovals(async () => ({}));
    assert.equal(
      (await pool.query('SELECT status FROM approvals WHERE id=$1', [orphaned.id])).rows[0].status,
      'uncertain',
      'a confirmed approval whose execution turn is gone must be settled at startup',
    );
    await createApprovals(async () => ({}));
    assert.equal(
      (await pool.query('SELECT status FROM approvals WHERE id=$1', [orphaned.id])).rows[0].status,
      'uncertain',
      'and a second restart must not move it back',
    );

    // A row whose turn is still queued is not settled: the drain will run it.
    const queued = await raised('confirmed');
    await createApprovals(async () => ({}));
    assert.equal(
      (await pool.query('SELECT status FROM approvals WHERE id=$1', [queued.id])).rows[0].status,
      'confirmed',
      'a confirmed approval whose turn is still queued must keep its yes',
    );
  },
);
