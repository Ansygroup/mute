import assert from 'node:assert/strict';
import test from 'node:test';
import { createMaskedText } from '../main/masked-text.mjs';

/*
 * The masker was rebuilt on every status update and every diagnostic, and the profile of a frozen
 * first launch puts 2,672 ms inside it - in the diagnostic that was trying to report the freeze. It is
 * now kept. These cases hold the two halves of that: it is built once while the set is steady, and it
 * is rebuilt the moment the set grows, because the engine's token, the database password and the vault
 * key are all added to `knownSecrets` after this has already been called, and a masker frozen on the
 * first call would never mask them.
 */

const literal = (value) => [value, '[redacted]'];

function spyMasker() {
  const seen = [];
  const create = (entries) => {
    const values = entries.map(([value]) => value);
    return (text) => {
      seen.push(text.length);
      let result = text;
      for (const value of values) result = result.replaceAll(value, '[redacted]');
      return result;
    };
  };
  return { seen, create };
}

function maskerOver(entries) {
  const spy = spyMasker();
  const list = [...entries];
  const masked = createMaskedText({ literals: () => list, createMasker: spy.create });
  return { masked, spy, list };
}

test('the masker is built once while the set is steady', () => {
  const { masked, spy } = maskerOver([literal('secret-value')]);
  for (let index = 0; index < 50; index += 1) masked.bounded(`line ${index}`);
  assert.equal(masked.builds, 1, 'one build for fifty calls');
  assert.equal(spy.seen.length, 50, 'every call still masks');
});

test('a secret that arrives after the first call is masked on the next one', () => {
  const { masked, list } = maskerOver([literal('from-the-environment')]);
  assert.equal(masked.bounded('value from-the-environment'), 'value [redacted]');
  list.push(literal('engine-auth-token-abc'));
  assert.equal(
    masked.bounded('value engine-auth-token-abc'),
    'value [redacted]',
    'the engine token is added after startup and must be masked from then on',
  );
  assert.equal(masked.builds, 2, 'the set grew, so it rebuilt once');
});

test('a large value is scanned only up to the text that is kept', () => {
  const { masked, spy } = maskerOver([literal('secret-value')]);
  const big = 'x'.repeat(256 * 1024);
  const result = masked.bounded(big, 2000);
  assert.equal(result.length, 2000, 'the kept text is the limit');
  assert.ok(
    spy.seen[0] < 8192,
    `masked ${spy.seen[0]} characters to keep 2000; the scan must be bounded by what is kept`,
  );
});

test('a literal that straddles the cut is masked, not left half-written in the kept text', () => {
  const secret = 'S'.repeat(40);
  const { masked } = maskerOver([literal(secret)]);
  const result = masked.bounded(`${'a'.repeat(1990)}${secret}tail`, 2000);
  assert.ok(!result.includes('S'), 'no part of the straddling literal survives');
});

test('a longer literal arriving later cannot lose its head across the cut', () => {
  const { masked, list } = maskerOver([literal('short')]);
  masked.bounded('warm the masker up');
  const long = 'L'.repeat(300);
  list.push(literal(long));
  const result = masked.bounded(`${'a'.repeat(1950)}${long}tail`, 2000);
  assert.ok(!result.includes('L'), 'the rebuild took the longer literal into the overlap');
});

test('text under the limit is masked exactly as before', () => {
  const { masked } = maskerOver([literal('C:\\Users\\runner'), literal('sk-live-abc123')]);
  assert.equal(
    masked.bounded('at C:\\Users\\runner and sk-live-abc123'),
    'at [redacted] and [redacted]',
  );
});
