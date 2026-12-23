import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { argsDigest } from '../src/shared/args-digest.ts';

// Two probes for one claim: a yes covers the payload that was shown, and nothing shaped like it.
// Probe 1 lives in SQL: a granted approval cannot be spent by a different payload.
// Probe 2 is the execution-time check: a row whose arguments changed after the card fails the match.

test(
  'a granted approval is spent by its own payload and by no other',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_binding_${suffix}`;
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
    const { raiseToolApproval, grantToolApproval } = await import('../src/server/approvals.ts');
    const ownerId = 'local-development';
    const threadId = randomUUID();
    const turnId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);
    await pool.query(
      "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$4,'schedule','scheduled run','succeeded')",
      [turnId, ownerId, threadId, randomUUID()],
    );

    const approved = { to: 'telegram:owner', text: 'the report is ready' };
    const raised = await raiseToolApproval({
      pool,
      ownerId,
      threadId,
      turnId,
      initiativeId: null,
      action: 'send_message',
      target: 'to=telegram:owner',
      args: approved,
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });
    await pool.query("UPDATE approvals SET status='approved' WHERE id=$1", [raised.id]);

    // Same action, same target, different body: not the payload that was approved.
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

    // The payload itself still spends it, once.
    const granted = await grantToolApproval({
      pool,
      ownerId,
      action: 'send_message',
      target: 'to=telegram:owner',
      args: approved,
    });
    assert.ok(granted);
    assert.equal(granted.id, raised.id);
  },
);

test('a row whose arguments changed after the card no longer matches', async () => {
  const { approvalArgsMatch, approvalArgsMismatch } = await import('../src/server/approvals.ts');
  const shown = { to: 'telegram:owner', text: 'the report is ready' };
  assert.equal(approvalArgsMatch({ args: shown, args_digest: argsDigest(shown) }), true);
  assert.equal(approvalArgsMismatch({ args: shown, args_digest: argsDigest(shown) }), null);

  // Someone rewrote the payload between the card and the commit.
  assert.equal(
    approvalArgsMatch({
      args: { to: 'telegram:owner', text: 'send the invoice' },
      args_digest: argsDigest(shown),
    }),
    false,
  );
  assert.equal(
    approvalArgsMismatch({
      args: { to: 'telegram:owner', text: 'send the invoice' },
      args_digest: argsDigest(shown),
    }),
    'changed',
  );

  // A row with no digest is not a match either: fail closed on anything unbound, and say which
  // kind of refusal it is, so a card raised before the binding is not reported as a changed action.
  assert.equal(approvalArgsMatch({ args: shown }), false);
  assert.equal(approvalArgsMismatch({ args: shown }), 'unbound');
});
