import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import {
  isResolutionOutcome,
  recordedLine,
  renewingOutcomes,
  renewsAfter,
  resolutionLabel,
  resolutionLine,
  resolutionOutcomes,
} from '../src/shared/approval-resolution.ts';
import { renewalQuery } from '../src/server/approval-renewal.ts';

// What a person can report about an action Mute could not confirm, and what the card says back.
// The renewal predicate is not a second copy in the SQL: the store's query is given the outcomes
// this module admits, so these cases are the behaviour the next attempt actually follows.

test('the card says what the owner found, in his act and not Mute’s guess', () => {
  assert.match(
    resolutionLine({ outcome: 'ran', at: '2026-12-26T10:00:00.000Z' }),
    /^You checked this\. It ran\./,
  );
  assert.match(
    resolutionLine({ outcome: 'did_not_run', at: '2026-12-26T10:00:00.000Z' }),
    /^You checked this\. It did not run\./,
  );
});

test('only the two outcomes a person can report are accepted', () => {
  assert.equal(isResolutionOutcome('ran'), true);
  assert.equal(isResolutionOutcome('did_not_run'), true);
  for (const value of ['completed', '', null, undefined, 1, {}])
    assert.equal(isResolutionOutcome(value), false, String(value));
});

test('the card’s words and the store’s list say the same thing about asking again', () => {
  assert.deepEqual([...resolutionOutcomes].sort(), ['did_not_run', 'ran']);
  for (const outcome of resolutionOutcomes) {
    const line = resolutionLine({ outcome, at: '2026-12-26T10:00:00.000Z' });
    // The sentence the owner reads and the fact the store acts on come from one reading of the
    // outcome: whichever way `renewsAfter` answers, the words have to say it and the list has to
    // carry it. Neither can be changed on its own.
    assert.equal(/You can ask again\.$/.test(line), renewsAfter(outcome), outcome);
    assert.equal(
      renewingOutcomes().includes(outcome),
      renewsAfter(outcome),
      `the store's list disagrees with renewsAfter for ${outcome}`,
    );
    assert.equal(
      recordedLine(outcome).includes('will not ask for it again'),
      !renewsAfter(outcome),
      outcome,
    );
    assert.equal(resolutionLabel(outcome) === 'It did not run', renewsAfter(outcome), outcome);
  }
  // The one fact this feature exists for: a resolution that says it did not run is the only one
  // that lets the same action be asked for again.
  assert.deepEqual(renewingOutcomes(), ['did_not_run']);
});

test('the query the store runs takes the rule from the module, not a copy of it', () => {
  const { text, values } = renewalQuery({ originalId: 'original', ownerId: 'owner' });
  assert.deepEqual(values, ['original', 'owner', renewingOutcomes()]);
  assert.match(text, /NOT \(a\.status='resolved' AND a\.resolved_outcome=ANY\(\$3::text\[\]\)\)/);
  // No outcome word in the SQL: if one is written here, it is a second copy of the rule and the
  // next change to the module will not reach the query.
  assert.doesNotMatch(text, /'ran'|'did_not_run'/);
});

test(
  'a resolution lifts the fence on the next attempt only when it says the action did not run',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_approval_renewal_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    t.after(async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await pool.query(`CREATE TABLE approvals(
      id uuid PRIMARY KEY,
      owner_id uuid NOT NULL,
      thread_id uuid NOT NULL,
      action text NOT NULL,
      args jsonb NOT NULL,
      status text NOT NULL,
      source_message_id uuid,
      confirmation_message_id uuid,
      resolved_at timestamptz,
      resolved_outcome text
    )`);
    const owner = randomUUID();
    const thread = randomUUID();
    const original = randomUUID();
    const request = randomUUID();
    const args = { workflowId: 'synthetic-renewal' };
    await pool.query(
      `INSERT INTO approvals(id,owner_id,thread_id,action,args,status,source_message_id)
       VALUES ($1,$2,$3,'SYNTHETIC_EXECUTE_WORKFLOW',$4::jsonb,'completed',$5)`,
      [original, owner, thread, args, request],
    );
    // The same action, asked from the same request, with one other row standing in the way.
    const fenced = async (status: string, outcome: string | null) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO approvals(id,owner_id,thread_id,action,args,status,source_message_id,resolved_at,resolved_outcome)
         VALUES ($1,$2,$3,'SYNTHETIC_EXECUTE_WORKFLOW',$4::jsonb,$5,$6,$7,$8)`,
        [
          id,
          owner,
          thread,
          args,
          status,
          request,
          status === 'resolved' ? new Date() : null,
          outcome,
        ],
      );
      const { rows } = await pool.query(renewalQuery({ originalId: original, ownerId: owner }));
      await pool.query('DELETE FROM approvals WHERE id=$1', [id]);
      return rows.length > 0;
    };
    assert.equal(await fenced('resolved', 'did_not_run'), false);
    assert.equal(await fenced('resolved', 'ran'), true);
    for (const status of ['pending', 'confirmed', 'executing', 'declined', 'uncertain'])
      assert.equal(await fenced(status, null), true, status);
    // A settled row is not a question still standing, so it fences nothing either way.
    for (const status of ['completed', 'expired'])
      assert.equal(await fenced(status, null), false, status);
  },
);
