import assert from 'node:assert/strict';
import test from 'node:test';

import {
  busyLine,
  humanFailureText,
  presentedFailureText,
  toolRejectionLine,
} from '../src/shared/failure-text.ts';

test('a provider out of allowance reads as busy, not as provider internals', () => {
  const reason =
    'The model request failed: groq / openai/gpt-oss-120b: 429: code: rate_limit_exceeded; type: tokens; Rate limit reached for model `openai/gpt-oss-120b` in organization org-123 on tokens per minute (TPM): Limit 8000, Used 4211, Requested 5295.';
  assert.equal(humanFailureText(reason), busyLine);
  assert.doesNotMatch(humanFailureText(reason), /groq|429|organization|TPM/);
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
