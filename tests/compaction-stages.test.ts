import assert from 'node:assert/strict';
import test from 'node:test';
import { compactionStage, escalate } from '../src/shared/compaction-stages.ts';

const limit = 1000;

test('a comfortable context compacts nothing', () => {
  assert.equal(compactionStage(500, limit), 'none');
});

test('the first stage trims large tool results', () => {
  assert.equal(compactionStage(600, limit), 'trim-results');
  assert.equal(compactionStage(749, limit), 'trim-results');
});

test('the second stage summarises older turns', () => {
  assert.equal(compactionStage(750, limit), 'summarise-turns');
  assert.equal(compactionStage(899, limit), 'summarise-turns');
});

test('the last stage compacts the whole context', () => {
  assert.equal(compactionStage(900, limit), 'full');
  assert.equal(compactionStage(1500, limit), 'full');
});

test('an unusable limit is treated as full', () => {
  for (const bad of [0, -1, Number.NaN]) assert.equal(compactionStage(10, bad), 'full');
});

test('an unusable usage is treated as full', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1])
    assert.equal(compactionStage(bad, limit), 'full');
});

test('escalation moves forward only', () => {
  assert.equal(escalate('none', 'trim-results'), 'trim-results');
  assert.equal(escalate('trim-results', 'full'), 'full');
});

test('escalation never steps back to a lighter stage', () => {
  assert.equal(escalate('full', 'trim-results'), 'full');
  assert.equal(escalate('summarise-turns', 'none'), 'summarise-turns');
  assert.equal(escalate('none', 'none'), 'none');
});
