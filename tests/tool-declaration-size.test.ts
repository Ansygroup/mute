import assert from 'node:assert/strict';
import test from 'node:test';
import { toolDefinitions } from '../src/runtime/tools.ts';

// Measured 2026-12-10 on b01520f67: the 23 definitions shipped 45,182 characters, of which the
// tool descriptions were 24,124 and the parameter schemas 19,834. The schemas are not touched
// here; the prose above them moves to mute_tool_search, which returns it on request.
const descriptionCap = 8_000;
const shippedCap = 28_000;

const definitions = Object.values(
  toolDefinitions as unknown as Record<
    string,
    { name: string; description?: string; parameters?: unknown }
  >,
);

const descriptionOf = (tool: { description?: string }) => (tool.description ?? '').trim();

const shipped = (tool: { name: string; description?: string; parameters?: unknown }) =>
  JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters })
    .length;

test('every tool still says what it is for', () => {
  for (const tool of definitions) {
    assert.ok(descriptionOf(tool).length > 40, `${tool.name} keeps a description`);
  }
});

test('the descriptions fit under their cap', () => {
  const total = definitions.reduce((sum, tool) => sum + descriptionOf(tool).length, 0);
  assert.ok(total < descriptionCap, `descriptions total ${total}, cap ${descriptionCap}`);
});

test('what one request ships stays under its cap', () => {
  const total = definitions.reduce((sum, tool) => sum + shipped(tool), 0);
  assert.ok(total < shippedCap, `shipped total ${total}, cap ${shippedCap}`);
});

// Two tools that look alike are worse than one tool: the description has to carry the difference,
// not just the topic. Each pair names the words that do that work, and the pair may not converge.
const pairs: Array<{ pair: [string, string]; words: [string[], string[]] }> = [
  { pair: ['task', 'send_message'], words: [['background', 'saved work'], ['chat', 'message']] },
  { pair: ['computer', 'browser'], words: [['screen'], ['page', 'site']] },
  { pair: ['mute', 'task'], words: [['workspace', 'files'], ['background', 'saved work']] },
];

const byName = (name: string) => {
  const tool = definitions.find((entry) => entry.name === name);
  assert.ok(tool, `${name} is declared`);
  return tool;
};

test('the tools that get confused say how they differ', () => {
  for (const { pair, words } of pairs) {
    const [left, right] = pair;
    const leftText = descriptionOf(byName(left)).toLowerCase();
    const rightText = descriptionOf(byName(right)).toLowerCase();
    for (const word of words[0])
      assert.ok(leftText.includes(word), `${left} says "${word}" so it is not ${right}`);
    for (const word of words[1])
      assert.ok(rightText.includes(word), `${right} says "${word}" so it is not ${left}`);
    const tokens = (text: string) => new Set(text.split(/[^a-z]+/).filter(Boolean));
    const leftTokens = tokens(leftText);
    const rightTokens = tokens(rightText);
    const shared = [...leftTokens].filter((token) => rightTokens.has(token)).length;
    const overlap = shared / Math.min(leftTokens.size, rightTokens.size);
    assert.ok(overlap < 0.6, `${left} and ${right} share ${Math.round(overlap * 100)}% of words`);
  }
});
