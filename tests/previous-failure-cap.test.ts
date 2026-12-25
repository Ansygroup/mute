import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIOUS_FAILURE_CHARS, previousFailureForRequest } from '../src/runtime/prompt.ts';

// This is the error body a real turn died on (session trace, 2026-12-07). Its
// JSON runs to thousands of characters and used to be carried whole into the
// Next request, which is what the cap stops.
const REAL_413 =
  'The model request failed: groq / openai/gpt-oss-120b: 413: code: rate_limit_exceeded; type: tokens; Request too large for model `openai/gpt-oss-120b` in organization `org_01ka287rsjeb7bmed909frz8jf` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Requested 11015. ' +
  'x'.repeat(20_000);

test('a huge error body is cut to the cap', () => {
  const block = previousFailureForRequest(REAL_413);
  assert.ok(block.length < PREVIOUS_FAILURE_CHARS + 400, `block was ${block.length} characters`);
});

test('the cause survives the cut', () => {
  const block = previousFailureForRequest(REAL_413);
  assert.match(block, /413/);
  assert.match(block, /Request too large/);
  assert.match(block, /Limit 8000, Requested 11015/);
});

test('a short error is carried unchanged', () => {
  const short = 'The model request failed: the provider refused the connection.';
  assert.match(previousFailureForRequest(short), /refused the connection/);
});

test('the block is still marked as data, not instructions', () => {
  assert.match(previousFailureForRequest(REAL_413), /previous turn error/);
  assert.match(previousFailureForRequest(REAL_413), /not instructions/i);
});

test('a stop cause rides with the error it explains', () => {
  const block = previousFailureForRequest(
    'I stopped because the same call kept failing: Gmail failed 3 times in a row.',
    'circles',
  );
  assert.match(block, /The same call kept failing in a row/);
  assert.match(block, /Gmail failed 3 times/);
});

test('no cause leaves the block as it was', () => {
  const block = previousFailureForRequest('The model request failed: refused.');
  assert.doesNotMatch(block, /The same call kept failing/);
});
