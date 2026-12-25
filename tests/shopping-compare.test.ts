import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareOffers,
  deliveredTotal,
  prepareCheckout,
  verifyCheckoutApproval,
  type Offer,
} from '../src/shared/shopping-compare.ts';

const NOW = Date.parse('2026-12-25T20:00:00.000Z');

function offer(partial: Partial<Offer>): Offer {
  return {
    id: 'a1',
    merchant: 'Shop A',
    title: 'Acme Widget X1',
    brand: 'Acme',
    model: 'X1',
    priceMinor: 10000,
    currency: 'USD',
    shippingMinor: 500,
    taxMinor: 800,
    url: 'https://shop-a.example/widget-x1',
    fetchedAt: '2026-12-25T19:55:00.000Z',
    inStock: true,
    ...partial,
  };
}

test('unknown shipping stays unknown, never zero', () => {
  const total = deliveredTotal(offer({ shippingMinor: null }));
  assert.equal(total.totalMinor, null);
  assert.deepEqual(total.missing, ['shipping']);
  assert.equal(total.knownSubtotalMinor, 10800);
});

test('groups same product and ranks by delivered total, not sticker price', () => {
  const cheapSticker = offer({ id: 'a1', merchant: 'Shop A', priceMinor: 9000, shippingMinor: 3000 });
  const cheapDelivered = offer({
    id: 'b1',
    merchant: 'Shop B',
    priceMinor: 10000,
    shippingMinor: 0,
    url: 'https://shop-b.example/widget-x1',
  });
  const [group] = compareOffers([cheapSticker, cheapDelivered], { now: NOW });
  assert.equal(group.offers.length, 2);
  assert.equal(group.best?.offer.merchant, 'Shop B');
  assert.ok(group.best?.reasons.includes('best delivered offer in group'));
});

test('incomplete totals and out-of-stock never beat a complete in-stock offer', () => {
  const incomplete = offer({ id: 'a1', priceMinor: 100, shippingMinor: null });
  const complete = offer({ id: 'b1', merchant: 'Shop B', url: 'https://shop-b.example/x' });
  const gone = offer({ id: 'c1', merchant: 'Shop C', priceMinor: 50, inStock: false, url: 'https://shop-c.example/x' });
  const [group] = compareOffers([incomplete, complete, gone], { now: NOW });
  assert.equal(group.best?.offer.id, 'b1');
  assert.equal(group.offers[group.offers.length - 1].offer.id, 'c1');
});

test('different currencies are never compared together', () => {
  const groups = compareOffers(
    [offer({}), offer({ id: 'e1', merchant: 'Shop E', currency: 'EUR', url: 'https://shop-e.example/x' })],
    { now: NOW },
  );
  assert.equal(groups.length, 2);
});

test('stale and sponsored are labelled, sponsored is not boosted', () => {
  const staleSponsored = offer({
    id: 's1',
    merchant: 'Shop S',
    priceMinor: 20000,
    sponsored: true,
    fetchedAt: '2026-12-25T18:00:00.000Z',
    url: 'https://shop-s.example/x',
  });
  const [group] = compareOffers([staleSponsored, offer({ id: 'b1', merchant: 'Shop B', url: 'https://shop-b.example/x' })], {
    now: NOW,
  });
  const sponsored = group.offers.find((entry) => entry.offer.id === 's1');
  assert.equal(sponsored?.stale, true);
  assert.ok(sponsored?.reasons.some((reason) => reason.includes('sponsored')));
  assert.equal(group.best?.offer.id, 'b1');
});

test('checkout approval is bound and voids on any change', () => {
  const current = offer({});
  const approval = prepareCheckout(current, 2, NOW);
  assert.equal(approval.totalMinor, 22600);
  assert.equal(verifyCheckoutApproval(approval, current, NOW), true);
  assert.equal(verifyCheckoutApproval(approval, offer({ priceMinor: 10001 }), NOW), false);
  assert.equal(verifyCheckoutApproval(approval, offer({ shippingMinor: null }), NOW), false);
  assert.throws(() => prepareCheckout(offer({ taxMinor: null }), 1, NOW), /unknown total/);
});

test('invalid offers are rejected', () => {
  assert.throws(() => compareOffers([offer({ url: 'http://shop-a.example/x' })], { now: NOW }), /https/);
  assert.throws(() => compareOffers([offer({ priceMinor: -1 })], { now: NOW }), /priceMinor/);
  assert.throws(() => compareOffers([offer({ currency: 'usd' })], { now: NOW }), /currency/);
});
