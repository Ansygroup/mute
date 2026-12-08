import assert from 'node:assert/strict';
import test from 'node:test';
import {
  humanFailureText,
  presentedFailureText,
  toolRejectionLine,
  unansweredReplyNote,
} from '../src/shared/failure-text.ts';

test('a turn that ended without a reply tells the owner to send the message again', () => {
  const text = presentedFailureText('The provider answered 503.', false);
  assert.equal(text, `The provider answered 503. ${unansweredReplyNote}`);
  assert.match(text, /send it again/i);
});

test('a turn that delivered a reply leaves the reason alone', () => {
  assert.equal(
    presentedFailureText('The provider answered 503.', true),
    'The provider answered 503.',
  );
});

test('an empty reason still carries the note, without a leading space', () => {
  assert.equal(presentedFailureText('   ', false), unansweredReplyNote);
});

test('a provider tool-call rejection reaches the owner as a plain line, not as its own words', () => {
  const provider =
    "The model request failed: groq / openai/gpt-oss-120b: Tool call validation failed: attempted to call tool 'json' which was not in request.tools (HTTP 200)";
  const text = humanFailureText(provider, false);
  assert.equal(text, toolRejectionLine.en);
  assert.doesNotMatch(text, /request\.tools|HTTP 200/);
});

test('the same rejection in an Arabic conversation reads in Arabic', () => {
  const provider =
    "Tool call validation failed: attempted to call tool 'json' which was not in request.tools";
  const text = humanFailureText(provider, true);
  assert.equal(text, toolRejectionLine.ar);
  assert.match(text, /[\u0600-\u06FF]/);
});

test('any other failure keeps the provider wording', () => {
  const reason = 'The provider answered 503.';
  assert.equal(humanFailureText(reason, true), reason);
});
