// Mute shopping comparison — written by us, from scratch.
//
// Compare-only by design: there is deliberately no buy/checkout function
// here. A purchase stays a bound approval owned by Ansy; this module only
// normalizes offers, computes honest delivered totals (unknown parts stay
// unknown, never zero), groups the same product, ranks with reasons, and
// prepares an approval payload that voids itself if anything changes.

import { hashText } from './image-provider.ts';

export interface Offer {
  id: string;
  merchant: string;
  title: string;
  brand?: string;
  model?: string;
  gtin?: string;
  priceMinor: number;
  currency: string;
  shippingMinor: number | null;
  taxMinor: number | null;
  url: string;
  fetchedAt: string;
  sponsored?: boolean;
  inStock: boolean | null;
}

export interface DeliveredTotal {
  totalMinor: number | null;
  knownSubtotalMinor: number;
  missing: Array<'shipping' | 'tax'>;
}

export interface ComparedOffer {
  offer: Offer;
  delivered: DeliveredTotal;
  stale: boolean;
  ageMs: number;
  reasons: string[];
}

export interface ComparisonGroup {
  key: string;
  currency: string;
  offers: ComparedOffer[];
  best: ComparedOffer | null;
}

function fail(message: string): never {
  throw new Error(`shopping-compare: ${message}`);
}

function checkMinor(name: string, value: number | null): void {
  if (value === null) return;
  if (!Number.isInteger(value) || value < 0) fail(`${name} must be a non-negative integer or null`);
}

export function validateOffer(offer: Offer, now: number): Offer {
  if (!offer.id.trim() || !offer.merchant.trim() || !offer.title.trim()) {
    fail('offer id, merchant and title are required');
  }
  checkMinor('priceMinor', offer.priceMinor);
  checkMinor('shippingMinor', offer.shippingMinor);
  checkMinor('taxMinor', offer.taxMinor);
  if (!/^[A-Z]{3}$/.test(offer.currency)) fail(`currency must be an ISO code, got ${offer.currency}`);
  let url: URL;
  try {
    url = new URL(offer.url);
  } catch {
    fail(`offer url is not a URL: ${offer.url}`);
  }
  if (url.protocol !== 'https:') fail('offer url must be https');
  const fetched = Date.parse(offer.fetchedAt);
  if (Number.isNaN(fetched)) fail(`fetchedAt is not a date: ${offer.fetchedAt}`);
  if (fetched > now + 5 * 60_000) fail('fetchedAt is in the future');
  return offer;
}

