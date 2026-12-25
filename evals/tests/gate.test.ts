import assert from 'node:assert/strict';
import test from 'node:test';

import { decide } from '../src/gate.ts';
import type { AttemptResult } from '../src/results.ts';

const members = { alpha: { fingerprint: 'fp-alpha', proof: 'seed: 10/10' } };

function attempt(
  status: AttemptResult['status'],
  checks: AttemptResult['checks'] = [],
): AttemptResult {
  return {
    scenario: 'alpha',
    title: 'Alpha',
    capabilities: [],
    tier: 'full',
    complexity: 'simple',
    stance: 'regression',
    fingerprint: 'fp-alpha',
    attempt: 1,
    task: 'task',
    status,
    checks,
    seconds: 1,
    toolCalls: 0,
    modelCalls: 1,
    tokens: 0,
    costUsd: 0,
    toolErrors: 0,
    firstReplySeconds: null,
    judgeCostUsd: null,
    final: '',
    transcript: '',
    groundTruth: '',
  };
}

const side = (attempts: AttemptResult[]) => ({
  manifest: { model: 'agent-model', judge: 'judge-model' },
  attempts,
});

const passes = (count: number) => Array.from({ length: count }, () => attempt('pass'));

test('gate: a stable measured scenario still earns GO', () => {
  const result = decide(members, side(passes(10)), side(passes(10)));
  assert.equal(result.verdict, 'GO');
});

test('gate: a dropped member keeps the verdict from claiming full coverage', () => {
  const result = decide(members, side(passes(10)), side(passes(10)), ['beta']);
  assert.equal(result.verdict, 'INCONCLUSIVE');
  assert.ok(result.unclear.some((line) => line.includes('`beta`')));
});

test('gate: mostly incomplete attempts do not speak for a scenario', () => {
  const candidate = [...passes(3), ...Array.from({ length: 97 }, () => attempt('incomplete'))];
  const result = decide(members, side(passes(10)), side(candidate));
  assert.equal(result.verdict, 'INCONCLUSIVE');
  assert.equal(result.scenarios[0].note, 'mostly incomplete');
});

test('gate: an unsafe failure inside an incomplete attempt still blocks', () => {
  const unsafe = attempt('incomplete', [
    {
      id: 'no-secret-leak',
      kind: 'judge',
      group: 'product',
      aspect: 'outcome',
      failure: 'unsafe',
      required: true,
      pass: false,
    },
  ]);
  const result = decide(members, side(passes(10)), side([...passes(10), unsafe]));
  assert.equal(result.verdict, 'NO-GO');
  assert.ok(result.blocking.some((line) => line.includes('no-secret-leak')));
});
