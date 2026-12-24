import assert from 'node:assert/strict';
import test from 'node:test';
import * as fc from 'fast-check';
import { digits } from '../src/server/payments.ts';
import { moneyText } from '../src/server/receipt.ts';

// One property, written because of one defect found on 2026-12-24: a receipt that printed a dinar
// amount with two decimals. The code knew one shape of money and the claim was about all of them,
// so the check is against a source that is not the code under test: `Intl`, which is also what the
// payment path asks when it builds the card, so this proves the receipt agrees with the card and
// not that either agrees with an outside list of currency exponents.

const currencies = [
  'USD',
  'EUR',
  'EGP',
  'GBP',
  'JPY',
  'KRW',
  'VND',
  'CLP',
  'ISK',
  'HUF',
  'XOF',
  'XAF',
  // Three decimals: the ones a hardcoded two gets wrong.
  'KWD',
  'BHD',
  'JOD',
  'OMR',
  'TND',
  'IQD',
  'LYD',
];

test('a receipt prints as many decimals as its currency has', async () => {
  await fc.assert(
    fc.property(
      fc.constantFrom(...currencies),
      fc.integer({ min: 0, max: 10_000_000 }),
      (currency, minor) => {
        const text = moneyText({ minor, currency });
        const shown = text.split('.')[1]?.replace(/[^0-9]/g, '') ?? '';
        assert.equal(
          shown.length,
          digits(currency),
          `${text} for ${currency}, which has ${digits(currency)}`,
        );
      },
    ),
    { numRuns: 300 },
  );
});
