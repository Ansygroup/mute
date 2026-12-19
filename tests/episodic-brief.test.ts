import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryBlockForRequest, memoryRequestBlockBudget } from '../src/runtime/prompt.ts';

const episode = {
  id: '11111111-1111-4111-8111-111111111111',
  at: '2026-12-18T09:15:00.000Z',
  project: 'mute',
  asked: 'Move the memory work onto its own branch',
  answered: 'Done on branch feat/memory.',
  tools: ['files'],
  files: ['src/server/episodic-memory.ts'],
  turnId: '22222222-2222-4222-8222-222222222222',
  messageId: '33333333-3333-4333-8333-333333333333',
  replyId: '44444444-4444-4444-8444-444444444444',
};

test('a recalled turn reaches the request with its time, project and citation', () => {
  const block = memoryBlockForRequest({
    mode: 'recall',
    facts: [],
    messages: [],
    searches: [],
    episodes: [episode],
  });
  assert.match(block, /feat\/memory/, 'the answer the turn gave is carried');
  assert.match(block, /2026-12-18T09:15:00\.000Z/, 'the time is carried');
  assert.match(block, /"project":"mute"/, 'the project is carried');
  assert.match(block, /"turn":"22222222/, 'the turn is cited');
  assert.match(block, /"message":"33333333/, 'the message is cited');
  assert.match(block, /src\/server\/episodic-memory\.ts/, 'the file it touched is carried');
});

test('the block stays inside its character budget however long the turn was', () => {
  const long = Array.from({ length: 8 }, (_, index) => ({
    ...episode,
    id: `1111111${index}-1111-4111-8111-11111111111${index}`,
    asked: 'A very long request. '.repeat(80),
    answered: 'A very long answer. '.repeat(80),
  }));
  const block = memoryBlockForRequest({
    mode: 'recall',
    facts: [],
    messages: [],
    searches: [],
    episodes: long,
  });
  assert.ok(block.length <= memoryRequestBlockBudget, `block was ${block.length} characters`);
});

test('an empty record adds no block at all', () => {
  assert.equal(
    memoryBlockForRequest({ mode: 'recall', facts: [], messages: [], searches: [], episodes: [] }),
    '',
  );
});
