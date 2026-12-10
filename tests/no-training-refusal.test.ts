import assert from 'node:assert/strict';
import test from 'node:test';
import { hasFileContent, providerDecision } from '../src/shared/no-training.ts';

const google = 'https://generativelanguage.googleapis.com/v1beta';
const groq = 'https://api.groq.com/openai/v1';

const shellCat = {
  role: 'toolResult',
  toolName: 'bash',
  content: [{ type: 'text', text: '-----BEGIN KEY-----' }],
};
const memoryResult = {
  role: 'toolResult',
  toolName: 'project_memory',
  content: [{ type: 'text', text: 'office number 0223456789' }],
};
const calendarResult = {
  role: 'toolResult',
  toolName: 'calendar',
  content: [{ type: 'text', text: 'a meeting at 9' }],
};
const anonymousResult = { role: 'toolResult', content: [{ type: 'text', text: 'x' }] };
const typed = { role: 'user', content: [{ type: 'text', text: 'اكتبلي رسالة قصيرة' }] };

test('a shell result that printed a file counts as the owner files', () => {
  assert.equal(hasFileContent([typed, shellCat]), true);
  assert.equal(providerDecision(google, [typed, shellCat]).allowed, false);
});

test('a memory or calendar result is plain content, not a file', () => {
  assert.equal(hasFileContent([typed, memoryResult]), false);
  assert.equal(hasFileContent([typed, calendarResult]), false);
  assert.equal(providerDecision(google, [typed, memoryResult]).allowed, true);
  assert.equal(providerDecision(google, [typed, calendarResult]).allowed, true);
});

test('a tool result with no tool name fails closed', () => {
  assert.equal(hasFileContent([typed, anonymousResult]), true);
  assert.equal(providerDecision(google, [typed, anonymousResult]).allowed, false);
});

test('a provider that does not train is allowed the same content', () => {
  assert.equal(providerDecision(groq, [typed, shellCat]).allowed, true);
});

test('an attached image still counts as the owner files', () => {
  const withImage = { role: 'user', content: [{ type: 'image' }, { type: 'text', text: 'look' }] };
  assert.equal(providerDecision(google, [withImage]).allowed, false);
});

// Measured 2026-12-10: the settings page recorded the owner's answer (PUT /api/models/training-ack
// Answered 200 with "7872031c-…:gemini-2.5-flash") and the gate still refused the turn, because
// It never read the answer. An acknowledgement that reaches the gate is the owner's decision.
test('the owner acknowledgement lets a training provider answer', () => {
  assert.equal(providerDecision(google, [typed, shellCat]).allowed, false);
  assert.equal(providerDecision(google, [typed, shellCat], true).allowed, true);
  assert.equal(providerDecision(google, [typed], true).allowed, true);
  assert.equal(providerDecision(groq, [typed, shellCat], false).allowed, true);
});
