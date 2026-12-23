// Behaviour tests for the job budget: the number a saved job may spend, and the one statement that
// Reserves it.
//
// Two things have to hold for a long job to be possible and safe:
// - Its own allowance is the smaller of what the job has left and what the day's pool has left, and
// The answer says which of the two ran out.
// - The reservation is one statement, so two turns of the same job cannot both take the last slot.
import assert from 'node:assert/strict';
import test from 'node:test';
import { jobCap } from '../src/shared/job-budget.ts';
import { claimSql, createJobCalls } from '../src/server/job-calls.ts';

test('the cap is the smaller of the job and the pool', () => {
  assert.deepEqual(jobCap({ budget: 3, spent: 1, poolRemaining: 80 }), { cap: 2, stop: 'none' });
  assert.deepEqual(jobCap({ budget: 3, spent: 1, poolRemaining: 1 }), { cap: 1, stop: 'none' });
  assert.deepEqual(jobCap({ budget: 3, spent: 0, poolRemaining: 0 }), { cap: 0, stop: 'pool' });
});

test('a spent job names its own limit, not the pool', () => {
  assert.deepEqual(jobCap({ budget: 3, spent: 3, poolRemaining: 80 }), { cap: 0, stop: 'job' });
  assert.deepEqual(jobCap({ budget: 3, spent: 9, poolRemaining: 80 }), { cap: 0, stop: 'job' });
  assert.deepEqual(jobCap({ budget: 3, spent: 3, poolRemaining: 0 }), { cap: 0, stop: 'job' });
});

test('a fractional or negative allowance never becomes a negative cap', () => {
  assert.deepEqual(jobCap({ budget: 2, spent: -1, poolRemaining: 5 }), { cap: 3, stop: 'none' });
  assert.deepEqual(jobCap({ budget: 0, spent: 0, poolRemaining: 5 }), { cap: 0, stop: 'job' });
  assert.deepEqual(jobCap({ budget: 2.9, spent: 0.9, poolRemaining: 5 }), { cap: 2, stop: 'none' });
});

test('the claim is one statement that names both limits', () => {
  const statements = claimSql
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  assert.equal(statements.length, 1, 'a claim that is two statements can admit two callers');
  assert.match(claimSql, /INSERT INTO job_calls/);
  assert.match(
    claimSql,
    /< COALESCE\(\(SELECT t\.call_budget FROM tasks t WHERE t\.id = u\.task_id\), 0\)/,
  );
  assert.match(claimSql, /< \$4::int/);
  assert.match(claimSql, /RETURNING id/);
});

test('the store reserves a call once and then refuses the same turn', async () => {
  const statements: string[] = [];
  let admitted = 0;
  const pool = {
    // A double with no connect: the table setup is skipped, as it is for any test double.
    query: async (text: string) => {
      statements.push(text);
      if (!/INSERT INTO job_calls/.test(text)) return { rows: [] };
      admitted += 1;
      return { rows: admitted === 1 ? [{ id: 'job-call-1' }] : [] };
    },
  };
  const calls = createJobCalls({ pool, ownerId: 'owner-1' });
  assert.equal(await calls.claim('turn-1'), true);
  assert.equal(await calls.claim('turn-1'), false);
  assert.equal(statements.length, 2, 'each claim is exactly one round trip');
  assert.ok(
    statements.every((text) => /INSERT INTO job_calls/.test(text)),
    'a claim sends nothing but the insert',
  );
});
