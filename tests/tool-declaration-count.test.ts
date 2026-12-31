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

// Measured 2026-12-10 on groq: the count cap hid mute_tool_search, the prompt still named it,
// And the provider rejected the turn with "attempted to call tool 'mute_tool_search' which was
// Not in request.tools". The search is the way back to every hidden tool, so it keeps a slot.
// The keep set here is the product's free-tier one, not the whole catalogue: everything the
// product keeps is exempt from the cap now, so a fixture that marked every tool kept would
// assert nothing about the cap.
test('the search keeps a slot when the count cap is spent', () => {
  const tools = [
    { name: 'mute_tool_search' },
    ...Array.from({ length: 8 }, (_, index) => ({ name: `tool_${index}` })),
  ];
  const hidden = declarationsOverBudget(tools, new Set(['mute_tool_search']), 4_000, {
    countCap: 6,
    preferred: new Set(['mute_tool_search']),
  });
  assert.ok(!hidden.includes('mute_tool_search'));
  assert.equal(hidden.length, 3);
});

/*
 * The free-tier keep set is seven names against a count cap of six, and the cap trimmed the
 * keep set: the entry that lost was send_message, the tool a reply goes through. The keep set
 * is what the product says a first conversation needs, so the cap may bound only what sits
 * beyond it. Loaded tools are added to the keep set by the caller, which is why the loaded
 * cases lose more: every loaded tool is preferred ahead of the keep set as well.
 */
const freeTierKeep = new Set([
  'mute_tool_search',
  'send_message',
  'read',
  'write',
  'edit',
  'bash',
  'workspace_read',
]);
// The declared order the provider builds: the sandbox tools, then the search, then the rest of
// the catalogue with send_message in it.
const freeTierDeclared = [
  ...['read', 'write', 'edit', 'bash', 'workspace_read'].map((name) => ({ name })),
  { name: 'mute_tool_search' },
  { name: 'apps' },
  { name: 'send_message' },
  ...Array.from({ length: 12 }, (_, index) => ({ name: `tool_${index}` })),
];

const cappedFreeTierTurn = (loaded: readonly string[]) => {
  const keep = new Set([...freeTierKeep, ...loaded]);
  const hidden = declarationsOverBudget(freeTierDeclared, keep, 4_000, {
    countCap: 6,
    preferred: new Set([...loaded, 'mute_tool_search']),
  });
  return { hidden, keep };
};

test('the count cap does not hide a keep tool when nothing is loaded', () => {
  const { hidden, keep } = cappedFreeTierTurn([]);
  assert.deepEqual(
    hidden.filter((name) => keep.has(name)),
    [],
  );
  assert.ok(!hidden.includes('send_message'), 'send_message stays declared');
});

test('the count cap does not hide a keep tool with one tool loaded', () => {
  const { hidden, keep } = cappedFreeTierTurn(['tool_0']);
  assert.deepEqual(
    hidden.filter((name) => keep.has(name)),
    [],
  );
  assert.ok(!hidden.includes('send_message'), 'send_message stays declared');
});

test('the count cap does not hide a keep tool with two tools loaded', () => {
  const { hidden, keep } = cappedFreeTierTurn(['tool_0', 'tool_1']);
  assert.deepEqual(
    hidden.filter((name) => keep.has(name)),
    [],
  );
  assert.ok(!hidden.includes('send_message'), 'send_message stays declared');
});
