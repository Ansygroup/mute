import assert from 'node:assert/strict';
import test from 'node:test';
import { interruptedOutside } from '../src/shared/failure-text.ts';

/*
 * The interrupted sentence is the one that lied: an approval the owner resolved as run reached the
 * reassuring form, so a turn that had done something outside Mute told them nothing had been sent.
 * These pin the three states, and the one that matters most is `ran` with no note - the sentence has
 * to say it does not know what came back rather than borrow the reassurance.
 */

test('nothing ran says nothing was sent', () => {
  assert.match(interruptedOutside('none'), /Nothing was sent, submitted or deleted/);
});

test('something may have run says to check it', () => {
  assert.match(interruptedOutside('unknown'), /may not have finished/);
  assert.doesNotMatch(interruptedOutside('unknown'), /Nothing was sent/);
});

test('something ran names it and what came back', () => {
  const line = interruptedOutside('ran', {
    action: 'gmail_send',
    note: 'sent to sam@example.test',
  });
  assert.match(line, /gmail_send ran/);
  assert.match(line, /sent to sam@example\.test/);
  assert.doesNotMatch(line, /Nothing was sent/);
});

test('something ran with no note says it does not have the result', () => {
  const line = interruptedOutside('ran', { action: 'gmail_send' });
  assert.match(line, /gmail_send ran/);
  assert.match(line, /do not have what it returned/);
  assert.doesNotMatch(line, /Nothing was sent/);
});
