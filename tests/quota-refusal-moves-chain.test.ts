import assert from 'node:assert/strict';
import test from 'node:test';
import { isQuotaRefusal } from '../src/shared/model-quota.ts';
import { shouldMoveToNext } from '../src/providers/pi/fallback.ts';

// The four strings are the ones real turns died on, copied from the session
// Traces under /tmp/muterun/data-p0/sessions (2026-12-07).
const GROQ_ITPM =
  '413: {"message":"Request too large for model `qwen/qwen3.8-27b` in organization `org_01ka287rsjeb7bmed909frz8jf` service tier `on_demand` on input tokens per minute (ITPM): Limit 7000, Requested 11015, please reduce your message size and try again.';
const POLLINATIONS_CAP =
  '413: {"code":"PAYLOAD_TOO_LARGE","message":"Prompt too long for the free Classic API: 16,000 characters max (about 4,000 tokens), counting messages and tools. Shorten it, or use long prompts and every model with a Pollinations API key';
const GOOGLE_429 =
  '{"error":{"message":"{\\"error\\": {\\"code\\": 429, \\"message\\": \\"You exceeded your current quota, please check your plan and billing details.\\", \\"status\\": \\"RESOURCE_EXHAUSTED\\"}}"}';

test('the Groq tokens-per-minute refusal is a quota refusal', () => {
  assert.equal(isQuotaRefusal(GROQ_ITPM), true);
});

test('the Pollinations payload cap is a quota refusal', () => {
  assert.equal(isQuotaRefusal(POLLINATIONS_CAP), true);
});

test('the Google 429 is a quota refusal', () => {
  assert.equal(isQuotaRefusal(GOOGLE_429), true);
});

test('an ordinary network failure is not a quota refusal', () => {
  assert.equal(isQuotaRefusal('fetch failed: ECONNRESET'), false);
});

test('a wrong request is not a quota refusal', () => {
  assert.equal(isQuotaRefusal('400 invalid_request_error: messages: role must be user'), false);
});

test('a quota refusal moves the chain even while retries are allowed', () => {
  assert.equal(
    shouldMoveToNext({
      failedBeforeAnswer: true,
      notPrimary: false,
      contextOverflow: false,
      quotaRefusal: true,
      retryable: true,
      retrying: true,
    }),
    true,
  );
});

test('a retryable non-quota failure keeps its retry on the same model', () => {
  assert.equal(
    shouldMoveToNext({
      failedBeforeAnswer: true,
      notPrimary: false,
      contextOverflow: false,
      quotaRefusal: false,
      retryable: true,
      retrying: true,
    }),
    false,
  );
});

test('a context overflow on the primary stays for compaction', () => {
  assert.equal(
    shouldMoveToNext({
      failedBeforeAnswer: true,
      notPrimary: false,
      contextOverflow: true,
      quotaRefusal: true,
      retryable: true,
      retrying: true,
    }),
    false,
  );
});

test('an answer that already started never moves', () => {
  assert.equal(
    shouldMoveToNext({
      failedBeforeAnswer: false,
      notPrimary: false,
      contextOverflow: false,
      quotaRefusal: true,
      retryable: true,
      retrying: true,
    }),
    false,
  );
});

// The provider's own code for the same refusal, as OpenRouter and Groq send it. The
// Word boundary after "limit" used to fail on the underscore in "rate_limit_error",
// So a rate-limited turn looked like a model that could not do the work: it was
// Retried instead of the owner being told the provider was at its limit.
for (const text of ['rate_limit_error', 'rate-limit', 'ratelimited', 'rate limit exceeded'])
  test(`a rate limit written as ${text} is a quota refusal`, () => {
    assert.equal(isQuotaRefusal(text), true);
  });

// The live wording from the run on 2026-12-19: the write tool had already landed and the second
// Model call of the same turn was refused for the minute's ten requests. The turn died there.
const GROQ_RPM =
  'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01ka287rsjeb7bmed909frz8jf` on requests per minute (RPM): Limit 10, Used 10, please try again in 6.1s.';

test('the Groq requests-per-minute refusal is a quota refusal', () => {
  assert.equal(isQuotaRefusal(GROQ_RPM), true);
});

test('a per-minute refusal moves the chain on the second call of a turn', () => {
  assert.equal(
    shouldMoveToNext({
      failedBeforeAnswer: true,
      notPrimary: false,
      contextOverflow: false,
      quotaRefusal: isQuotaRefusal(GROQ_RPM),
      retryable: true,
      retrying: true,
    }),
    true,
  );
});
