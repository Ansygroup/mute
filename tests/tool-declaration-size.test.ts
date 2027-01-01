import assert from 'node:assert/strict';
import test from 'node:test';
import { toolDefinitions, toolGuidance } from '../src/runtime/tools.ts';
import {
  briefDeclaration,
  compactDeclaration,
  detailMarker,
  withDetail,
  withoutDetail,
} from '../src/shared/tool-declaration.ts';
import { requestTool } from '../src/providers/pi/index.ts';

// Measured 2026-12-10 on b01520f67: the 23 definitions shipped 45,182 characters, of which the tool descriptions were 24,124 and the parameter schemas 19,834. The schemas are not touched here; the prose above them moves to mute_tool_search, which returns it on request.
const descriptionCap = 8_000;
// Raised from 28,000 on 2027-01-01 for one new tool: `parts` ships 979 characters, and it is the
// tool that runs one task's independent parts at the same time, so it cannot be folded into a
// declaration that already exists. Measured at 28,967 shipped with it; the cap stays close above
// the measurement rather than being rounded up generously.
const shippedCap = 29_000;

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
  // The message names the largest declarations, because a failure that only says how many bytes
  // are over sends the next person hunting, and the shortest way to find room is often to delete a
  // sentence somebody needed. Naming them makes the first move a decision rather than a guess.
  const largest = definitions
    .map((tool) => ({ name: tool.name, size: shipped(tool) }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 5)
    .map((tool) => `${tool.name} ${tool.size}`)
    .join(', ');
  assert.ok(
    total < shippedCap,
    `shipped total ${total}, cap ${shippedCap}, over by ${total - shippedCap}. Largest declarations: ${largest}. Cut duplicated words rather than raising the cap.`,
  );
});

// Two tools that look alike are worse than one tool: the description has to carry the difference, not just the topic. Each pair names the words that do that work, and the pair may not converge.
const pairs: Array<{ pair: [string, string]; words: [string[], string[]] }> = [
  {
    pair: ['task', 'send_message'],
    words: [['background', 'saved'], ['chat']],
  },
  { pair: ['computer', 'browser'], words: [['screen'], ['page', 'site']] },
  {
    pair: ['mute', 'task'],
    words: [
      ['schedules', 'settings'],
      ['background', 'saved'],
    ],
  },
];

// Words every description needs in order to work, so they say nothing about which tool this is.
const stopWords = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'use',
  'used',
  'using',
  'tool',
  'tools',
  'call',
  'calls',
  'return',
  'returns',
  'returned',
  'not',
  'when',
  'what',
  'which',
  'into',
  'from',
  'its',
  'their',
  'them',
  'then',
  'than',
  'you',
  'your',
  'one',
  'only',
  'also',
  'each',
  'any',
  'all',
  'out',
  'own',
  'can',
  'may',
  'must',
  'never',
  'before',
  'after',
  'same',
  'such',
  'more',
  'most',
  'other',
  'over',
  'under',
  'work',
  'works',
  'instead',
  'first',
  'next',
]);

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
    const tokens = (text: string) =>
      new Set(text.split(/[^a-z]+/).filter((token) => token.length > 2 && !stopWords.has(token)));
    const leftTokens = tokens(leftText);
    const rightTokens = tokens(rightText);
    const shared = [...leftTokens].filter((token) => rightTokens.has(token)).length;
    const overlap = shared / Math.min(leftTokens.size, rightTokens.size);
    assert.ok(overlap < 0.6, `${left} and ${right} share ${Math.round(overlap * 100)}% of words`);
  }
});

// The prose a declaration gives up is not thrown away: the search index reads it, the request never carries it, and the mute tool hands it back in full.
test('the guidance behind a declaration still reaches the search index', () => {
  const task = byName('task');
  const guidance = toolGuidance('task');
  assert.ok(guidance && guidance.length > 500, 'task keeps its guidance');
  const sentence = guidance.split('. ').find((part) => part.length > 60);
  assert.ok(sentence, 'the guidance has a sentence to look for');
  const indexed = withDetail(task).description ?? '';
  assert.ok(indexed.includes(sentence.trim()), 'the search index reads the guidance');
  assert.ok(indexed.startsWith(descriptionOf(task)), 'the declaration comes first');
});

test('the request ships the declaration without that guidance', () => {
  const task = byName('task');
  const guidance = toolGuidance('task') ?? '';
  const sentence = guidance.split('. ').find((part) => part.length > 60) ?? '';
  const shippedTool = withoutDetail(withDetail(task));
  assert.equal(shippedTool.description, task.description);
  assert.ok(!(shippedTool.description ?? '').includes(sentence.trim()));
  assert.equal((shippedTool as { detail?: string }).detail, undefined);
});

test('the mute tool returns the full guidance for a named tool', () => {
  assert.equal(toolGuidance('task'), toolGuidance('task'));
  assert.ok((toolGuidance('task') ?? '').length > descriptionOf(byName('task')).length * 2);
  assert.equal(toolGuidance('no_such_tool'), undefined);
});

// One rule, every path: a tool that reaches a provider is a declaration, never the guidance.
test('no delivery path carries the guidance to a provider', () => {
  const shipped: Array<[string, Record<string, unknown>]> = [];
  for (const tool of definitions) {
    const guided = { ...tool, detail: toolGuidance(tool.name) };
    const indexed = withDetail(guided);
    shipped.push(['declared', requestTool(guided) as Record<string, unknown>]);
    shipped.push(['loaded', requestTool(indexed) as Record<string, unknown>]);
    shipped.push(['compact', briefDeclaration(guided) as Record<string, unknown>]);
    shipped.push(['compacted', compactDeclaration(indexed) as Record<string, unknown>]);
  }
  for (const [path, tool] of shipped) {
    assert.equal(tool.detail, undefined, `${path} drops the detail key`);
    const description = String(tool.description ?? '');
    assert.ok(!description.includes(detailMarker), `${path} ships no guidance: ${description}`);
    assert.ok(
      JSON.stringify(tool).length <= JSON.stringify(withoutDetail(tool)).length + 200,
      `${path} stays at its declaration size`,
    );
  }
});

test('a loaded tool costs what it cost before the guidance moved out', () => {
  const task = byName('task');
  const before = {
    ...task,
    description: `${task.description}${detailMarker}${toolGuidance('task')}`,
  };
  const loaded = requestTool(before);
  assert.equal(JSON.stringify(loaded).length, JSON.stringify(requestTool(task)).length);
  assert.ok(JSON.stringify(loaded).length < JSON.stringify(before).length);
});
