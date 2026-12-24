import assert from 'node:assert/strict';
import test from 'node:test';
import * as fc from 'fast-check';

// One property, written because of one defect found on 2026-12-24: a receipt that printed a dinar
// amount with two decimals. The code knew one shape of money and the claim was about all of them,
// so the check is against an oracle that is not the code under test: `Intl`, which is the same
// source the payment path asks when it builds the card the receipt has to match.

import { digits } from '../src/server/payments.ts';
import { moneyText } from '../src/server/receipt.ts';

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

/** Every decimal script a checkout could show, as the offset from ASCII zero. */
const scripts = [
  { name: 'Arabic-Indic', zero: 0x0660 },
  { name: 'Extended Arabic-Indic', zero: 0x06f0 },
  { name: 'Devanagari', zero: 0x0966 },
  { name: 'Bengali', zero: 0x09e6 },
  { name: 'Thai', zero: 0x0e50 },
  { name: 'Fullwidth', zero: 0xff10 },
];

function inScript(ascii: string, zero: number): string {
  return [...ascii]
    .map((character) =>
      /[0-9]/.test(character) ? String.fromCharCode(zero + Number(character)) : character,
    )
    .join('');
}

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
