import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { median, percentile, taskCostMicrousd, evaluate, renderText, Invalid } from '../src/measure.mjs';

const task = (id, over = {}) => ({
  task_id: id,
  first_response_ms: 1000,
  wall_ms: 10_000,
  model_usage: { input_tokens: 10_000, output_tokens: 1_000, cached_input_tokens: 2_000 },
  context_bytes: 40_000,
  slice_card_bytes: [1000, 2000],
  approval_cards: 1,
  approval_cards_critical: 1,
  success: 'pass',
  ...over,
});
const input = (over = {}) => ({
  label: 'test fixture (synthetic)',
  synthetic: true,
  pricing_microusd_per_1m: { input: 3_000_000, cached_input: 300_000, output: 15_000_000 },
  ceilings: {},
  before: { tasks: [task('a'), task('b')] },
  after: { tasks: [task('a'), task('b')] },
  ...over,
});

test('median and nearest-rank p95', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(percentile(Array.from({ length: 20 }, (_, i) => i + 1), 95), 19);
  assert.equal(percentile([5], 95), 5);
  assert.equal(median([]), null);
});

test('cost uses cached price only for cached input', () => {
  // uncached 8000*3 + cached 2000*0.3 + output 1000*15 (microUSD per token = price/1e6)
  assert.equal(taskCostMicrousd(task('a'), input().pricing_microusd_per_1m), 24_000 + 600 + 15_000);
  assert.equal(taskCostMicrousd(task('a'), null), null);
});

test('cost per successful task charges failures to successes', () => {
  const r = evaluate(input({
    after: { tasks: [task('a'), task('b', { success: 'fail' })] },
  }));
  assert.equal(r.after.pass_rate, 0.5);
  assert.equal(r.after.cost_microusd.per_successful_task, 2 * 39_600);
});

test('partial counts 0.5 weighted but never as strict pass', () => {
  const r = evaluate(input({ after: { tasks: [task('a'), task('b', { success: 'partial' })] } }));
  assert.equal(r.after.pass_rate, 0.5);
  assert.equal(r.after.success_weighted, 0.75);
});

test('zero passes makes cost per success infinite and breaches a cost ceiling', () => {
  const r = evaluate(input({
    ceilings: { cost_per_successful_task_microusd: 1_000_000 },
    after: { tasks: [task('a', { success: 'fail' }), task('b', { success: 'fail' })] },
  }));
  assert.equal(r.verdict, 'FAIL');
  assert.match(r.breaches.join(' '), /cost per successful/);
});

test('missing model_usage is refused — tokens are never estimated', () => {
  const bad = task('a');
  delete bad.model_usage;
  assert.throws(() => evaluate(input({ after: { tasks: [bad, task('b')] } })), Invalid);
});

test('unlabelled synthetic flag is refused', () => {
  const i = input();
  delete i.synthetic;
  assert.throws(() => evaluate(i), /synthetic flag is required/);
});

test('unpaired before/after task sets are refused', () => {
  assert.throws(
    () => evaluate(input({ after: { tasks: [task('a'), task('c')] } })),
    /unpaired task_ids/);
});

test('duplicate task_id and cached>input are refused', () => {
  assert.throws(() => evaluate(input({ after: { tasks: [task('a'), task('a')] } })), /duplicate/);
  const bad = task('a', { model_usage: { input_tokens: 10, output_tokens: 1, cached_input_tokens: 11 } });
  assert.throws(() => evaluate(input({ after: { tasks: [bad, task('b')] } })), /cached_input_tokens/);
});

test('ceiling breach fails; missing data under a set ceiling fails closed', () => {
  const slow = evaluate(input({
    ceilings: { first_response_median_ms: 500 },
  }));
  assert.equal(slow.verdict, 'FAIL');
  assert.match(slow.breaches[0], /first_response median ms: 1000 > ceiling 500/);

  const noBuild = evaluate(input({ ceilings: { binary_bytes: 1000 } }));
  assert.equal(noBuild.verdict, 'FAIL');
  assert.match(noBuild.breaches[0], /data missing \(fail-closed\)/);
});

test('success-drop and improvement gates', () => {
  const dropped = evaluate(input({
    ceilings: { max_success_drop_pp: 2 },
    after: { tasks: [task('a'), task('b', { success: 'fail' })] },
  }));
  assert.equal(dropped.verdict, 'FAIL');
  assert.match(dropped.breaches.join(' '), /pass_rate dropped 50pp/);

  const flat = evaluate(input({ ceilings: { min_token_median_reduction_pct: 20 } }));
  assert.equal(flat.verdict, 'FAIL');
  assert.match(flat.breaches.join(' '), /reduction 0% < required 20%/);
});

test('sample-size floor blocks median/p95 claims on tiny sets', () => {
  const r = evaluate(input({ ceilings: { min_tasks_per_variant: 30 } }));
  assert.equal(r.verdict, 'FAIL');
  assert.match(r.breaches[0], /sample size/);
});

test('slice-card and approval ceilings read the right fields', () => {
  const r = evaluate(input({
    ceilings: { slice_card_bytes_max: 1500, approval_cards_noncritical_max_per_task: 0 },
    after: { tasks: [task('a', { approval_cards: 2 }), task('b')] },
  }));
  assert.equal(r.verdict, 'FAIL');
  assert.equal(r.breaches.length, 2);
});

test('synthetic watermark is printed; real label is not upgraded', () => {
  assert.match(renderText(evaluate(input())), /SYNTHETIC DATA — fixture only, NO production/);
  assert.match(renderText(evaluate(input({ synthetic: false }))), /REAL DATA \(as labelled/);
});

test('CLI exit codes: 0 pass, 1 breach, 2 invalid', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mute-measure-'));
  const run = (obj) => {
    const p = join(dir, 'in.json');
    writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj));
    return spawnSync(process.execPath,
      [new URL('../src/measure.mjs', import.meta.url).pathname, p], { encoding: 'utf8' });
  };
  assert.equal(run(input()).status, 0);
  assert.equal(run(input({ ceilings: { first_response_median_ms: 1 } })).status, 1);
  assert.equal(run('{not json').status, 2);
  const noUsage = input();
  delete noUsage.after.tasks[0].model_usage;
  assert.equal(run(noUsage).status, 2);
});
