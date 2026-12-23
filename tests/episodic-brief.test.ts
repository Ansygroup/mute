import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactMemory,
  memoryBlockForRequest,
  memoryRequestBlockBudget,
} from '../src/runtime/prompt.ts';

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

test('an episode that touched no file survives the block being trimmed', () => {
  const bare = { ...episode, files: [] as string[], tools: [] };
  const first = memoryBlockForRequest({
    mode: 'recall',
    facts: [],
    messages: [],
    searches: [],
    episodes: [bare],
  });
  assert.match(first, /feat\/memory/);
  // The second pass is the one that broke every turn: the cap omits an empty `files` key, and
  // The next reader has to survive that.
  // The trim only runs when the brief is over budget, and that is the path that broke every
  // Turn: enough episodes to force `memoryForPrompt` to rebuild the payload item by item.
  const many = Array.from({ length: 12 }, (_, index) => ({
    ...bare,
    id: `1111111${index}-1111-4111-8111-11111111111${index}`,
    asked: 'A long request about the memory work. '.repeat(6),
    answered: 'A long answer about branch feat/memory. '.repeat(6),
  }));
  const second = memoryBlockForRequest({
    mode: 'recall',
    facts: [],
    messages: [],
    searches: [],
    episodes: many,
  });
  assert.match(second, /feat\/memory/);
});

test('a compacted brief can be read again without losing its episodes', () => {
  // A background turn compacts the brief first (1,024 characters), which drops the `files` key
  // When a turn touched nothing, and then the block is built from that compacted payload.
  const many = Array.from({ length: 12 }, (_, index) => ({
    ...episode,
    id: `1111111${index}-1111-4111-8111-11111111111${index}`,
    asked: 'A long request about the memory work. '.repeat(6),
    answered: 'A long answer about branch feat/memory. '.repeat(6),
    files: [] as string[],
  }));
  const compacted = compactMemory({
    mode: 'recall',
    facts: [],
    messages: [],
    searches: [],
    episodes: many,
  });
  const block = memoryBlockForRequest(compacted);
  assert.match(block, /feat\/memory/);
});
