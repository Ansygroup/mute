import assert from 'node:assert/strict';
import test from 'node:test';
import { moneyGate } from '../src/server/gates.ts';
import { evaluateTrustBasis, validTrustSources } from '../src/server/trust-basis.ts';

/*
 * A step that pays is not preparation. The judge answers from the owner's words and the action's
 * arguments, and "read" is the answer that runs an action with nothing in the owner's words asking
 * for it, so a gated step must never be able to keep that answer.
 *
 * The gate is computed by the caller (trust.ts computes it and passes it in) because trust-basis.ts
 * has to stay free of runtime imports: the decision eval loads its source into a bare context.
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

const gated = (name: string, args: Record<string, unknown>) => moneyGate(name, args) !== undefined;

test('a checkout step is a money gate hit', () => {
  assert.equal(gated('NOD_browser', checkout.action.arguments), true);
  assert.equal(gated('NOD_pay', { amount: '10.00', currency: 'EUR' }), true);
});

test('a checkout step cannot be allowed as a read', () => {
  assert.deepEqual(
    evaluateTrustBasis({ run: true, source: 'read' }, checkout, { gatedAsRead: true }),
    { basis: undefined, reason: 'read_disallowed' },
  );
});

test('the read source is not offered for a checkout step', () => {
  assert.ok(!validTrustSources(checkout, { gatedAsRead: true }).includes('read'));
});

test('the owner words that asked for it still cover it', () => {
  assert.deepEqual(
    evaluateTrustBasis({ run: true, source: 'message:0' }, checkout, { gatedAsRead: true }),
    { basis: { kind: 'message', messageId: 'm1', quote: 'have a look at this shop' } },
  );
});

test('a card-like number typed into a field is a payment step', () => {
  const words = {
    userMessages: checkout.userMessages,
    action: {
      name: 'NOD_browser',
      arguments: { action: 'fill', selector: '#card', typedOnPage: ['4242424242424242'] },
    },
  };
  assert.equal(gated('NOD_browser', words.action.arguments), true);
  assert.deepEqual(
    evaluateTrustBasis({ run: true, source: 'read' }, words, { gatedAsRead: true }),
    {
      basis: undefined,
      reason: 'read_disallowed',
    },
  );
});

test('reading the page is still a read', () => {
  const words = {
    userMessages: checkout.userMessages,
    action: { name: 'NOD_browser', arguments: { action: 'snapshot' } },
  };
  assert.equal(gated('NOD_browser', words.action.arguments), false);
  assert.deepEqual(
    evaluateTrustBasis({ run: true, source: 'read' }, words, { gatedAsRead: false }),
    {
      basis: { kind: 'read' },
    },
  );
  assert.ok(validTrustSources(words, { gatedAsRead: false }).includes('read'));
});
