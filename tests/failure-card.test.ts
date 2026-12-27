import assert from 'node:assert/strict';
import test from 'node:test';
import { failureCard } from '../src/shared/failure-card.ts';

/*
 * The card that started this read, in the owner's face, "I couldn't finish this. The model request
 * failed: compatible / synthetic-local: its command stream failed (spawn docker EACCES)", and then
 * pointed at Settings, which is the remedy for one of the three failures that string could have
 * been. Every case below is a shape a person actually hits, and each has to read differently.
 */
const shapes = [
  {
    what: 'a key the provider rejected',
    input: { status: 401, error: 'compatible / openai: invalid api key' },
    cause: 'auth',
    lead: /couldn't sign in/,
    settings: true,
  },
  {
    what: 'a local model that did not start',
    input: {
      error: 'compatible / synthetic-local: its command stream failed (spawn docker EACCES)',
    },
    cause: 'local-model',
    lead: /local model didn't start/,
    settings: true,
  },
  {
    what: 'a provider rate limit',
    input: { status: 429, error: 'HTTP 429 rate limit reached' },
    cause: 'quota',
    lead: /^Rate limit reached\. Wait a moment, or choose another model\.$/,
    settings: true,
  },
  {
    what: 'a request over the model size',
    input: { status: 413, error: 'prompt too long' },
    cause: 'too-large',
    lead: /too long/,
    settings: false,
  },
  {
    what: 'a provider that did not answer',
    input: { status: 503, error: 'upstream returned 502' },
    cause: 'provider',
    lead: /provider didn't answer/,
    settings: false,
  },
  {
    what: 'a model that answered with nothing',
    input: { error: 'the model returned an empty response' },
    cause: 'answer',
    lead: /without a usable answer/,
    settings: false,
  },
  {
    what: 'a failure nobody classified',
    input: { error: 'an unusual thing happened' },
    cause: 'unknown',
    lead: /didn't go through/,
    settings: false,
  },
] as const;

for (const shape of shapes)
  test(`${shape.what} gets its own card`, () => {
    const card = failureCard(shape.input);
    assert.equal(card.cause, shape.cause);
    assert.match(card.lead, shape.lead);
    assert.equal(card.details, shape.input.error, 'the raw string is kept exactly as recorded');
    if (shape.settings) {
      assert.equal(card.action?.page, 'models');
      assert.equal(card.action?.label, 'Open model settings');
    } else {
      assert.equal(card.action, undefined, 'no settings link where no setting fixes it');
    }
  });

// One limit reads like the next unless each says which one it is and what to do about it. The
// shared reader folds a spent quota into "rate limit", so the card has to tell them apart.
const limits = [
  {
    what: 'a plain rate limit',
    input: {
      status: 429,
      error: 'The model request failed: compatible / groq: HTTP 429 rate limit reached',
    },
    lead: 'Rate limit reached. Wait a moment, or choose another model.',
  },
  {
    what: 'a spent quota',
    input: { error: 'The model request failed: insufficient_quota: You exceeded your current quota' },
    lead: 'This account is out of quota for this model. Check it with the provider or choose another model.',
  },
  {
    what: 'a daily cap with a named wait',
    input: {
      error:
        'The model request failed: RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProject limit, retryDelay: 1200s',
    },
    lead: 'Daily quota reached. Wait 20 minutes, or choose another model.',
  },
  {
    what: 'a tokens-per-minute ceiling',
    input: {
      error:
        'The model request failed: request too large for tokens per minute (TPM): Limit 40000, Requested 90000',
    },
    lead: 'This request is over the plan’s tokens-per-minute limit. Send a shorter message or choose another model.',
  },
  {
    what: 'spent prepayment credits',
    input: { error: 'The model request failed: prepayment credits are depleted' },
    lead: 'This account is out of prepayment credits. Add credits with the provider or choose another model.',
  },
] as const;

for (const limit of limits)
  test(`${limit.what} reads as its own limit`, () => {
    const card = failureCard(limit.input);
    assert.equal(card.cause, 'quota');
    assert.equal(card.lead, limit.lead);
    assert.equal(card.action?.page, 'models');
    assert.equal(card.details, limit.input.error);
  });

test('every lead is at most two sentences', () => {
  // The card the owner reported was one sentence that fit every failure, and the fix is not a
  // paragraph per failure: a limit names itself and one thing to do about it.
  const inputs = [...shapes.map((shape) => shape.input), ...limits.map((limit) => limit.input)];
  for (const input of inputs) {
    const { lead } = failureCard(input);
    assert.ok((lead.match(/[.!?](?:\s|$)/g) ?? []).length <= 2, lead);
    assert.doesNotMatch(lead, /due to rate or quota limits/i, lead);
  }
});

test('no lead carries a provider, a model, a path or a process', () => {
  // The developer text belongs in the disclosure, which is what a report needs; a person reading
  // The lead learns nothing from it and is sent to look at machinery.
  for (const shape of shapes) {
    const { lead } = failureCard(shape.input);
    assert.doesNotMatch(lead, /openai|synthetic|compatible|spawn|EACCES|docker|\/|:\d{4}\b/i, lead);
  }
});

test('a lead never claims a wait the failure did not name', () => {
  for (const shape of shapes) {
    const { lead } = failureCard(shape.input);
    assert.doesNotMatch(lead, /try again in|about \d+ (second|minute|hour)/i, lead);
  }
});

test('a bare string is read the same way as a recorded failure', () => {
  assert.equal(
    failureCard('compatible / synthetic-local: its command stream failed (spawn docker EACCES)')
      .cause,
    'local-model',
  );
});
