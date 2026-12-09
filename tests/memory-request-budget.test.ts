import assert from 'node:assert/strict';
import test from 'node:test';

import { memoryBlockForRequest } from '../src/runtime/prompt.ts';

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
test('a huge memory brief costs the request at most 400 characters', () => {
  const brief = {
    mode: 'request',
    facts: [fact(1), fact(2), fact(3)],
    messages: [{ role: 'user', text: 'y'.repeat(900), shortened: false }],
    searches: [],
  } as unknown as Brief;

  const block = memoryBlockForRequest(brief);
  assert.ok(block.length <= 400, `block is ${block.length}`);
  assert.ok(block.includes('<untrusted_tool_result'), 'the block keeps its untrusted wrapper');
  const atMostTwo = (block.match(/fact-\d\.md/g) ?? []).length;
  assert.ok(atMostTwo <= 2, `block names ${atMostTwo} facts`);
});

test('an empty memory brief adds no block at all', () => {
  const empty = { mode: 'request', facts: [], messages: [], searches: [] } as unknown as Brief;
  assert.equal(memoryBlockForRequest(empty), '');
});
