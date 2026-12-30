import assert from 'node:assert/strict';
import test from 'node:test';
import { requestFit, requestSize, type FreeProvider } from '../src/server/free-tier/router.ts';

const groq: FreeProvider = {
  name: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'openai/gpt-oss-20b',
  trainingPolicy: 'no',
  requestsPerMinute: 30,
  tokensPerMinute: 8_000,
  tokensPerDay: 200_000,
};
const pollinations: FreeProvider = {
  name: 'pollinations',
  baseUrl: 'https://text.pollinations.ai/openai',
  model: 'openai-fast',
  trainingPolicy: 'unknown',
  requestChars: 16_000,
};
/* Sizes are message characters, because that is what every ceiling here describes. */
const sized = (chars: number) =>
  requestSize({ model: 'openai', messages: [{ role: 'user', content: 'x'.repeat(chars) }] });
const gemini: FreeProvider = {
  name: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  model: 'gemini-2.5-flash',
  trainingPolicy: 'yes',
};

test('a request bigger than the per-minute ceiling does not fit that provider', () => {
  // 44,000 characters, about 11,015 tokens: the request that died on a 413.
  const size = sized(44_060);
  assert.equal(size.tokens, 11_015);
  assert.match(String(requestFit(groq, size)), /11015 tokens/);
  assert.match(String(requestFit(groq, size)), /8000 per minute/);
});

test('a request over the character cap does not fit Pollinations', () => {
  const reason = requestFit(pollinations, sized(16_001));
  assert.match(String(reason), /16001 characters/);
  assert.match(String(reason), /16000/);
});

test('a small request fits both', () => {
  const size = sized(2_000);
  assert.equal(requestFit(groq, size), undefined);
  assert.equal(requestFit(pollinations, size), undefined);
});

test('a provider that publishes no limit always fits', () => {
  assert.equal(requestFit(gemini, sized(200_000)), undefined);
});

test('the day ceiling is checked too', () => {
  const small: FreeProvider = { ...groq, tokensPerMinute: undefined, tokensPerDay: 1_000 };
  assert.match(String(requestFit(small, sized(8_000))), /per day/);
});
