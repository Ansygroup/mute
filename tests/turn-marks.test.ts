import assert from 'node:assert/strict';
import test from 'node:test';
import { createTurnMarks } from '../src/server/turn-marks.ts';

function recorder() {
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const marks = createTurnMarks(async (sql, values) => {
    writes.push({ sql, values });
    return { rowCount: 1 };
  }, 'owner-1');
  return { marks, writes };
}

test('each provider mark is written once per turn, so a retry cannot move the wait', async () => {
  const { marks, writes } = recorder();
  marks.markProviderSent('turn-1');
  marks.markProviderSent('turn-1');
  marks.markProviderFirstByte('turn-1');
  marks.markProviderFirstByte('turn-1');
  await Promise.resolve();
  assert.equal(writes.length, 2, 'one write for the send and one for the first byte');
  assert.match(writes[0]!.sql, /provider_sent_at/);
  assert.match(writes[1]!.sql, /provider_first_byte_at/);
  assert.deepEqual(writes[0]!.values, ['turn-1', 'owner-1'], 'the write is scoped to its owner');
});

test('a second turn is marked on its own, and a failed write does not throw', async () => {
  const writes: string[] = [];
  const marks = createTurnMarks(async (sql) => {
    if (sql.includes('provider_sent_at')) throw new Error('database is down');
    writes.push(sql);
    return { rowCount: 1 };
  }, 'owner-1');
  marks.markProviderSent('turn-1');
  marks.markProviderFirstByte('turn-1');
  marks.markProviderSent('turn-2');
  marks.markProviderFirstByte('turn-2');
  await Promise.resolve();
  assert.equal(writes.length, 2, 'each turn still gets its first byte');
  assert.deepEqual(
    writes.map((sql) => sql.includes('provider_first_byte_at')),
    [true, true],
    'both turns still get their first byte',
  );
});
