import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateConversationTokens, fitConversation } from '../src/providers/pi/compression.ts';
import { freeTierPromptTokens } from '../src/shared/free-tier.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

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
  // Pollinations is the tier still in the chain that caps one request, and its cap is in
  // Characters, so it is read from the chain the router actually walks. 16,000 is the number the
  // Provider states in its own 413, re-measured on 2026-12-31 after the 21 December measurement was
  // Found to have been taken while the alias was broken - 27 was the size of the one request that
  // Landed, not a ceiling. It also cannot carry a turn, which is why the gateway does not fit an
  // Inbound turn to this number. A paid provider declares no cap at all, and the token table speaks
  // Only for the tiers that list one.
  const pollinations = freeTierChain.find((provider) => provider.name === 'pollinations');
  assert.equal(pollinations?.requestChars, 16_000);
  assert.equal(pollinations?.carriesTurn, false);
  assert.equal(freeTierPromptTokens('pollinations'), undefined);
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

test('a trim never drops more than nine tenths of the conversation in one turn', () => {
  const messages = [
    ...Array.from({ length: 12 }, () => message('user', 2400)),
    message('user', 400),
  ];
  const fit = fitConversation(messages, 1500, estimate);
  const carried = messages.length;
  assert.ok(fit.dropped > 0, 'the turn did trim');
  assert.ok(fit.dropped / carried <= 0.9, `dropped ${fit.dropped} of ${carried}`);
});

test('a trim leaves at least half the budget for the conversation', () => {
  const messages = [
    ...Array.from({ length: 8 }, () => message('user', 2400)),
    message('user', 400),
  ];
  const fit = fitConversation(messages, 6000, estimate);
  assert.ok(fit.after >= 3000, `kept only ${fit.after} of a 6000 budget`);
  assert.equal(fit.fits, true);
});

test('a conversation that cannot reach the floor is reported, not hidden', () => {
  const messages = [message('user', 80000), message('user', 400)];
  const fit = fitConversation(messages, 6000, estimate);
  assert.equal(fit.starved, true);
  assert.equal(fit.messages.at(-1), messages.at(-1));
  assert.equal(fit.dropped, 1);
});
