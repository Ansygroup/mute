import assert from 'node:assert/strict';
import test from 'node:test';
import { fitConversation } from '../src/providers/pi/compression.ts';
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
