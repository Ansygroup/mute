import assert from 'node:assert/strict';
import test from 'node:test';
import { fitConversation } from '../src/providers/pi/compression.ts';
import { trimNotice } from '../src/shared/trim-notice.ts';

type Message = { role: string; content: string };

const message = (role: string, characters: number): Message => ({
  role,
  content: 'x'.repeat(characters),
});
const estimate = (message: Message) => Math.ceil(message.content.length / 4);

test('a trim that leaves room tells the owner only that the oldest part went', () => {
  const fit = fitConversation(
    [message('user', 400), message('assistant', 400), message('user', 400)],
    10_000,
    estimate,
  );
  assert.equal(fit.starved, false);
  assert.match(trimNotice('en', fit.starved), /dropped the oldest part/);
  assert.match(trimNotice('ar', fit.starved), /^[^A-Za-z]+$/);
});

test('a trim that cannot leave half the budget says the reply may miss older context', () => {
  const fit = fitConversation(
    [message('user', 200_000), message('assistant', 200_000), message('user', 40)],
    6_500,
    estimate,
  );
  assert.equal(fit.starved, true);
  assert.match(trimNotice('en', fit.starved), /missing older context/);
  assert.notEqual(trimNotice('en', true), trimNotice('en', false));
  assert.notEqual(trimNotice('ar', true), trimNotice('ar', false));
});
