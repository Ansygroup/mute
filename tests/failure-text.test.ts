import assert from 'node:assert/strict';
import test from 'node:test';
import { presentedFailureText, unansweredReplyNote } from '../src/shared/failure-text.ts';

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
