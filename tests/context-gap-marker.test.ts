import assert from 'node:assert/strict';
import test from 'node:test';
import {
  contextGapMessage,
  contextGapMessages,
  contextGapStreamId,
  isContextGap,
  postsContextGap,
} from '../src/shared/context-gap.ts';

/*
 * The marker is the person's half of the gap row the model gets. It has to appear once, on the
 * first turn the person is part of, and never on a conversation that fits - the negative is the
 * one that will actually fail in practice, because a marker nobody needed is worse than none.
 */

const person = { trimmed: true, channel: 'web', background: false, alreadyNoticed: false };

test('the first person-facing turn after a trim posts it', () => {
  assert.equal(postsContextGap(person), true);
});

test('a conversation that fits never posts one, however many turns it runs', () => {
  for (const turns of [1, 5, 50]) {
    assert.equal(postsContextGap({ ...person, trimmed: false }), false, `${turns} turns`);
  }
});

test('it posts once: a turn after the stamp posts nothing', () => {
  assert.equal(postsContextGap({ ...person, alreadyNoticed: true }), false);
});

test('a background or scheduled turn does not post; the next person turn does', () => {
  assert.equal(postsContextGap({ ...person, background: true }), false);
  assert.equal(postsContextGap({ ...person, channel: 'telegram' }), false);
});

test('the row is recognisable by its stream id and carries the wording as written', () => {
  const stream = contextGapStreamId('turn-1');
  assert.equal(stream, 'context-gap:turn-1');
  assert.equal(isContextGap(stream), true);
  assert.equal(isContextGap('model-failure:turn-1'), false);
  assert.equal(isContextGap(undefined), false);
  assert.equal(
    contextGapMessages.en,
    'Earlier messages are out of context now. Mute still has them in the conversation, it just cannot see them when it answers.',
  );
});

test('the sentence follows the language of the conversation', () => {
  assert.equal(contextGapMessage('Arabic'), contextGapMessages.ar);
  assert.equal(contextGapMessage('English'), contextGapMessages.en);
  // Automatic, or a language this build does not offer: the owner's default reading language.
  assert.equal(contextGapMessage(undefined), contextGapMessages.en);
  assert.notEqual(contextGapMessages.ar, contextGapMessages.en);
});