export function deliveredTotal(offer: Offer): DeliveredTotal {
  const missing: Array<'shipping' | 'tax'> = [];
  if (offer.shippingMinor === null) missing.push('shipping');
  if (offer.taxMinor === null) missing.push('tax');
  const knownSubtotalMinor = offer.priceMinor + (offer.shippingMinor ?? 0) + (offer.taxMinor ?? 0);
  return {
    totalMinor: missing.length === 0 ? knownSubtotalMinor : null,
    knownSubtotalMinor,
    missing,
  };
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Same-product key: GTIN wins, then brand+model, then normalized title.
// Currency is part of the key — totals in different currencies are never
// compared against each other and no exchange rate is ever invented.
export function productKey(offer: Offer): string {
  const identity = offer.gtin?.trim()
    ? `gtin:${offer.gtin.trim()}`
    : offer.brand?.trim() && offer.model?.trim()
      ? `model:${normalizeText(offer.brand)}|${normalizeText(offer.model)}`
      : `title:${normalizeText(offer.title)}`;
  return `${identity}|${offer.currency}`;
}

function stockRank(inStock: boolean | null): number {
  return inStock === true ? 0 : inStock === null ? 1 : 2;
}

function compareRanked(a: ComparedOffer, b: ComparedOffer): number {
  const stock = stockRank(a.offer.inStock) - stockRank(b.offer.inStock);
  if (stock !== 0) return stock;
  const aTotal = a.delivered.totalMinor;
  const bTotal = b.delivered.totalMinor;
  if (aTotal !== null && bTotal !== null) return aTotal - bTotal;
  if (aTotal !== null) return -1;
  if (bTotal !== null) return 1;
  return a.delivered.knownSubtotalMinor - b.delivered.knownSubtotalMinor;
}

export interface CompareOptions {
  now?: number;
  staleAfterMs?: number;
}

export function compareOffers(offers: Offer[], options: CompareOptions = {}): ComparisonGroup[] {
  const now = options.now ?? Date.now();
  const staleAfterMs = options.staleAfterMs ?? 15 * 60_000;
  const groups = new Map<string, ComparedOffer[]>();

  for (const raw of offers) {
    const offer = validateOffer(raw, now);
    const delivered = deliveredTotal(offer);
    const ageMs = Math.max(0, now - Date.parse(offer.fetchedAt));
    const stale = ageMs > staleAfterMs;
    const reasons: string[] = [];
    if (delivered.totalMinor !== null) reasons.push('delivered total known');
    else reasons.push(`total incomplete: ${delivered.missing.join(' and ')} unknown`);
    if (offer.inStock === true) reasons.push('in stock');
    else if (offer.inStock === false) reasons.push('out of stock');
    else reasons.push('stock unknown');
    if (stale) reasons.push('price may be stale');
    if (offer.sponsored) reasons.push('sponsored listing, not boosted');
    const compared: ComparedOffer = { offer, delivered, stale, ageMs, reasons };
    const key = productKey(offer);
    const list = groups.get(key) ?? [];
    // Same merchant listing the same product twice: keep the better one.
    const dupeIndex = list.findIndex((entry) => entry.offer.merchant === offer.merchant);
    if (dupeIndex >= 0) {
      if (compareRanked(compared, list[dupeIndex]) < 0) list[dupeIndex] = compared;
    } else {
      list.push(compared);
    }
    groups.set(key, list);
  }

  return [...groups.entries()].map(([key, list]) => {
    const ranked = [...list].sort(compareRanked);
    const best = ranked.find((entry) => entry.offer.inStock !== false) ?? null;
    if (best) best.reasons.unshift('best delivered offer in group');
    return { key, currency: ranked[0].offer.currency, offers: ranked, best };
  });
}

export interface CheckoutApproval {
  merchant: string;
  offerId: string;
  quantity: number;
  currency: string;
  totalMinor: number;
  hash: string;
}

function approvalHash(parts: Omit<CheckoutApproval, 'hash'> & { url: string }): string {
  return hashText(
    [parts.merchant, parts.offerId, parts.quantity, parts.currency, parts.totalMinor, parts.url].join('|'),
  );
}

// Prepare only. Unknown delivered total cannot be approved (fail closed);
// placing the order is outside this module and needs Ansy's approval.
export function prepareCheckout(offer: Offer, quantity = 1, now = Date.now()): CheckoutApproval {
  validateOffer(offer, now);
  if (!Number.isInteger(quantity) || quantity < 1) fail('quantity must be a positive integer');
  const delivered = deliveredTotal(offer);
  if (delivered.totalMinor === null) {
    fail(`cannot approve unknown total: ${delivered.missing.join(' and ')} unknown`);
  }
  if (offer.inStock === false) fail('cannot approve an out-of-stock offer');
  const base = {
    merchant: offer.merchant,
    offerId: offer.id,
    quantity,
    currency: offer.currency,
    totalMinor: delivered.totalMinor * quantity,
  };
  return { ...base, hash: approvalHash({ ...base, url: offer.url }) };
}

// Any change to merchant, price parts, currency or URL voids the approval.
export function verifyCheckoutApproval(approval: CheckoutApproval, current: Offer, now = Date.now()): boolean {
  try {
    const fresh = prepareCheckout(current, approval.quantity, now);
    return fresh.hash === approval.hash && fresh.totalMinor === approval.totalMinor;
  } catch {
    return false;
  }
}
