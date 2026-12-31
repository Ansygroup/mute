import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { commandApprovalAction } from '../src/shared/command-approval.ts';

/*
 * The yes a command was waiting for is spent once.
 *
 * Two calls in the same turn both see the row approved and unconsumed if the read and the spending
 * are not one decision, and both run the command on one yes. The pure matcher cannot catch that -
 * it is told about approvals, it does not spend them - so the property is proved against the row.
 * A yes for a different command in the same turn is a different yes and must be left alone.
 *
 * This has its own database and its own process: the pool reads DATABASE_URL when db.ts is first
 * loaded, so a schema chosen after that import would be ignored.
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
    await pool.end();
  },
);
