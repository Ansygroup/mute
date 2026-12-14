import assert from 'node:assert/strict';
import test from 'node:test';

import { memoryBlockForRequest, memoryItemTextCap, memoryMaxItems } from '../src/runtime/prompt.ts';

type Brief = Parameters<typeof memoryBlockForRequest>[0];

const fact = (index: number, size = 900) => ({
  path: `/memory/knowledge/facts/fact-${index}.md`,
  text: 'x'.repeat(size),
  status: 'stated',
  fact: `fact ${index}`,
  sources: [{ id: `m${index}`, at: '2026-12-09T00:00:00Z' }],
});

/**
 * Measured 2026-12-09 on a live app turn: `memoryForThisRequest` was 1,587 of that turn's 2,330
 * characters, 68% of the whole turn message, and it is injected on every turn.
 */
test('a huge memory brief costs the request at most 1,500 characters and names up to eight facts', () => {
  const brief = {
    mode: 'request',
    facts: Array.from({ length: 8 }, (_, index) => fact(index + 1)),
    messages: [{ role: 'user', text: 'y'.repeat(900), shortened: false }],
    searches: [],
  } as unknown as Brief;

  const block = memoryBlockForRequest(brief);
  assert.ok(block.length <= 1_500, `block is ${block.length}`);
  assert.ok(block.includes('<untrusted_tool_result'), 'the block keeps its untrusted wrapper');
  const named = (block.match(/fact-\d\.md/g) ?? []).length;
  assert.equal(memoryMaxItems, 8);
  assert.ok(named <= memoryMaxItems, `block names ${named} facts`);
});

test('a long item is shortened with a visible marker instead of dropped', () => {
  const brief = {
    mode: 'request',
    facts: [fact(1)],
    messages: [],
    searches: [],
  } as unknown as Brief;

  const block = memoryBlockForRequest(brief);
  const payload = JSON.parse(block.slice(block.indexOf('{'), block.lastIndexOf('}') + 1)) as {
    facts: Array<{ text: string }>;
  };
  assert.equal(payload.facts[0].text.length, memoryItemTextCap);
  assert.ok(payload.facts[0].text.endsWith('…'), 'the marker shows the text was cut');
});

test('an empty memory brief adds no block at all', () => {
  const empty = { mode: 'request', facts: [], messages: [], searches: [] } as unknown as Brief;
  assert.equal(memoryBlockForRequest(empty), '');
});
