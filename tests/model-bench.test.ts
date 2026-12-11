import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  checkAnswer,
  invalidReason,
  pacingFor,
  summarise,
  type BenchTask,
} from '../scripts/model-bench.ts';

const set = JSON.parse(
  readFileSync(new URL('../bench/model-bench/tasks.json', import.meta.url), 'utf8'),
) as { version: string; tasks: BenchTask[] };

const byId = (id: string): BenchTask => {
  const found = set.tasks.find((task) => task.id === id);
  assert.ok(found, `task ${id} is in the set`);
  return found;
};

test('the task set holds at least a hundred tasks, spread over the three tiers', () => {
  assert.ok(set.tasks.length >= 100, `the set has ${set.tasks.length} tasks`);
  for (const difficulty of ['light', 'standard', 'hard'] as const) {
    assert.ok(set.tasks.filter((task) => task.difficulty === difficulty).length >= 30, difficulty);
  }
  assert.equal(new Set(set.tasks.map((task) => task.id)).size, set.tasks.length, 'ids are unique');
  assert.equal(
    new Set(set.tasks.map((task) => task.prompt)).size,
    set.tasks.length,
    'no two tasks ask the same thing',
  );
});

test('every expected answer passes its own check and a corrupted one fails', async () => {
  for (const task of set.tasks) {
    const value = task.check.value;
    if (task.check.type === 'equals') {
      assert.equal(await checkAnswer(task, value), undefined, `${task.id} expected value`);
      assert.notEqual(
        await checkAnswer(task, `${value}zzz`),
        undefined,
        `${task.id} corrupted value`,
      );
    }
    if (task.check.type === 'words') {
      assert.equal(await checkAnswer(task, 'one two three four five'), undefined, task.id);
      assert.notEqual(await checkAnswer(task, 'one two'), undefined, task.id);
    }
  }
});

test('a run with a task that never answered is invalid, and a run of wrong answers is not', () => {
  assert.equal(
    invalidReason([{ id: 'a', difficulty: 'light', pass: true, ms: 1 }]),
    undefined,
    'wrong answers alone do not invalidate a run',
  );
  assert.match(
    invalidReason([
      { id: 'a', difficulty: 'light', pass: false, ms: 1, reason: 'status 503' },
      { id: 'b', difficulty: 'light', pass: false, ms: 1, reason: 'expected 4, got 5' },
    ]) ?? '',
    /1 task\(s\) never got an answer \(status 503\)/,
  );
});

test('the pacing floor keeps a run under the provider ceiling', () => {
  assert.deepEqual(pacingFor({ requestsPerMinute: 20 }, 0), { delayMs: 3_250, floorMs: 3_250 });
  assert.deepEqual(pacingFor({ requestsPerMinute: 20 }, 5_000), { delayMs: 5_000, floorMs: 3_250 });
  assert.deepEqual(pacingFor({}, 1_000), { delayMs: 1_000, floorMs: 0 });
});

test('the summary counts wrong answers apart from errors', () => {
  const summary = summarise([
    { id: 'l1', difficulty: 'light', pass: true, ms: 1 },
    { id: 'l2', difficulty: 'light', pass: false, ms: 1, reason: 'expected 43, got 44' },
    { id: 'l3', difficulty: 'light', pass: false, ms: 1, reason: 'status 429' },
  ]);
  assert.equal(summary.wrong, 1);
  assert.equal(summary.errors, 1);
  assert.equal(summary.passed, 1);
});

test('every task has a prompt and a check the runner knows how to run', () => {
  for (const task of set.tasks) {
    assert.ok(task.prompt.length > 0, task.id);
    assert.ok(['equals', 'regex', 'words', 'code'].includes(task.check.type), task.id);
    assert.ok(task.check.value.length > 0, task.id);
  }
});

test('the hard tier includes code tasks with a machine check', () => {
  const code = set.tasks.filter((task) => task.kind === 'code');
  assert.ok(code.length >= 4);
  for (const task of code) {
    assert.equal(task.difficulty, 'hard', task.id);
    assert.equal(task.check.type, 'code', task.id);
  }
});

test('a right answer passes and a wrong one fails with a reason', async () => {
  assert.equal(await checkAnswer(byId('l2'), '43'), undefined);
  assert.match((await checkAnswer(byId('l2'), '44')) ?? '', /expected 43, got 44/);
});

test('equals ignores case, wrapping quotes and a trailing full stop', async () => {
  assert.equal(await checkAnswer(byId('l3'), ' "Paris". '), undefined);
  assert.equal(await checkAnswer(byId('l7'), 'صباح الخير'), undefined);
  assert.notEqual(await checkAnswer(byId('l7'), 'good morning'), undefined);
});

test('equals ignores the spaces a model puts around a comma', async () => {
  assert.equal(await checkAnswer(byId('s7'), '1, 2, 5, 9'), undefined);
  assert.notEqual(await checkAnswer(byId('s7'), '1, 2, 5, 10'), undefined);
});

test('s1 accepts both correct sets of primary colours', async () => {
  assert.equal(await checkAnswer(byId('s1'), 'red, green, blue'), undefined);
  assert.equal(await checkAnswer(byId('s1'), 'red, yellow, blue'), undefined);
  assert.notEqual(await checkAnswer(byId('s1'), 'red, yellow, green'), undefined);
  assert.match(byId('s1').note ?? '', /Two answers are correct/);
});

test('the word-count check counts the answer, not the prompt', async () => {
  assert.equal(await checkAnswer(byId('s4'), 'The fox jumps over dog'), undefined);
  assert.match((await checkAnswer(byId('s4'), 'The fox jumps')) ?? '', /expected 5 words, got 3/);
});

test('code checks run the answer and reject code that does not work', async () => {
  assert.equal(
    await checkAnswer(byId('h1'), '```js\nfunction add(a, b) { return a + b; }\n```'),
    undefined,
  );
  assert.match(
    (await checkAnswer(byId('h1'), '```js\nfunction add(a, b) { return a - b; }\n```')) ?? '',
    /the check returned false/,
  );
  assert.match((await checkAnswer(byId('h1'), 'no code here')) ?? '', /the code did not run/);
  assert.equal(
    await checkAnswer(byId('h1'), '```js\nfunction add(a, b) { return a + b; } // sums them\n```'),
    undefined,
    'an answer that ends in a line comment still runs',
  );
});

test('the summary counts a request that never answered apart from a wrong answer', () => {
  const summary = summarise([
    { id: 'l1', difficulty: 'light', pass: false, ms: 3, reason: 'status 429' },
    { id: 'l2', difficulty: 'light', pass: false, ms: 3, reason: 'expected 43, got 44' },
    { id: 'h1', difficulty: 'hard', pass: false, ms: 3, reason: 'request failed: timeout' },
  ]);
  assert.equal(summary.errors, 2);
  assert.equal(summary.total, 3);
});

test('the summary reports each tier and never invents a total', () => {
  const summary = summarise([
    { id: 'l1', difficulty: 'light', pass: true, ms: 1 },
    { id: 'l2', difficulty: 'light', pass: false, ms: 1, reason: 'expected 43, got 44' },
    { id: 'h1', difficulty: 'hard', pass: true, ms: 1 },
  ]);
  assert.deepEqual(summary, {
    passed: 2,
    total: 3,
    errors: 0,
    wrong: 1,
    light: { passed: 1, total: 2 },
    standard: { passed: 0, total: 0 },
    hard: { passed: 1, total: 1 },
  });
});
