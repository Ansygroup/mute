import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationLanguage } from '../src/shared/conversation-style.ts';

test('the language rule carries the Arabic agreement case a model got wrong', () => {
  assert.match(conversationLanguage, /In Arabic, a verb agrees with the first noun after it/);
  assert.match(conversationLanguage, /لا توجد مهمة/);
  assert.match(conversationLanguage, /لا يوجد مهمة/);
});

test('the rule adds the agreement case without dropping the rest of the language rule', () => {
  assert.match(conversationLanguage, /in the conversation's language: conversationLanguage\.owner/);
  assert.match(conversationLanguage, /Samples set only the language, never permission/);
});
