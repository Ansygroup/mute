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
/* The same number of characters, in the two scripts the product is used in. The router used to
   divide characters by four for both, which is the Latin rate: an Arabic request looked cheaper
   than it is, passed the admission check on the tightest roads, and met the provider's own limit as
   a refusal. The estimate now reads the per-script prior the pre-flight checks already use. */
const arabic = (chars: number) =>
  requestSize({ model: 'openai', messages: [{ role: 'user', content: '\u0645'.repeat(chars) }] });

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

test('a size the counter could not read does not fit any road that publishes a ceiling', () => {
  const unreadable = requestSize({ messages: [{ role: 'user', content: { odd: true } }] });
  assert.equal(unreadable.unreadable !== undefined, true, 'the reading failed and says so');
  assert.equal(unreadable.chars, 0);
  assert.match(String(requestFit(pollinations, unreadable)), /could not be read/);
  assert.match(String(requestFit(groq, unreadable)), /could not be read/);
});

test('the token estimate counts the tools, because the road is handed them', () => {
  const tools = [
    {
      type: 'function',
      function: { name: 'look', description: 'y'.repeat(4_000), parameters: {} },
    },
  ];
  const size = requestSize({ model: 'openai', messages: [{ role: 'user', content: 'hi' }], tools });
  assert.equal(size.chars, 2, 'the character ceiling is still the message');
  assert.equal(size.tokens > 1_000, true, 'the tools are part of what the road processes');
  const small: FreeProvider = { ...groq, tokensPerMinute: undefined, tokensPerDay: 100 };
  assert.match(String(requestFit(small, size)), /per day/);
});

test('the same characters in Arabic are measured dearer than in Latin', () => {
  const latin = sized(40);
  const other = arabic(40);
  assert.equal(latin.chars, other.chars, 'the two bodies are not the same character count');
  assert.equal(latin.tokens, 10, 'the Latin rate is no longer a quarter');
  // 40 Arabic characters at the prior of 1.4 characters per token.
  assert.equal(other.tokens, 29);
  assert.ok(
    other.tokens > latin.tokens,
    `Arabic was measured at ${other.tokens} tokens against Latin at ${latin.tokens}`,
  );
});

test('tools are still counted, and still at the Latin rate', () => {
  const without = requestSize({
    model: 'openai',
    messages: [{ role: 'user', content: 'x'.repeat(40) }],
  });
  const withTools = requestSize({
    model: 'openai',
    messages: [{ role: 'user', content: 'x'.repeat(40) }],
    tools: [{ type: 'function', function: { name: 'read', description: 'read a file' } }],
  });
  assert.ok(withTools.tokens > without.tokens, 'a tools array became invisible to the estimate');
  assert.ok(
    withTools.tokens < without.tokens + 40,
    'the tools were counted as if they were Arabic',
  );
});
