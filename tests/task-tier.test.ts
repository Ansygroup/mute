import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escalateTier,
  maxTierEscalations,
  tierAllowsFreeProvider,
  tierFor,
} from '../src/shared/task-tier.ts';

test('planning, building, review, money, private data and external effects are the strong tier', () => {
  for (const kind of [
    'planning',
    'building',
    'review',
    'money',
    'private-data',
    'external-effect',
  ] as const) {
    assert.equal(tierFor({ kind, sensitivity: 'public' }), 'T1');
    assert.equal(tierFor({ kind, sensitivity: 'private' }), 'T1');
  }
});

test('formatting, extraction, reminders and public summaries are the cheap tier only for public text', () => {
  for (const kind of ['formatting', 'extraction', 'reminder', 'public-summary'] as const) {
    assert.equal(tierFor({ kind, sensitivity: 'public' }), 'T3');
    assert.equal(tierFor({ kind, sensitivity: 'internal' }), 'T2');
    assert.equal(tierFor({ kind, sensitivity: 'private' }), 'T2');
  }
});

test('ordinary work is the middle tier', () => {
  assert.equal(tierFor({ kind: 'ordinary', sensitivity: 'public' }), 'T2');
  assert.equal(tierFor({ kind: 'ordinary', sensitivity: 'private' }), 'T2');
});

test('a failed output check moves the task up one tier at most twice', () => {
  assert.equal(maxTierEscalations, 2);
  assert.equal(escalateTier('T3', 0), 'T2');
  assert.equal(escalateTier('T2', 1), 'T1');
  assert.equal(escalateTier('T1', 0), null);
  assert.equal(escalateTier('T3', 2), null);
});

test('the escalation count must be a whole number', () => {
  assert.throws(() => escalateTier('T3', -1), /whole number/);
  assert.throws(() => escalateTier('T3', 1.5), /whole number/);
});

test('a tier never lifts the privacy rule', () => {
  assert.equal(tierAllowsFreeProvider('T3', 'public'), true);
  assert.equal(tierAllowsFreeProvider('T3', 'internal'), false);
  assert.equal(tierAllowsFreeProvider('T3', 'private'), false);
  assert.equal(tierAllowsFreeProvider('T1', 'public'), false);
});
