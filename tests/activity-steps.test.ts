import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { createActivity } from '../src/server/activity.ts';

/*
 * The frame shows a time beside every step, and the only place that time can come from is
 * turn_events.created_at, read into Activity.recent[].at here. It was dropped in this file once
 * and nothing in the tree noticed, so both branches that build a recent row are asserted: a step
 * row and a finished tool call each carry the time they happened, and a row the record has no
 * time for carries none rather than a guess.
 *
 * The order matters as much as the value. The query returns the newest first, the frame reverses
 * it to read oldest first, and a duration is the gap to the step before. So the order is asserted
 * here too, in the words of the query rather than of the screen.
 */

const when = (value: string) => new Date(value);

const row = {
  id: 'turn-1',
  task_id: null,
  title: 'Book the flight',
  step: 'Holding the seat',
  app: 'Lufthansa',
  since: when('2026-12-24T20:00:00.000Z'),
  status: 'running',
  calling: false,
  quiet_since: when('2026-12-24T20:00:06.000Z'),
  recent: [
    {
      id: 'e3',
      summary: 'Checked the passport',
      app: 'Passport',
      detail: null,
      outcome: null,
      step: null,
      created_at: null,
    },
    {
      id: 'e2',
      summary: 'Compared 3 fares',
      app: 'Lufthansa',
      detail: null,
      outcome: null,
      step: null,
      created_at: '2026-12-24T20:00:03.000Z',
    },
    {
      id: 'e1',
      summary: 'Searched flights',
      app: 'Lufthansa',
      detail: null,
      outcome: null,
      step: 'Searching Lufthansa',
      created_at: '2026-12-24T20:00:01.000Z',
    },
  ],
};

const pool = () => {
  let calls = 0;
  return {
    query: async () => {
      calls += 1;
      // The first read asks whether schedule_runs exists. This owner has no scheduled run.
      if (calls === 1) return { rows: [{ name: null }] };
      return { rows: [row] };
    },
  } as unknown as Pool;
};

test('every step carries the time the record has for it, and none is invented', async () => {
  const [item] = await createActivity({ pool: pool(), ownerId: 'owner-1' }).read();
  const recent = item?.recent ?? [];

  assert.equal(recent.length, 3);
  assert.equal(recent[0]?.id, 'e3', 'the newest step comes first, as the query returns it');
  assert.equal('at' in (recent[0] ?? {}), false, 'a row with no time carries none');
  assert.equal(
    recent[1]?.at,
    '2026-12-24T20:00:03.000Z',
    'a finished tool call carries when it finished',
  );
  assert.equal(recent[2]?.at, '2026-12-24T20:00:01.000Z', 'a step carries when it happened');
  assert.equal(
    recent[2]?.summary,
    'Searching Lufthansa',
    'a step row shows the step text, not the tool label',
  );
});
