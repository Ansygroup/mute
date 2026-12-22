import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTrustBasis, validTrustSources } from '../src/server/trust-basis.ts';

/*
 * A step that pays is not preparation. The judge answers from the owner's words and the action's
 * arguments, and "read" is the answer that runs an action with nothing in the owner's words asking
 * for it, so a gated step must never be able to keep that answer.
 */
const checkout = {
  userMessages: [{ id: 'm1', at: '2026-12-22T10:00:00Z', text: 'have a look at this shop' }],
  action: {
    name: 'NOD_browser',
    arguments: {
      action: 'click',
      control: 'Pay now',
      submits: { method: 'POST', to: 'https://shop.example/order' },
      typedOnPage: ['4242 4242 4242 4242'],
    },
  },
};

test('a checkout step cannot be allowed as a read', () => {
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, checkout), {
    basis: undefined,
    reason: 'read_disallowed',
  });
});

test('the read source is not offered for a checkout step', () => {
  assert.ok(!validTrustSources(checkout).includes('read'));
});

test('the owner words that asked for it still cover it', () => {
  const verdict = evaluateTrustBasis({ run: true, source: 'message:0' }, checkout);
  assert.deepEqual(verdict, {
    basis: { kind: 'message', messageId: 'm1', quote: 'have a look at this shop' },
  });
});

test('a card-like number typed into a field is a payment step', () => {
  const words = {
    userMessages: checkout.userMessages,
    action: {
      name: 'NOD_browser',
      arguments: { action: 'fill', selector: '#card', typedOnPage: ['4242424242424242'] },
    },
  };
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, words), {
    basis: undefined,
    reason: 'read_disallowed',
  });
});

test('reading the page is still a read', () => {
  const words = {
    userMessages: checkout.userMessages,
    action: { name: 'NOD_browser', arguments: { action: 'snapshot' } },
  };
  assert.deepEqual(evaluateTrustBasis({ run: true, source: 'read' }, words), {
    basis: { kind: 'read' },
  });
  assert.ok(validTrustSources(words).includes('read'));
});
