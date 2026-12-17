import assert from 'node:assert/strict';
import test from 'node:test';
import { createTurnMeter } from '../src/server/turn-meter.ts';

// The meter the model reads is built from numbers we recorded, and from nothing else. Three
// Properties are what make it honest, and each has a test here: a number the provider did not
// Report stays null instead of becoming a zero, one read costs one query, and there is no
// Remaining figure of any kind in what the model is handed.

type Call = { text: string; values: unknown[] };

const pool = (row: Record<string, unknown> | undefined) => {
  const calls: Call[] = [];
  return {
    calls,
    query: async (text: string, values: unknown[]) => {
      calls.push({ text, values });
      return { rows: row ? [row] : [] };
    },
  };
};

test('the meter carries what was recorded, and null where nothing was', async () => {
  const fake = pool({
    tokens_in: 1200,
    tokens_out: 34,
    wall_seconds: '12.34',
    calls_today: 7,
    turns_today: 3,
  });
  const meter = await createTurnMeter(fake, 'owner-1')('turn-2', 'session-1', 'Africa/Cairo');
  assert.deepEqual(meter, {
    tokensIn: 1200,
    tokensOut: 34,
    wallSeconds: 12.3,
    callsToday: 7,
    turnsToday: 3,
  });
  assert.equal(fake.calls.length, 1, 'the meter cost more than one query');
  assert.deepEqual(fake.calls[0]!.values, ['owner-1', 'session-1', 'turn-2', 'Africa/Cairo']);
});

test('a count the provider did not report stays unknown instead of becoming a zero', async () => {
  const meter = await createTurnMeter(
    pool({ tokens_in: null, tokens_out: null, wall_seconds: null, calls_today: 0, turns_today: 0 }),
    'owner-1',
  )('turn-2', 'session-1');
  assert.deepEqual(meter, {
    tokensIn: null,
    tokensOut: null,
    wallSeconds: null,
    callsToday: 0,
    turnsToday: 0,
  });
});

test('nothing in the meter is a remaining figure', async () => {
  const meter = await createTurnMeter(
    pool({ tokens_in: 10, tokens_out: 2, wall_seconds: '1.0', calls_today: 1, turns_today: 1 }),
    'owner-1',
  )('turn-2', 'session-1');
  assert.ok(meter);
  for (const key of Object.keys(meter)) {
    assert.doesNotMatch(key, /remaining|budget|left|allowance/i, key);
  }
});

test('a read that returns no row leaves the turn without a meter', async () => {
  assert.equal(await createTurnMeter(pool(undefined), 'owner-1')('turn-2', 'session-1'), undefined);
});
