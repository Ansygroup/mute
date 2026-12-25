import assert from 'node:assert/strict';
import test from 'node:test';

import {
  busyLine,
  busyLineFor,
  busyLogLine,
  everyRoadRefusedItsModel,
  humanFailureText,
  misconfiguredConnectionLine,
  presentedFailureText,
  refusedModelLine,
  toolRejectionLine,
  turnTimeLimitText,
} from '../src/shared/failure-text.ts';

test('a provider out of allowance reads as busy, not as provider internals', () => {
  const reason =
    'The model request failed: groq / openai/gpt-oss-120b: 429: code: rate_limit_exceeded; type: tokens; Rate limit reached for model `openai/gpt-oss-120b` in organization org-123 on tokens per minute (TPM): Limit 8000, Used 4211, Requested 5295.';
  assert.equal(humanFailureText(reason), busyLine);
  assert.doesNotMatch(humanFailureText(reason), /groq|429|organization|TPM/);
});

test('a rate limit that carries advice keeps the advice', () => {
  const reason =
    "The model request failed: 429: Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier. The provider's retry delay is about 23 hours. Check its daily limit or choose another model.";
  assert.equal(humanFailureText(reason, true), reason);
});

test('a monthly usage cap is not called a per-minute allowance', () => {
  const reason =
    'The model request failed: 429 Too Many Requests: {"error":{"type":"GoUsageLimitError","message":"Monthly usage limit reached"}}';
  assert.equal(humanFailureText(reason), reason);
  assert.doesNotMatch(humanFailureText(reason), /this minute/);
});

test('a tool rejection reads as a plain line, not as the provider sentence', () => {
  const reason =
    "Tool call validation failed: attempted to call tool 'nod_browser' which was not in request.tools (HTTP 200)";
  assert.equal(humanFailureText(reason), toolRejectionLine);
});

test('a reason the owner can act on is left alone', () => {
  const reason = 'The website did not load. Check the address and try again.';
  assert.equal(humanFailureText(reason), reason);
});

test('the note about an unanswered message is still added', () => {
  assert.match(presentedFailureText(busyLine, false), /Send it again/);
  assert.equal(presentedFailureText(busyLine, true), busyLine);
});

test('a busy line says the providers clear on their own, not that something broke', () => {
  assert.match(busyLine, /temporary, not a fault/);
  assert.match(busyLine, /again in a minute/);
  assert.doesNotMatch(busyLine, /allowance for this minute is used up/);
});

test('the log field names the paused provider and when it returns', () => {
  const now = 1_700_000_000_000;
  assert.equal(
    busyLogLine(
      [
        { provider: 'groq', model: 'openai/gpt-oss-120b', retryAt: now + 42_000 },
        { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b', retryAt: now + 1 },
      ],
      now,
    ),
    'groq/openai/gpt-oss-120b back in 42s; nvidia/nvidia/nemotron-3.5-lightning-30b-a3b back in 1s',
  );
  assert.equal(busyLogLine([], now), '');
});

test('a busy line names the wait the provider gave when it is under a minute', () => {
  const now = 1_700_000_000_000;
  assert.match(busyLineFor(now + 42_000, now), /again in about 42 seconds/);
  assert.match(busyLineFor(now + 1_000, now), /again in about 1 second\./);
  assert.equal(busyLineFor(now + 90_000, now), busyLine, 'a longer wait stays "in a minute"');
  assert.equal(busyLineFor(undefined, now), busyLine, 'no record keeps the plain line');
  assert.equal(busyLineFor(now - 5_000, now), busyLine, 'a wait already over keeps the plain line');
});

test('a connection whose own definition is incomplete does not show the composer’s words', () => {
  const reason =
    'Provider compatible, model undefined: no "api" specified. Set it at model level or provider level.';
  assert.equal(humanFailureText(reason), misconfiguredConnectionLine);
  assert.doesNotMatch(humanFailureText(reason), /no "api" specified|model undefined/);
  assert.match(misconfiguredConnectionLine, /Settings > Models/);
  assert.match(misconfiguredConnectionLine, /free endpoint/);
  assert.equal(
    humanFailureText('Provider compatible: "baseUrl" is required when defining custom models.'),
    misconfiguredConnectionLine,
  );
});

test('a chain that is all cooling reads as busy, not as the provider JSON', () => {
  const reason =
    'The model request failed: openai-fast: 503: {"error":{"code":"cooling","message":"All providers for this model are cooling down"}}';
  assert.equal(humanFailureText(reason), busyLine);
  assert.doesNotMatch(humanFailureText(reason), /openai-fast|503|cooling|\{/);
});

test('a plain 503 keeps its status and reason', () => {
  const reason = 'The model request failed: 503: service_unavailable';
  assert.equal(humanFailureText(reason), reason);
});

test('a reason with no advice loses the alias in front of it', () => {
  const reason = 'openai-fast: 500: the connection closed before the reply finished';
  assert.equal(humanFailureText(reason), '500: the connection closed before the reply finished');
});

test('a road refused for its own model name is not busy, and says where the way out is', () => {
  // Measured 2026-12-21: the same keyless alias answered 200 at 03:14Z and was refused with this
  // Exact 400 at 04:11Z, so the busy line's "send it again in a minute" was a promise nobody kept.
  const reason =
    'compatible / openai-fast: 400: Invalid model or alias: "openai/gpt-6-luna:classic". Must be a valid model name or alias.';
  assert.equal(everyRoadRefusedItsModel([reason]), true);
  assert.match(refusedModelLine, /Settings > Models/);
  assert.doesNotMatch(refusedModelLine, /busy/i);
});

test('a road out of allowance is still busy, not refused', () => {
  assert.equal(
    everyRoadRefusedItsModel(['compatible / openai-fast: 429: too many requests']),
    false,
  );
  assert.equal(everyRoadRefusedItsModel([]), false);
  assert.equal(
    everyRoadRefusedItsModel([
      'compatible / openai-fast: 400: Invalid model or alias: nope',
      'compatible / openai-fast: 429: too many requests',
    ]),
    false,
  );
});

test('the time limit message says whose limit it is and promises only a continuing conversation', () => {
  const text = turnTimeLimitText(30);
  assert.match(text, /Mute's 30-minute limit/);
  assert.match(text, /not something wrong with your request/);
  assert.match(text, /continues this conversation/);
  assert.match(text, /go on/);
  // Nothing checkpoints a timed-out turn, so the message cannot say the work resumes.
  assert.doesNotMatch(text, /where it stopped|pick it up from here|resume/);
});
