import assert from 'node:assert/strict';
import test from 'node:test';
import { summarisesOnRequest } from '../src/providers/pi/context.ts';
import { summariseAtCharacters } from '../src/shared/request-ceiling.ts';

test('the answer request never summarises, however long the history is', () => {
  assert.equal(summarisesOnRequest(summariseAtCharacters + 1, 'answer'), false);
  assert.equal(summarisesOnRequest(500_000, 'answer'), false);
});

test('an internal request still summarises once the history is over the threshold', () => {
  assert.equal(summarisesOnRequest(summariseAtCharacters + 1, 'internal'), true);
  assert.equal(summarisesOnRequest(summariseAtCharacters - 1, 'internal'), false);
  assert.equal(summarisesOnRequest(undefined, 'internal'), false);
});
