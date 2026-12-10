import assert from 'node:assert/strict';
import test from 'node:test';
import {
  rememberRequestCharacters,
  requestCharactersFor,
} from '../src/providers/pi/request-size.ts';

test('request size: the size of the last request is kept per session', () => {
  rememberRequestCharacters('session-a', 14_398);
  rememberRequestCharacters('session-b', 2_147);
  assert.equal(requestCharactersFor('session-a'), 14_398);
  assert.equal(requestCharactersFor('session-b'), 2_147);
});

test('request size: a session that made no request has no number to report', () => {
  assert.equal(requestCharactersFor('session-unknown'), undefined);
});

test('request size: a later request in the same session replaces the earlier one', () => {
  rememberRequestCharacters('session-c', 100);
  rememberRequestCharacters('session-c', 250);
  assert.equal(requestCharactersFor('session-c'), 250);
});
