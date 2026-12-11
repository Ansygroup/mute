import assert from 'node:assert/strict';
import test from 'node:test';
import { addTurnUsage, turnUsage, withinTurnUsage } from '../src/server/turn-usage.ts';

test('the usage of every request in a turn is added up', () => {
  const tokens = withinTurnUsage(() => {
    addTurnUsage({ prompt_tokens: 1_200, completion_tokens: 300 });
    addTurnUsage({ prompt_tokens: 800, completion_tokens: 200 });
    return turnUsage();
  });
  assert.deepEqual(tokens, { prompt: 2_000, completion: 500 });
});

test('a response with no usage adds nothing, and a turn with none reports unknown rather than zero', () => {
  const none = withinTurnUsage(() => {
    addTurnUsage(undefined);
    addTurnUsage({});
    return turnUsage();
  });
  assert.equal(none, undefined);
});

test('a response that reports only one side still counts that side', () => {
  const tokens = withinTurnUsage(() => {
    addTurnUsage({ prompt_tokens: 640 });
    return turnUsage();
  });
  assert.deepEqual(tokens, { prompt: 640, completion: 0 });
});

test('usage recorded outside a turn belongs to no turn', () => {
  addTurnUsage({ prompt_tokens: 999, completion_tokens: 1 });
  assert.equal(turnUsage(), undefined);
});

test('two turns do not share a total', () => {
  const first = withinTurnUsage(() => {
    addTurnUsage({ prompt_tokens: 10, completion_tokens: 5 });
    return turnUsage();
  });
  const second = withinTurnUsage(() => {
    addTurnUsage({ prompt_tokens: 7, completion_tokens: 3 });
    return turnUsage();
  });
  assert.deepEqual(first, { prompt: 10, completion: 5 });
  assert.deepEqual(second, { prompt: 7, completion: 3 });
});
