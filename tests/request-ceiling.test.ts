import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_HARD_LIMIT,
  requestTargetShare,
  summariseAtCharacters,
  needsSummary,
} from '../src/shared/request-ceiling.ts';

test('the summarising trigger is the same number the request guard aims at', () => {
  assert.equal(REQUEST_HARD_LIMIT, 16_000);
  assert.equal(requestTargetShare, 0.92);
  assert.equal(summariseAtCharacters, Math.floor(REQUEST_HARD_LIMIT * requestTargetShare));
  assert.equal(summariseAtCharacters, 14_720);
});

test('a measured request over the trigger asks for a summary, one at it does not', () => {
  assert.equal(needsSummary(undefined), false);
  assert.equal(needsSummary(summariseAtCharacters), false);
  assert.equal(needsSummary(summariseAtCharacters + 1), true);
  assert.equal(needsSummary(40_000), true);
});
