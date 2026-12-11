import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkAnswer, summarise, type BenchTask } from '../scripts/model-bench.ts';

const set = JSON.parse(
  readFileSync(new URL('../bench/model-bench/tasks.json', import.meta.url), 'utf8'),
) as { version: string; tasks: BenchTask[] };

const byId = (id: string): BenchTask => {
  const found = set.tasks.find((task) => task.id === id);
  assert.ok(found, `task ${id} is in the set`);
  return found;
};

test('the task set has 24 tasks, eight at each difficulty', () => {
  assert.equal(set.tasks.length, 24);
  for (const difficulty of ['light', 'standard', 'hard'] as const) {
    assert.equal(set.tasks.filter((task) => task.difficulty === difficulty).length, 8, difficulty);
  }
  assert.equal(new Set(set.tasks.map((task) => task.id)).size, 24);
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
    light: { passed: 1, total: 2 },
    standard: { passed: 0, total: 0 },
    hard: { passed: 1, total: 1 },
  });
});
