import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';

/*
 * Whether a turn can answer while holding a confirmed approval that never ran - the state that
 * would leave the owner a yes with nothing under it, on a turn settleAnsweredTurn finishes.
 *
 * It cannot, and this is the mechanism: the turn runner calls executeConfirmation before the model
 * is asked anything (thread.ts:3126), and executeConfirmed moves the row off 'confirmed' on every
 * outcome it can return - 'completed', 'expired' when nothing may run, 'uncertain' when the call's
 * fate is unknown. A row still 'confirmed' therefore belongs to a turn that never got that far,
 * which is a turn that failed or was cancelled, and both settle it (failTurn, cancelTurns).
 *
 * The case asserts that invariant rather than a fix. Its own file because db.ts caches a pool on
 * first import, so a second schema cannot share a file with a test that already imported it.
 */

test(
  'no outcome of a confirmed execution leaves the row confirmed',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_exec_${suffix}`;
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
    const { createApprovals } = await import('../src/server/approvals.ts');
    const ownerId = 'local-development';

    const threadId = randomUUID();
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);

    /** A confirmed approval bound to a fresh execution turn, as the owner's yes leaves it. */
    const confirmed = async (args: Record<string, unknown>) => {
      const asked = randomUUID();
      const execution = randomUUID();
      const session = randomUUID();
      await pool.query(
        "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status) VALUES($1,$2,$3,$4,'user','may I','succeeded')",
        [asked, ownerId, threadId, randomUUID()],
      );
      await pool.query(
        "INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,parent_turn_id) VALUES($1,$2,$3,$4,'resume','yes','running',$5)",
        [execution, ownerId, threadId, session, asked],
      );
      const id = randomUUID();
      await pool.query(
        `INSERT INTO approvals(id,owner_id,thread_id,turn_id,execution_turn_id,action,target,args,status,expires_at)
         VALUES($1,$2,$3,$4,$5,'send_message','to=telegram:owner',$6::jsonb,'confirmed',now()+interval '30 minutes')`,
        [id, ownerId, threadId, asked, execution, JSON.stringify(args)],
      );
      return { id, execution };
    };

    const status = async (id: string) =>
      (await pool.query<{ status: string }>('SELECT status FROM approvals WHERE id=$1', [id]))
        .rows[0]?.status;

    // Nothing may run: the payload changed after the card, so the row is settled as expired rather
    // than left saying confirmed for a turn that is about to answer something else.
    const changed = await confirmed({ to: 'telegram:stranger', text: 'x' });
    const refusedRun = await createApprovals(async () => ({ sent: true }));
    await refusedRun.executeConfirmed(changed.execution, new AbortController().signal);
    assert.notEqual(
      await status(changed.id),
      'confirmed',
      'a refused confirmed approval must not stay confirmed on a turn that goes on to answer',
    );

    // It ran: the row carries the outcome.
    const ran = await confirmed({ to: 'telegram:owner', text: 'x' });
    const completedRun = await createApprovals(async () => ({ sent: true }));
    await completedRun.executeConfirmed(ran.execution, new AbortController().signal);
    assert.notEqual(await status(ran.id), 'confirmed', 'an executed approval carries its outcome');

    // It ran and failed in a way that may have landed: uncertain, which a person resolves.
    const unknown = await confirmed({ to: 'telegram:owner', text: 'x' });
    const failedRun = await createApprovals(async () => {
      throw new Error('The connection dropped after the request went out.');
    });
    await failedRun.executeConfirmed(unknown.execution, new AbortController().signal);
    assert.notEqual(
      await status(unknown.id),
      'confirmed',
      'a call whose outcome is unknown must not stay confirmed',
    );
  },
);
