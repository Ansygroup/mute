import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noKeyForSizeBody, sizeRefusalBody } from '../src/shared/free-tier.ts';

/*
 * A request too large for every free road is not a provider being busy. Measured 2026-12-24 on a
 * keyless build: the request was 4,990 characters, the only keyless road takes 27, and the app said
 * every provider was busy and to try again in five minutes. Nothing was busy and no wait would have
 * helped, so these pin that the two causes never share a sentence.
 */
const busy = /busy|cooling|try again in/i;

test('a size refusal names the size and the largest road, and never says busy', () => {
  const body = sizeRefusalBody(4990, { name: 'pollinations', requestChars: 27 });
  assert.match(body.error.message, /4,990 characters/);
  assert.match(body.error.message, /pollinations/);
  assert.match(body.error.message, /takes 27/);
  assert.doesNotMatch(body.error.message, busy);
  assert.equal(body.error.code, 'too_large');
});

test('a size refusal with no road to name still says why, and still never says busy', () => {
  const body = sizeRefusalBody(12000);
  assert.match(body.error.message, /12,000 characters/);
  assert.doesNotMatch(body.error.message, busy);
  assert.match(body.error.message, /Add a key in Settings/);
});

/*
 * Row 0: the person has no key at all, so the free road is the only road and it refuses the size.
 * The missing key is the constraint; telling them their request is too long invites them to shorten
 * a message that cannot be made to fit, which is the same defect as telling them to wait.
 */
test('no key and a size refusal leads with the key, never with shortening', () => {
  const body = noKeyForSizeBody({ name: 'pollinations', requestChars: 27 }, true);
  assert.match(body.error.message, /add a key in Settings/);
  assert.match(body.error.message, /or use the local model/);
  assert.match(body.error.message, /takes 27 characters/);
  assert.doesNotMatch(body.error.message, /busy/i);
  assert.doesNotMatch(body.error.message, /shorten/i);
  assert.doesNotMatch(body.error.message, /characters and the largest/i);
  assert.equal(body.error.code, 'no_key');
});

test('with no local model to offer, the sentence does not invent one', () => {
  const body = noKeyForSizeBody(undefined, false);
  assert.match(body.error.message, /add a key in Settings\./);
  assert.doesNotMatch(body.error.message, /local model/);
  assert.match(body.error.message, /cannot go through them/);
});
