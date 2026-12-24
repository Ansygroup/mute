import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutAmountsVerdict, type CheckoutRead } from '../src/shared/checkout-amounts.ts';

/*
 * The money guard's four combinations. A page with no total is not a page whose total could not be
 * read: the first is a plain card form and must be filled, the second is a page nothing can judge
 * and must not be. Both of the earlier refusals confused the two.
 */

const read = (amounts: Record<string, number> = {}, readable = true): CheckoutRead => ({
  readable,
  amounts: new Map(Object.entries(amounts)),
});

const verdict = (approved: CheckoutRead, current: CheckoutRead, submits = true) =>
  checkoutAmountsVerdict({
    approvedDocument: 'doc',
    document: 'doc',
    approved,
    current,
    submits,
  });

test('unreadable on either side refuses with browser_card_unread', () => {
  assert.deepEqual(verdict(read({ '49.90': 1 }, false), read({ '49.90': 1 })), {
    allow: false,
    code: 'browser_card_unread',
  });
  assert.deepEqual(verdict(read({ '49.90': 1 }), read({ '49.90': 1 }, false)), {
    allow: false,
    code: 'browser_card_unread',
  });
});

test('a fill with no total on either side is allowed', () => {
  // A bare card form: three inputs and a button, no price on the page at all.
  assert.deepEqual(verdict(read(), read(), false), { allow: true });
});

test('a submission with no total on either side refuses', () => {
  // The page said nothing and this step pays: a total in a frame, a canvas, a shadow root or an
  // image reads exactly like a page with no price, and the owner must not be filled against it.
  assert.deepEqual(verdict(read(), read(), true), { allow: false, code: 'browser_card_no_total' });
});

test('readable with a total that agrees allows the fill', () => {
  assert.deepEqual(verdict(read({ '49.90': 1 }), read({ '49.90': 1 })), { allow: true });
});

test('a total that grew refuses with browser_card_total', () => {
  assert.deepEqual(verdict(read({ '49.90': 1 }), read({ '59.90': 1 })), {
    allow: false,
    code: 'browser_card_total',
  });
  assert.deepEqual(verdict(read({ '49.90': 1 }), read({ '49.90': 1, '9.90': 1 })), {
    allow: false,
    code: 'browser_card_total',
  });
});

test('a total that appeared or vanished refuses with browser_card_total', () => {
  assert.deepEqual(verdict(read(), read({ '49.90': 1 })), {
    allow: false,
    code: 'browser_card_total',
  });
  assert.deepEqual(verdict(read({ '49.90': 1 }), read()), {
    allow: false,
    code: 'browser_card_total',
  });
});

test('a total read from a different document refuses with browser_card_total', () => {
  assert.deepEqual(
    checkoutAmountsVerdict({
      approvedDocument: 'before',
      document: 'after',
      approved: read({ '49.90': 1 }),
      current: read({ '49.90': 1 }),
      submits: true,
    }),
    { allow: false, code: 'browser_card_total' },
  );
});
