import assert from 'node:assert/strict';
import test from 'node:test';

import {
  deliveryNote,
  deliveryView,
  replyExcerpt,
  undeliveredLine,
  undeliveredReplies,
  type OutboxDeliveryRow,
} from '../src/shared/channel-delivery.ts';

// A reply the channel never received used to read exactly like one it did. The three states are
// different facts and the owner has to be told which one they are looking at.

const row = (fields: Partial<OutboxDeliveryRow>): OutboxDeliveryRow => ({
  message_id: 'message-1',
  thread_id: 'thread-1',
  state: 'sent',
  reason: null,
  text: 'The draft is ready and waiting for your approval.',
  ...fields,
});

test('a send that was never confirmed is listed and says it may already have arrived', () => {
  const replies = undeliveredReplies([row({ state: 'uncertain', reason: 'send_not_confirmed' })]);
  assert.equal(replies.length, 1);
  assert.equal(replies[0]!.state, 'uncertain');
  assert.match(undeliveredLine(replies[0]!), /may already be in your chat/);
  assert.match(undeliveredLine(replies[0]!), /Check before resending/);
});

test('a reply that has not been sent says so, and is not confused with an unconfirmed one', () => {
  const replies = undeliveredReplies([row({ state: 'pending' })]);
  assert.equal(replies.length, 1);
  assert.equal(replies[0]!.state, 'pending');
  assert.match(undeliveredLine(replies[0]!), /Not sent yet/);
  assert.doesNotMatch(undeliveredLine(replies[0]!), /may already/);
});

test('a reply the channel refused for a closed window is listed with that reason', () => {
  const replies = undeliveredReplies([row({ state: 'blocked', reason: 'reply_window_closed' })]);
  assert.equal(replies.length, 1);
  assert.match(undeliveredLine(replies[0]!), /only accepts replies for a while/);
});

test('a reply that was replaced or whose thread moved is not reported as undelivered', () => {
  assert.deepEqual(
    undeliveredReplies([
      row({ state: 'blocked', reason: 'message_changed' }),
      row({ state: 'blocked', reason: 'thread_changed' }),
      row({ state: 'blocked', reason: 'question_closed' }),
      row({ state: 'sent' }),
    ]),
    [],
  );
});

test('each reply carries the message and thread it belongs to, and its own words', () => {
  const replies = undeliveredReplies([
    row({ state: 'uncertain', reason: 'send_not_confirmed', text: '  Two\nlines   of it.  ' }),
  ]);
  assert.equal(replies[0]!.messageId, 'message-1');
  assert.equal(replies[0]!.threadId, 'thread-1');
  assert.equal(replies[0]!.excerpt, 'Two lines of it.');
});

test('a long reply is cut short but stays recognisable', () => {
  const excerpt = replyExcerpt('a'.repeat(200));
  assert.equal(excerpt.length, 90);
  assert.match(excerpt, /…$/);
});

test('the chat shows the note only for a reply that did not reach its channel', () => {
  assert.deepEqual(deliveryView(null), undefined);
  assert.deepEqual(deliveryView({ state: 'sent', reason: null }), undefined);
  assert.deepEqual(deliveryView({ state: 'blocked', reason: 'message_changed' }), undefined);
  assert.deepEqual(deliveryView({ state: 'uncertain', reason: 'send_not_confirmed' }), {
    state: 'uncertain',
    note: deliveryNote('uncertain', 'send_not_confirmed'),
  });
  // A row that was just queued is a reply on its way, and the channels page has always waited a
  // Minute before listing one: the note follows the same rule, so the two readers agree.
  assert.equal(deliveryView({ state: 'pending', reason: null, queuedMs: 4_000 }), undefined);
  assert.match(
    deliveryView({ state: 'pending', reason: null, queuedMs: 120_000 })!.note,
    /Not sent yet/,
  );
  assert.match(
    deliveryView({ state: 'blocked', reason: 'reply_window_closed', queuedMs: 4_000 })!.note,
    /only accepts replies for a while/,
  );
});
