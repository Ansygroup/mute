import assert from 'node:assert/strict';
import test from 'node:test';
import { earlierResultCharacters } from '../src/providers/pi/compression.ts';

/* Cap on earlier tool results: min(8000, max(512, floor(contextWindow * 0.02) * 4)) characters.
   Owner decision (D3, 2026-12-01): keep it. Catalog models (1,050,000 / 262,144 / 128,000 tokens)
   all reach the 8000-character ceiling (about 2000 tokens, under 2% of their windows); small
   windows scale down to the 512 floor. */

test('a 128,000-token or larger window returns exactly 8000', () => {
  for (const window of [128_000, 262_144, 1_050_000]) {
    assert.equal(earlierResultCharacters(window), 8000, String(window));
  }
});

test('a small window returns between 512 and 8000', () => {
  for (const window of [0, 2048, 4096, 8192, 25_000, 64_000]) {
    const cap = earlierResultCharacters(window);
    assert.ok(cap >= 512 && cap <= 8000, `${window} -> ${cap}`);
  }
  assert.equal(earlierResultCharacters(4096), 512);
  assert.equal(earlierResultCharacters(8192), 652);
});
