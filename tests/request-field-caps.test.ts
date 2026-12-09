import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PREVIOUS_FAILURE_CHARS,
  previousFailureForRequest,
  relatedConversationForRequest,
  relatedConversationItemChars,
  relatedConversationItems,
} from '../src/runtime/prompt.ts';

/**
 * Measured 2026-12-09 on a stored request from session c6e0f64c: `previousFailure` was 734
 * characters and `relatedConversation` 459, both larger than the memory block they travel beside.
 */
test('a previous failure carries the error and one stack line, under 300 characters', () => {
  const stack = Array.from(
    { length: 30 },
    (_, index) => `    at frame${index} (file${index}.ts:1:1)`,
  );
  const error = ['Error: the provider returned 500', ...stack].join('\n');
  const block = previousFailureForRequest(error);
  const text = block.slice(block.indexOf('>') + 1, block.lastIndexOf('<'));
  assert.ok(text.length <= PREVIOUS_FAILURE_CHARS, `${text.length} characters`);
  assert.ok(text.includes('Error: the provider returned 500'), 'the error stays');
  assert.ok(text.includes('frame0'), 'the first stack line stays');
  assert.equal(text.includes('frame1'), false, 'later stack lines are dropped');
});

test('related conversation carries three items of 120 characters', () => {
  const messages = Array.from({ length: 6 }, (_, index) => ({
    id: `0000000${index}-0000-4000-8000-000000000000`,
    role: 'user' as const,
    text: `${index} `.padEnd(500, 'x'),
    shortened: false,
    createdAt: '2026-12-09T00:00:00.000Z',
  }));
  const kept = relatedConversationForRequest(messages);
  assert.equal(kept.length, relatedConversationItems);
  for (const message of kept) {
    assert.ok(message.text.length <= relatedConversationItemChars, `${message.text.length}`);
    assert.ok(message.text.endsWith('…'), 'a cut message shows the marker');
    assert.equal(message.shortened, true);
  }
});
