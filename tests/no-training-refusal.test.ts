import assert from 'node:assert/strict';
import test from 'node:test';
import { hasFileContent, providerDecision } from '../src/shared/no-training.ts';

const google = 'https://generativelanguage.googleapis.com/v1beta';
const groq = 'https://api.groq.com/openai/v1';
const nvidia = 'https://integrate.api.nvidia.com/v1';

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

// The trial terms, read 2026-12-10 at
// https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf:
// Section 3.3 collects "User Content and Generated Content to improve NVIDIA products and
// Services, including AI models", and 2.6(a) forbids sending confidential information at all.
test('NVIDIA trial terms let it improve its models with what it receives, so it is refused', () => {
  assert.equal(providerDecision(nvidia, [typed, shellCat]).allowed, false);
});
