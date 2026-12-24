import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatch } from '../src/server/orchestrator/dispatch.ts';
import { laneSlots } from '../src/server/orchestrator/slots.ts';
import type { LaneName, Lanes } from '../src/server/lanes.ts';

/** One lease at a time, released only when the caller says so. */
function oneAtATime() {
  let held = false;
  const asked: Array<{ lane: LaneName; holder: string; waiterClass: string }> = [];
  let peak = 0;
  let running = 0;
  const lanes = {
    acquire: async (
      lane: LaneName,
      holder: string,
      _signal?: AbortSignal,
      waiterClass = 'owner',
    ) => {
      asked.push({ lane, holder, waiterClass });
      while (held) await new Promise((done) => setTimeout(done, 1));
      held = true;
      return {
        lane,
        slot: 0,
        release: async () => {
          held = false;
        },
      };
    },
    tryAcquire: async () => null,
  } as unknown as Lanes;
  return {
    lanes,
    asked,
    enter: () => {
      running++;
      peak = Math.max(peak, running);
    },
    leave: () => {
      running--;
    },
    peak: () => peak,
  };
}

test('a worker holds a lane lease for its whole turn and gives it back after', async () => {
  const gate = oneAtATime();
  const slots = laneSlots({ lanes: gate.lanes, holder: 'run-1' });
  const run = await dispatch(
    [
      { id: 'a', title: 'One', approach: 'Do it.' },
      { id: 'b', title: 'Two', approach: 'Do that.' },
    ],
    {
      slots,
      run: async () => {
        gate.enter();
        await new Promise((done) => setTimeout(done, 5));
        gate.leave();
        return {
          wallMs: 5,
          status: 'succeeded',
          promptTokens: 1,
          completionTokens: 1,
          summary: 'done',
        };
      },
    },
  );
  assert.deepEqual(
    run.reports.map((report) => report.status),
    ['done', 'done'],
  );
  assert.equal(gate.peak(), 1, 'two workers ran in the same lease');
  assert.equal(gate.asked.length, 2);
  assert.deepEqual(
    gate.asked.map((entry) => entry.lane),
    ['model', 'model'],
  );
  assert.deepEqual(
    gate.asked.map((entry) => entry.waiterClass),
    ['background', 'background'],
    'a worker queued ahead of the owner',
  );
});

test('a worker that throws still gives its lease back', async () => {
  const gate = oneAtATime();
  const slots = laneSlots({ lanes: gate.lanes, holder: 'run-2' });
  await dispatch([{ id: 'a', title: 'One', approach: 'Do it.' }], {
    slots,
    maxAttempts: 1,
    run: async () => {
      throw new Error('the provider refused');
    },
  });
  const again = await slots.acquire();
  again();
  assert.equal(gate.asked.length, 2, 'the second acquire waited on a lease nobody gave back');
});
