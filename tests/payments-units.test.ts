import assert from 'node:assert/strict';
import test from 'node:test';
import {
  digits,
  formatAmount,
  paymentInput,
  PaymentError,
  toMinor,
} from '../src/server/payments.ts';

const card = { number: '#number', expiry: '#exp' };

test('currency digits come from the currency, not a fixed two', () => {
  assert.equal(digits('EUR'), 2);
  assert.equal(digits('JPY'), 0);
  assert.equal(digits('KWD'), 3);
  assert.throws(() => digits('XXZ'), PaymentError);
});

test('amounts convert to minor units per currency', () => {
  assert.equal(toMinor('7.99', 'EUR'), 799);
  assert.equal(toMinor('7.9', 'EUR'), 790);
  assert.equal(toMinor('7', 'EUR'), 700);
  assert.equal(toMinor('1200', 'JPY'), 1200);
  assert.equal(toMinor('1.234', 'KWD'), 1234);
});

test('too many decimals and zero amounts are refused', () => {
  assert.throws(() => toMinor('7.999', 'EUR'), /for this currency/);
  assert.throws(() => toMinor('1.5', 'JPY'), /for this currency/);
  assert.throws(() => toMinor('0', 'EUR'), /Check the amount/);
  assert.throws(() => toMinor('0.00', 'EUR'), /Check the amount/);
});

test('amounts format with the right symbol and places', () => {
  assert.equal(formatAmount(799, 'EUR'), '€7.99');
  assert.equal(formatAmount(1200, 'JPY'), '¥1,200');
});

test('the pay input accepts digits with a dot and a three-letter currency', () => {
  assert.ok(paymentInput.safeParse({ amount: '7.99', currency: 'eur', fields: card }).success);
  for (const amount of ['7,99', '-1', '€7.99', '', '1.2345', '1234567890'])
    assert.equal(
      paymentInput.safeParse({ amount, currency: 'EUR', fields: card }).success,
      false,
      amount,
    );
  assert.equal(
    paymentInput.safeParse({ amount: '1', currency: 'EURO', fields: card }).success,
    false,
  );
});

test('the pay input needs an expiry and rejects extra keys', () => {
  assert.equal(
    paymentInput.safeParse({ amount: '1', currency: 'EUR', fields: { number: '#n' } }).success,
    false,
  );
  assert.ok(
    paymentInput.safeParse({
      amount: '1',
      currency: 'EUR',
      fields: { number: '#n', expiryMonth: '#m', expiryYear: '#y' },
    }).success,
  );
  assert.equal(
    paymentInput.safeParse({ amount: '1', currency: 'EUR', fields: card, cvc: '123' }).success,
    false,
  );
  assert.equal(
    paymentInput.safeParse({
      amount: '1',
      currency: 'EUR',
      fields: { ...card, securityCode: '#cvc', extra: '#x' },
    }).success,
    false,
  );
  assert.ok(
    paymentInput.safeParse({
      amount: '1',
      currency: 'EUR',
      fields: { number: '#n', expiry: { selector: '#e', format: 'MM/YY' } },
    }).success,
  );
});
