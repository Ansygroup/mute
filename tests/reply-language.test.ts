import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationLanguage } from '../src/shared/conversation-style.ts';

// Measured 2026-12-09: an English question about a file got its answer in Arabic.
test('the latest message sets the reply language, even over an Arabic sample', () => {
  assert.match(conversationLanguage, /latest message wins/);
  assert.match(conversationLanguage, /English gets a reply in English/);
});
