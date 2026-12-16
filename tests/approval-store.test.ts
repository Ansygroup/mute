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
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });

    // It survives a restart: a fresh pool reads the same row back.
    const second = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    t.after(() => second.end());
    const stored = await second.query(
      'SELECT action, target, status, initiative_id, expires_at FROM approvals WHERE id=$1',
      [raised.id],
    );
    assert.equal(stored.rowCount, 1);
    assert.equal(stored.rows[0].status, 'pending');
    assert.equal(stored.rows[0].action, 'send_message');
    assert.equal(stored.rows[0].target, 'to=telegram:owner');
    assert.equal(stored.rows[0].initiative_id, initiativeId);
    assert.ok(stored.rows[0].expires_at);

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
      }),
      null,
    );

    // Answered.
    await pool.query("UPDATE approvals SET status='approved' WHERE id=$1", [raised.id]);

    // Exactly that tool and that target, once.
    const granted = await grantToolApproval({
      pool,
      ownerId,
      action: 'send_message',
      target: 'to=telegram:owner',
    });
    assert.ok(granted);
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'send_message',
        target: 'to=telegram:owner',
      }),
      null,
    );
    assert.equal(
      await grantToolApproval({ pool, ownerId, action: 'send_message', target: 'to=elsewhere' }),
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
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });
    assert.notEqual(again.id, raised.id);
  },
);
