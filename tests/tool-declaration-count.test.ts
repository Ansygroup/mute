import assert from 'node:assert/strict';
import test from 'node:test';
import { declarationsOverBudget } from '../src/shared/tool-declaration.ts';

const declared = Array.from({ length: 9 }, (_, index) => ({ name: `tool_${index}` }));
const core = new Set(['tool_0', 'tool_1', 'tool_2']);
const loaded = new Set(['tool_6', 'tool_7', 'tool_8']);

// Measured 2026-12-09: nine declarations at 2,944 characters put one free-tier request at
// 16,391 characters, 391 over the provider's ceiling.
test('a turn that is short of room declares at most six tools', () => {
  const hidden = declarationsOverBudget(declared, new Set([...core, ...loaded]), 4_000, {
    countCap: 6,
    preferred: loaded,
  });
  assert.equal(hidden.length, 3);
  for (const name of loaded) assert.ok(!hidden.includes(name), `${name} stays declared`);
});

test('a turn with room declares every tool it has', () => {
  const hidden = declarationsOverBudget(declared, new Set([...core, ...loaded]), 4_000);
  assert.deepEqual(hidden, []);
});

test('the cap hides the tools the model did not ask for first', () => {
  const hidden = declarationsOverBudget(declared, new Set([...core, ...loaded]), 4_000, {
    countCap: 6,
    preferred: new Set(['tool_8']),
  });
  assert.ok(!hidden.includes('tool_8'));
  assert.equal(hidden.length, 3);
});
