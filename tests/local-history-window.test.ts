import assert from 'node:assert/strict';
import test from 'node:test';
import { localModelContextTokens } from '../src/ports/local-model.ts';
import {
  historyWindowChars,
  localHistoryCharsCeiling,
  localHistoryShare,
  localHistoryWindowChars,
} from '../src/shared/history-cap.ts';

/*
 * The 5,100-character window is the shared endpoint's, measured against a provider that refuses at
 * 16,000. A model started on this computer has its own window, and the request builder used to hand
 * it the shared road's history whatever its context was: a 262k model reading two exchanges. That
 * is a plumbing limit, and it would have been blamed on the model.
 */

test('a model on this computer carries history from its own window, not the shared one', () => {
  const local = localHistoryWindowChars(localModelContextTokens);
  assert.ok(local > historyWindowChars * 7, `expected about 39,000 characters, got ${local}`);
  assert.equal(local, Math.floor(localModelContextTokens * 4 * localHistoryShare));
});

test('the budget leaves room for the answer inside the same window', () => {
  // The definition caps output at 1,024 tokens, and the fixed parts are already inside the window.
  const answerChars = 1_024 * 4;
  const fixedChars = 5_800 + 2_300 + 1_500;
  const window = localModelContextTokens * 4;
  assert.ok(localHistoryWindowChars(localModelContextTokens) + answerChars + fixedChars <= window);
  assert.ok(
    localHistoryShare < 1,
    'a budget that fills the window leaves the model nowhere to speak',
  );
});

test('the shared window is the floor, and the ceiling is the judgement written down', () => {
  assert.equal(
    localHistoryWindowChars(1_000),
    historyWindowChars,
    'a small model is never worse off',
  );
  assert.equal(localHistoryWindowChars(0), historyWindowChars);
  assert.equal(localHistoryWindowChars(262_144), localHistoryCharsCeiling);
  assert.ok(localHistoryCharsCeiling > localHistoryWindowChars(localModelContextTokens));
});

test('a bigger window never gets less history', () => {
  let previous = 0;
  for (const tokens of [0, 1_000, 4_096, 16_384, 32_768, 131_072, 262_144]) {
    const next = localHistoryWindowChars(tokens);
    assert.ok(next >= previous, `${tokens} tokens got less history than the step before`);
    previous = next;
  }
});
