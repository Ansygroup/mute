import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import {
  admitSql,
  createInitiativeSlice,
  dailyCallSlice,
  initiativeEnabled,
  initiativeFlag,
  spentSql,
} from '../src/server/initiative-slice.ts';

// D1: the reserved slice, and the flag that stands in front of the whole layer. The answer's own slot
// Is protected by the priority lane, not by this file; this file is what stops noticing from spending
// The day's calls at all.

test('the flag is off unless it is exactly 1', () => {
  assert.equal(initiativeEnabled({}), false);
  assert.equal(initiativeEnabled({ [initiativeFlag]: '' }), false);
  assert.equal(initiativeEnabled({ [initiativeFlag]: 'true' }), false);
  assert.equal(initiativeEnabled({ [initiativeFlag]: 'yes' }), false);
  assert.equal(initiativeEnabled({ [initiativeFlag]: '1' }), true);
});

const pool = (rows: Array<Array<Record<string, unknown>>>) => {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  let index = 0;
  return {
    calls,
    query: async (text: string, values: unknown[]) => {
      calls.push({ text, values });
      const rowsFor = rows[index] ?? [];
      index += 1;
      return { rows: rowsFor, rowCount: rowsFor.length };
    },
  };
};

test('with the flag off nothing is spent and nothing is written', async () => {
  const fake = pool([[]]);
  const slice = createInitiativeSlice({
    pool: fake as unknown as Pool,
    ownerId: 'owner-1',
    enabled: () => false,
  });
  assert.deepEqual(await slice.admit(), { ok: false, reason: 'flag-off', calls: 0 });
  assert.equal(fake.calls.length, 0, 'the flag-off path touched the database');
});

test('a free slot is taken, and a spent slice is refused', async () => {
  const open = pool([[{ id: 'call-1' }], [{ calls: 3 }]]);
  const allowed = createInitiativeSlice({
    pool: open as unknown as Pool,
    ownerId: 'owner-1',
    enabled: () => true,
  });
  assert.deepEqual(await allowed.admit(), { ok: true, calls: 3 });

  const closed = pool([[], [{ calls: dailyCallSlice }]]);
  const refused = createInitiativeSlice({
    pool: closed as unknown as Pool,
    ownerId: 'owner-1',
    enabled: () => true,
  });
  assert.deepEqual(await refused.admit(), {
    ok: false,
    reason: 'slice-spent',
    calls: dailyCallSlice,
  });
});

test('the admission is one statement, so two callers cannot both see a free slot', () => {
  assert.match(admitSql, /INSERT INTO initiative_calls/);
  assert.match(admitSql, /SELECT \$1/);
  assert.match(admitSql, /WHERE \(SELECT count\(\*\)/);
  assert.match(admitSql, /< \$2::int/);
  assert.match(spentSql, /count\(\*\)::int AS calls/);
});
