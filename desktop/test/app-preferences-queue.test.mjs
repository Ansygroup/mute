import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createAppPreferencesStore } from '../main/app-preferences.mjs';

/*
 * One stuck operation used to take the whole queue with it: every later call queued behind a promise
 * that never settled, which is a settings screen that stops answering after one bad write. The store
 * now gives each operation a budget and moves on, and the caller of the operation that overran is
 * told rather than left waiting.
 */
function store(options = {}) {
  return createAppPreferencesStore(join(mkdtempSync(join(tmpdir(), 'prefs-')), 'prefs.json'), {
    request: async () => Response.json({}),
    isReady: () => false,
    ...options,
  });
}

test('an operation that never settles is reported and the queue is released', async () => {
  let hang = true;
  const preferences = store({
    operationTimeoutMs: 20,
    isReady: () => true,
    request: () => (hang ? new Promise(() => {}) : Promise.resolve(Response.json({}))),
  });
  const stuck = preferences.sync();
  await assert.rejects(stuck, /waited too long for its saved preferences/);
  hang = false;
  // The queue moved on: this resolves instead of queueing behind the operation that never finished.
  const after = await preferences.get();
  assert.ok(after.preferences);
});

test('a budget of zero keeps the old behaviour, for a caller that wants no timer', async () => {
  const preferences = store({ operationTimeoutMs: 0 });
  const view = await preferences.get();
  assert.ok(view.preferences);
});

test('an operation inside its budget is not interrupted', async () => {
  const preferences = store({ operationTimeoutMs: 5_000 });
  const view = await preferences.save({ quietHoursEnabled: true });
  assert.equal(view.preferences.quietHoursEnabled, true);
});
