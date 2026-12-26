import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { commandApprovalAction } from '../src/shared/command-approval.ts';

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

/*
 * The yes a command was waiting for is spent once.
 *
 * Two calls in the same turn both see the row approved and unconsumed if the read and the spending
 * are not one decision, and both run the command on one yes. The pure matcher cannot catch that -
 * it is told about approvals, it does not spend them - so the property is proved against the row.
 * A yes for a different command in the same turn is a different yes and must be left alone.
 */
test(
  'a command approval is spent once, and a second call in the same turn does not get it',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_command_consume_${suffix}`;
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
    const { consumeCommandApproval } = await import('../src/server/approvals.ts');
    const ownerId = 'local-development';
    const threadId = randomUUID();
    const turnId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    await pool.query(
      "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$4,'event','the owner approved this command','running')",
      [turnId, ownerId, threadId, randomUUID()],
    );

    const command = 'git status --short';
    const other = 'git log --oneline -1';
    const approved = randomUUID();
    const elsewhere = randomUUID();
    for (const [id, line] of [
      [approved, command],
      [elsewhere, other],
    ] as const)
      await pool.query(
        `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,status)
         VALUES($1,$2,$3,$4,$5,$6::jsonb,'approved')`,
        [id, ownerId, threadId, turnId, commandApprovalAction, JSON.stringify({ command: line })],
      );

    assert.equal(
      await consumeCommandApproval({ pool, ownerId, turnId, command }),
      true,
      'the first call should spend the yes',
    );
    assert.equal(
      await consumeCommandApproval({ pool, ownerId, turnId, command }),
      false,
      'the second call must not ride on the same yes',
    );

    const rows = await pool.query<{ id: string; status: string; consumed_at: Date | null }>(
      'SELECT id,status,consumed_at FROM approvals WHERE id=ANY($1::uuid[])',
      [[approved, elsewhere]],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    const spent = byId.get(approved)!;
    assert.equal(spent.status, 'used');
    assert.ok(spent.consumed_at instanceof Date, 'the spent yes should carry when it was spent');
    const untouched = byId.get(elsewhere)!;
    assert.equal(untouched.status, 'approved');
    assert.equal(untouched.consumed_at, null);
  },
);
