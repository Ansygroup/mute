import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defectSignature,
  fixDecision,
  fixLimits,
  queueStalled,
  type FixAttempt,
} from '../src/server/fix-loop/signature.ts';

const signal = {
  check: 'fast',
  file: './src/server/thread.ts',
  line: 3479,
  message: 'error TS2304: Cannot find name \'loaded\'.',
};

const at = (iso: string, outcome: 'merged' | 'failed', signature: string): FixAttempt => ({
  signature,
  at: iso,
  outcome,
});

test('the same defect from two runs gets one signature', () => {
  const again = { ...signal, file: 'src/server/thread.ts', message: "error TS2304:  Cannot find name 'loaded'." };
  assert.equal(defectSignature(signal), defectSignature(again));
});

test('an error on a different line is a different defect', () => {
  assert.notEqual(defectSignature(signal), defectSignature({ ...signal, line: 3480 }));
});

test('two failed attempts block the defect for seven days', () => {
  const signature = defectSignature(signal);
  const now = new Date('2026-12-08T03:00:00Z');
  const history = [at('2026-12-08T01:00:00Z', 'failed', signature), at('2026-12-08T02:00:00Z', 'failed', signature)];
  const decision = fixDecision(history, signal, now);
  assert.equal(decision.decision, 'blocked');
  assert.equal(decision.decision === 'blocked' && decision.until, '2026-12-15T02:00:00.000Z');
});

test('a merged attempt does not block the defect again', () => {
  const signature = defectSignature(signal);
  const now = new Date('2026-12-08T03:00:00Z');
  const history = [at('2026-12-08T01:00:00Z', 'merged', signature), at('2026-12-08T02:00:00Z', 'merged', signature)];
  assert.equal(fixDecision(history, signal, now).decision, 'fix');
});

test('the block lifts once the window has passed', () => {
  const signature = defectSignature(signal);
  const history = [at('2026-12-01T01:00:00Z', 'failed', signature), at('2026-12-01T02:00:00Z', 'failed', signature)];
  const now = new Date('2026-12-08T03:00:00Z');
  assert.equal(fixDecision(history, signal, now).decision, 'fix');
});

test('a day with three defects started takes no fourth', () => {
  const now = new Date('2026-12-08T03:00:00Z');
  const history = ['aaa', 'bbb', 'ccc'].map((signature) => at('2026-12-08T01:00:00Z', 'failed', signature));
  const decision = fixDecision(history, signal, now);
  assert.equal(decision.decision, 'daily-cap');
  assert.match(decision.reason, /3 defects/);
});

test('the limits are the agreed ones', () => {
  assert.deepEqual(fixLimits, { maxAttempts: 2, maxPerDay: 3, blockDays: 7 });
});

test('a queue that has not moved for twenty minutes counts as stalled', () => {
  const now = new Date('2026-12-08T03:00:00Z');
  assert.equal(queueStalled('2026-12-08T02:39:00Z', now), true);
  assert.equal(queueStalled('2026-12-08T02:55:00Z', now), false);
});
