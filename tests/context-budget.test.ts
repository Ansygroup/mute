import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateConversationTokens, fitConversation } from '../src/providers/pi/compression.ts';
import { freeTierPromptTokens } from '../src/shared/free-tier.ts';

type Message = { role: string; content: string };

const message = (role: string, characters: number): Message => ({
  role,
  content: 'x'.repeat(characters),
});
const estimate = (message: Message) => Math.ceil(message.content.length / 4);

test('a conversation inside the budget is sent unchanged', () => {
  const messages = [message('user', 400), message('assistant', 400)];
  const fit = fitConversation(messages, 1500, estimate);
  assert.deepEqual(fit.messages, messages);
  assert.equal(fit.dropped, 0);
  assert.equal(fit.fits, true);
});

test('a large conversation is cut from the oldest until the request fits', () => {
  const messages = [
    message('user', 4000),
    message('assistant', 4000),
    message('user', 4000),
    message('assistant', 4000),
    message('user', 400),
  ];
  const fit = fitConversation(messages, 1500, estimate);
  assert.ok(fit.before > 1500);
  assert.ok(fit.after <= 1500, `sent ${fit.after} tokens`);
  assert.equal(fit.fits, true);
  assert.ok(fit.dropped > 0);
  assert.equal(fit.messages.at(-1), messages.at(-1));
  assert.equal(fit.messages.length + fit.dropped, messages.length);
});

test('the last message stays even when it alone is larger than the budget', () => {
  const messages = [message('user', 400), message('user', 8000)];
  const fit = fitConversation(messages, 1000, estimate);
  assert.equal(fit.messages.length, 1);
  assert.equal(fit.messages[0], messages[1]);
  assert.equal(fit.fits, false);
});

test('the free tier carries a request budget and a paid provider does not', () => {
  assert.equal(freeTierPromptTokens('groq'), 6_500);
  assert.equal(freeTierPromptTokens('google'), undefined);
  assert.equal(freeTierPromptTokens('openai'), undefined);
});

test('the estimate counts Arabic at its real rate, not at four characters a token', () => {
  const arabic = { role: 'user', content: 'محادثة '.repeat(1200) };
  const characters = JSON.stringify(arabic).length;
  const estimate = estimateConversationTokens(arabic);
  assert.ok(estimate > Math.ceil(characters / 3), `estimated ${estimate} tokens`);
  assert.ok(estimate <= Math.ceil(characters / 2.2), `estimated ${estimate} tokens`);
});

test('a conversation Groq would refuse is trimmed when the estimate is honest', () => {
  const long = (content: string) => ({ role: 'user', content });
  const messages = [long('محادثة '.repeat(1200)), long('محادثة '.repeat(1200)), long('كمّل.')];
  const fit = fitConversation(messages, 6_500, estimateConversationTokens);
  assert.ok(fit.before > 6_500);
  assert.ok(fit.after <= 6_500);
  assert.ok(fit.dropped > 0);
  assert.equal(fit.messages.at(-1), messages.at(-1));
});

test('the tool definitions count against the same ceiling as the messages', () => {
  const messages = [message('user', 2000), message('user', 2000), message('user', 400)];
  const alone = fitConversation(messages, 1500, estimate);
  assert.equal(alone.dropped, 0, 'the messages alone fit the ceiling');
  const tools = [{ name: 'bash', description: 'x'.repeat(2000), parameters: {} }];
  const withTools = fitConversation(messages, 1500, estimate, tools);
  assert.ok(withTools.tools > 0, `tools cost ${withTools.tools}`);
  assert.ok(withTools.dropped > 0, 'the tools push the oldest message out');
  assert.ok(withTools.total <= 1500, `sent ${withTools.total} tokens`);
  assert.equal(withTools.messages.at(-1), messages.at(-1));
});

test('many tools and long messages still leave a request the provider accepts', () => {
  const tools = Array.from({ length: 4 }, (_, index) => ({
    name: `tool_${index}`,
    description: 'd'.repeat(1500),
    parameters: { type: 'object' },
  }));
  const messages = [message('user', 8000), message('user', 8000), message('user', 200)];
  const fit = fitConversation(messages, 6_500, estimateConversationTokens, tools);
  assert.ok(fit.dropped > 0, 'the oldest message goes');
  assert.ok(fit.messages.length >= 2, `kept only ${fit.messages.length}`);
  assert.equal(fit.messages.at(-1), messages.at(-1));
  assert.ok(fit.total <= 6_500, `sent ${fit.total} tokens`);
  assert.equal(fit.fits, true);
});
