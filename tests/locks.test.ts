import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  LockBusyError,
  lockKey,
  lockWaitMs,
  lockTimedOut,
  withLockRetry,
} from '../src/server/locks.ts';

/*
 * The lock that stops a thread taking turns. A claim that cannot get thread:<owner> used to wait
 * in the server until the pool's client-side query_timeout killed the connection: thirty seconds,
 * reported as a broken connection rather than a busy thread, and every claim behind it stalled the
 * same way. What is pinned here is the wait, the sentence, and that a busy lock is retried a
 * bounded number of times rather than spun on.
 */

type Call = { text: string; values?: unknown[] };

function fakeClient(answer: (text: string, seen: number) => unknown) {
  const calls: Call[] = [];
  const query = async (text: string, values?: unknown[]) => {
    calls.push({ text, values });
    const result = answer(text, calls.length) as { rowCount: number | null; rows?: unknown[] };
    // A real client answers SHOW with rows; the fakes below only say what the lock logic reads,
    // so an empty row list is the default rather than a crash.
    return { rowCount: result.rowCount, rows: result.rows ?? [] };
  };
  return { calls, client: { query } as unknown as Pick<PoolClient, 'query'> };
}

test('the lock states its wait before it takes the lock', async () => {
  const fake = fakeClient((text) =>
    text.startsWith('SELECT 1 FROM nod_locks') ? { rowCount: 1 } : { rowCount: null },
  );
  await lockKey(fake.client, 'thread:owner');
  // By content rather than by index: the call order is an implementation detail, and the wait has
  // to be read and put back around the lock, which shifts every position.
  const set = fake.calls.filter((call) => call.text.startsWith('SET LOCAL lock_timeout'));
  const reads = fake.calls.filter((call) =>
    /^SELECT 1 FROM \w+ WHERE key=\$1 FOR UPDATE$/.test(call.text),
  );
  assert.equal(fake.calls[0]!.text, 'SHOW lock_timeout');
  assert.match(set[0]!.text, /^SET LOCAL lock_timeout = '\d+ms'$/);
  assert.equal(set[0]!.text, `SET LOCAL lock_timeout = '${lockWaitMs()}ms'`);
  assert.equal(reads[0]!.text, 'SELECT 1 FROM nod_locks WHERE key=$1 FOR UPDATE');
  assert.deepEqual(reads[0]!.values, ['thread:owner']);
});

test('a missing row is inserted and the lock taken on the second read', async () => {
  const fake = fakeClient((text, seen) => {
    if (text.startsWith('SELECT 1 FROM nod_locks')) return { rowCount: seen === 3 ? 0 : 1 };
    return { rowCount: 1 };
  });
  await lockKey(fake.client, 'thread:owner');
  const inserts = fake.calls.filter((call) => /^INSERT INTO \w+\(key\)/.test(call.text));
  const reads = fake.calls.filter((call) =>
    /^SELECT 1 FROM \w+ WHERE key=\$1 FOR UPDATE$/.test(call.text),
  );
  assert.equal(inserts.length, 1);
  assert.match(inserts[0]!.text, /^INSERT INTO nod_locks\(key\)/);
  assert.equal(reads.length, 2);
  assert.equal(reads[1]!.text, 'SELECT 1 FROM nod_locks WHERE key=$1 FOR UPDATE');
});

test('a lock that runs out of time is a busy thread, not a broken one', async () => {
  const timeout = Object.assign(new Error('canceling statement due to lock timeout'), {
    code: '55P03',
  });
  const fake = fakeClient((text) => {
    if (text.startsWith('SELECT 1 FROM nod_locks')) throw timeout;
    return { rowCount: null };
  });
  await assert.rejects(lockKey(fake.client, 'thread:owner'), (error: unknown) => {
    assert.ok(error instanceof LockBusyError);
    assert.equal(error.statusCode, 503);
    assert.equal(error.retryable, true);
    assert.equal(error.code, 'lock_busy');
    assert.match(error.message, /thread was busy/);
    assert.match(error.message, /Nothing was written/);
    // The person reads a sentence, not the SQL and not the SQLSTATE.
    assert.doesNotMatch(error.message, /nod_locks|FOR UPDATE|55P03|lock_timeout/);
    return true;
  });
});

test('a busy record says record, not thread', async () => {
  const fake = fakeClient(() => {
    throw Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
  });
  await assert.rejects(lockKey(fake.client, 'schedules:owner'), (error: unknown) => {
    assert.ok(error instanceof LockBusyError);
    assert.match(error.message, /Another operation on this record/);
    assert.doesNotMatch(error.message, /thread/);
    return true;
  });
});

test('any other database error is passed through untouched', async () => {
  const original = Object.assign(new Error('duplicate key value'), { code: '23505' });
  const fake = fakeClient(() => {
    throw original;
  });
  await assert.rejects(
    lockKey(fake.client, 'thread:owner'),
    (error: unknown) => error === original,
  );
  assert.equal(lockTimedOut(original), false);
  assert.equal(lockTimedOut({ code: '55P03' }), true);
});

test('a busy lock is retried, and a settled one returns the work', async () => {
  let attempts = 0;
  const value = await withLockRetry(async () => {
    attempts += 1;
    if (attempts < 3) throw new LockBusyError('thread:owner');
    return 'claimed';
  });
  assert.equal(value, 'claimed');
  assert.equal(attempts, 3);
});

test('a lock nobody releases fails after the bound instead of spinning', async () => {
  let attempts = 0;
  await assert.rejects(
    withLockRetry(async () => {
      attempts += 1;
      throw new LockBusyError('thread:owner');
    }, 2),
    (error: unknown) => error instanceof LockBusyError,
  );
  assert.equal(attempts, 2);
});

test('anything that is not a busy lock is thrown on the first attempt', async () => {
  let attempts = 0;
  const original = new Error('the table is missing');
  await assert.rejects(
    withLockRetry(async () => {
      attempts += 1;
      throw original;
    }),
    (error: unknown) => error === original,
  );
  assert.equal(attempts, 1);
});

test('the wait is an operator setting, and a nonsense one is refused', async () => {
  const previous = process.env.MUTE_LOCK_TIMEOUT_MS;
  try {
    delete process.env.MUTE_LOCK_TIMEOUT_MS;
    assert.equal(lockWaitMs(), 5_000);
    process.env.MUTE_LOCK_TIMEOUT_MS = '200';
    assert.equal(lockWaitMs(), 200);
    process.env.MUTE_LOCK_TIMEOUT_MS = 'soon';
    assert.throws(() => lockWaitMs(), /MUTE_LOCK_TIMEOUT_MS/);
  } finally {
    if (previous === undefined) delete process.env.MUTE_LOCK_TIMEOUT_MS;
    else process.env.MUTE_LOCK_TIMEOUT_MS = previous;
  }
});
