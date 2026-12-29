import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { previousActionPrefix } from '../src/shared/action-spelling.ts';

// The property the rename rests on, and the reason it is not a find-and-replace: an approval the
// owner gave is still the approval the runtime spends, whichever spelling the row was written under.
// A build that renamed the tools and looked only for the new name would find nothing where the owner
// already said yes, ask them again, and report nothing wrong - the failure is silent and it lands on
// the person as a card for something they already allowed. Both directions are probed, because a row
// can be the stored one on either side of the rename.

test(
  'an approval filed under either spelling is spent by the other',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_spelling_${suffix}`;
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

    const args = { id: 'weekly-report', prompt: 'send the weekly report' };
    const target = 'id=weekly-report';
    const raised = await raiseToolApproval({
      pool,
      ownerId,
      threadId,
      turnId,
      initiativeId: null,
      action: `${previousActionPrefix}schedule_create`,
      target,
      args,
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });
    await pool.query("UPDATE approvals SET status='approved' WHERE id=$1", [raised.id]);

    // The row was written before the rename; the call arrives after it.
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'MUTE_schedule_create',
        target,
        args,
      }).then((granted) => granted?.id ?? null),
      raised.id,
      'the approval filed under the previous spelling did not cover the renamed action',
    );

    // The same row, the other way round: written under the new spelling, asked for under the old.
    const second = await raiseToolApproval({
      pool,
      ownerId,
      threadId,
      turnId,
      initiativeId: null,
      action: 'MUTE_schedule_create',
      target,
      args,
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });
    await pool.query("UPDATE approvals SET status='approved' WHERE id=$1", [second.id]);
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: `${previousActionPrefix}schedule_create`,
        target,
        args,
      }).then((granted) => granted?.id ?? null),
      second.id,
    );

    // Accepting both spellings is not accepting every name: another action still spends nothing.
    const third = await raiseToolApproval({
      pool,
      ownerId,
      threadId,
      turnId,
      initiativeId: null,
      action: 'MUTE_schedule_create',
      target,
      args,
      timeZone: 'Africa/Cairo',
      ttlMinutes: 30,
    });
    await pool.query("UPDATE approvals SET status='approved' WHERE id=$1", [third.id]);
    assert.equal(
      await grantToolApproval({
        pool,
        ownerId,
        action: 'MUTE_schedule_pause',
        target,
        args,
      }),
      null,
    );
    assert.equal(
      await grantToolApproval({ pool, ownerId, action: 'MUTE_schedule_create', target, args }).then(
        (granted) => granted?.id ?? null,
      ),
      third.id,
      'the unrelated action spent the approval it did not name',
    );
  },
);
