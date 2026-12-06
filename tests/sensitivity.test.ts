import assert from 'node:assert/strict';
import test from 'node:test';
import {
  freeProviderReason,
  mayUseFreeProvider,
  sensitivityRank,
  strictestSensitivity,
} from '../src/shared/sensitivity.ts';

test('the classes are ordered from public to private', () => {
  assert.ok(sensitivityRank('public') < sensitivityRank('internal'));
  assert.ok(sensitivityRank('internal') < sensitivityRank('private'));
});

test('the strictest class of a set of signals wins', () => {
  assert.equal(strictestSensitivity('public', 'internal'), 'internal');
  assert.equal(strictestSensitivity('public', 'private', 'internal'), 'private');
  assert.equal(strictestSensitivity('public'), 'public');
  assert.equal(strictestSensitivity(), 'public');
});

test('a paid provider is always allowed', () => {
  for (const sensitivity of ['public', 'internal', 'private'] as const)
    assert.equal(mayUseFreeProvider(sensitivity, { free: false, trainsOnData: true }), true);
  assert.equal(freeProviderReason('private', { free: false, trainsOnData: true }), undefined);
});

test('internal and private requests never go to a free provider', () => {
  assert.equal(mayUseFreeProvider('internal', { free: true, trainsOnData: false }), false);
  assert.equal(mayUseFreeProvider('private', { free: true, trainsOnData: false }), false);
  assert.match(
    freeProviderReason('private', { free: true, trainsOnData: false }) ?? '',
    /This request is private/,
  );
});

test('a free provider that trains, or whose training is unknown, gets nothing', () => {
  assert.equal(mayUseFreeProvider('public', { free: true, trainsOnData: true }), false);
  assert.equal(mayUseFreeProvider('public', { free: true }), false);
  assert.equal(mayUseFreeProvider('public', { free: true, trainsOnData: false }), true);
  assert.match(
    freeProviderReason('public', { free: true }) ?? '',
    /unknown whether this free provider trains/,
  );
  assert.match(
    freeProviderReason('public', { free: true, trainsOnData: true }) ?? '',
    /trains on what it receives/,
  );
  assert.equal(freeProviderReason('public', { free: true, trainsOnData: false }), undefined);
});
