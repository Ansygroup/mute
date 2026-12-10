import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRequest } from '../src/server/request-log.ts';

const call = (id: string, args = '{"path":"known.docx"}') => ({
  id,
  type: 'function',
  function: { name: 'read', arguments: args },
});

type Message = {
  role?: string;
  content?: string;
  tool_calls?: Array<{ id: string; function?: { name?: string; arguments?: string } }>;
  tool_call_id?: string;
};

const body = (messages: unknown[]) => JSON.stringify({ messages });

test('the same tool call with the same result is sent once, not twice', () => {
  const messages = [
    { role: 'system', content: 's' },
    { role: 'assistant', content: '', tool_calls: [call('c1')] },
    { role: 'tool', tool_call_id: 'c1', content: 'Loaded 8 tools.' },
    { role: 'assistant', content: '', tool_calls: [call('c2')] },
    { role: 'tool', tool_call_id: 'c2', content: 'Loaded 8 tools.' },
    { role: 'user', content: 'answer now' },
  ];
  const fitted = fitRequest(body(messages), 16_000);
  const sent = JSON.parse(fitted.body).messages as Message[];
  assert.equal(sent.filter((message) => message.role === 'tool').length, 1);
  assert.equal(fitted.deduped, 1);
});

test('the same tool with a different result is kept, because it is new information', () => {
  const messages = [
    { role: 'system', content: 's' },
    { role: 'assistant', content: '', tool_calls: [call('c1')] },
    { role: 'tool', tool_call_id: 'c1', content: 'first result' },
    { role: 'assistant', content: '', tool_calls: [call('c2')] },
    { role: 'tool', tool_call_id: 'c2', content: 'second result' },
    { role: 'user', content: 'answer now' },
  ];
  const fitted = fitRequest(body(messages), 16_000);
  const sent = JSON.parse(fitted.body).messages as Message[];
  assert.equal(sent.filter((message) => message.role === 'tool').length, 2);
  assert.equal(fitted.deduped, 0);
});

test('a repeated pair never leaves a call without its result', () => {
  const messages = [
    { role: 'system', content: 's' },
    { role: 'assistant', content: '', tool_calls: [call('c1')] },
    { role: 'tool', tool_call_id: 'c1', content: 'same' },
    { role: 'assistant', content: '', tool_calls: [call('c2')] },
    { role: 'tool', tool_call_id: 'c2', content: 'same' },
    { role: 'user', content: 'answer now' },
  ];
  const sent = JSON.parse(fitRequest(body(messages), 16_000).body).messages as Message[];
  const called = new Set<string>();
  for (const message of sent) for (const entry of message.tool_calls ?? []) called.add(entry.id);
  for (const message of sent)
    if (message.role === 'tool') assert.ok(called.has(message.tool_call_id ?? ''));
});
