import assert from 'node:assert/strict';
import test from 'node:test';

import { composerBudget, composerCapMs, composerWait } from '../scripts/lib/browser-driver.mjs';

/*
 * The composer wait, on the numbers from run 566 rather than on invented ones.
 *
 * 566's app wrote `Local runtime prepared. ms=166655` (14:45:25.140Z). Its guest import alone took
 * 135,376 ms - `Local runtime step. ms=16050` "Installing your private computer…" to `ms=151426`
 * "Starting your private computer…". The walk's last check was at 14:45:25.866Z, the composer's
 * control was clicked, and the editor was on the page by 14:45:44.785Z: about fifteen seconds after
 * the click, against a fixed fifteen-second budget that had already run out. The outcome said "the
 * composer circle opened no editor to type into", and the artifact's `fresh-composer.json` said
 * `"open": true, "controlDisabled": true` - the composer was open and the control was there.
 *
 * So the budget is the app's own prepared time, and these cases are what keeps it honest.
 */

/** A clock that only moves when the wait sleeps, so this stays a unit test. */
function virtualClock() {
  let at = 0;
  return {
    now: () => at,
    sleep: (ms: number) => {
      at += ms;
      return Promise.resolve();
    },
    at: () => at,
  };
}

const measuredRuntimeMs = 166_655;
/** The editor's arrival, in ms after the click: just past the old fixed budget. */
const editorArrivesAtMs = 15_100;

function wait({
  budget,
  editorAtMs,
  preparingUntilMs = 0,
  capMs = composerCapMs,
}: {
  budget: number;
  editorAtMs: number;
  preparingUntilMs?: number;
  capMs?: number;
}) {
  const clock = virtualClock();
  const result = composerWait({
    editable: async () => (clock.at() >= editorAtMs ? '[contenteditable="true"]' : ''),
    settling: async () => clock.at() < preparingUntilMs,
    budget,
    capMs,
    sleep: clock.sleep,
    now: clock.now,
  });
  return { result, clock };
}

test('the old fixed budget times out on the editor 566 was waiting for', async () => {
  const { result } = wait({ budget: 15_000, editorAtMs: editorArrivesAtMs });
  const outcome = await result;
  assert.equal(outcome.reached, false);
  assert.equal(outcome.reason, 'timeout');
  assert.equal(outcome.spentMs, 15_000);
  assert.equal(outcome.preparingMs, 0);
});

test('the app’s own prepared time reaches the same editor', async () => {
  const budget = composerBudget({ timeoutMs: 15_000, runtimeMs: measuredRuntimeMs });
  assert.equal(budget, measuredRuntimeMs);
  const { result, clock } = wait({ budget, editorAtMs: editorArrivesAtMs });
  const outcome = await result;
  assert.equal(outcome.reached, true);
  assert.equal(outcome.reason, undefined);
  assert.ok(clock.at() >= editorArrivesAtMs, `reached at ${clock.at()} ms`);
  assert.ok(
    clock.at() < 20_000,
    `reached at ${clock.at()} ms, so it did not wait the whole budget`,
  );
});

test('an app that prepares for ever ends the wait, and the budget is untouched', async () => {
  const budget = composerBudget({ timeoutMs: 15_000, runtimeMs: measuredRuntimeMs });
  const { result } = wait({
    budget,
    editorAtMs: Number.POSITIVE_INFINITY,
    preparingUntilMs: 10_000_000,
  });
  const outcome = await result;
  assert.equal(outcome.reached, false);
  assert.equal(outcome.reason, 'preparing');
  assert.equal(outcome.spentMs, 0, 'no editor budget was spent while the app was preparing');
  assert.ok(outcome.preparingMs >= composerCapMs, `prepared for ${outcome.preparingMs} ms`);
});

test('a long import does not eat the editor’s time', async () => {
  const budget = composerBudget({ timeoutMs: 15_000, runtimeMs: measuredRuntimeMs });
  const { result } = wait({ budget, editorAtMs: 120_000, preparingUntilMs: 100_000 });
  const outcome = await result;
  assert.equal(outcome.reached, true);
  assert.ok(outcome.preparingMs >= 99_000, `preparing ${outcome.preparingMs} ms`);
  assert.ok(outcome.spentMs < 21_000, `spent ${outcome.spentMs} ms after the app was ready`);
});

test('a record that says nothing leaves the old fifteen seconds in place', () => {
  assert.equal(composerBudget({ timeoutMs: 15_000, runtimeMs: 0 }), 15_000);
  assert.equal(composerBudget({ timeoutMs: 15_000 }), 15_000);
  assert.equal(composerBudget({ timeoutMs: 15_000, runtimeMs: 900_000 }), composerCapMs);
});
