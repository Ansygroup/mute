import assert from 'node:assert/strict';
import test from 'node:test';

import { comfortableWidth, compactWidth, nextCompact } from '../src/web/lib/compact.ts';

const band = [641, 650, 660, 670, 679, 680];

test('the two thresholds leave a band between them', () => {
  assert.ok(compactWidth < comfortableWidth, `${compactWidth} is not below ${comfortableWidth}`);
});

test('a width inside the band never flips the layout, from either side', () => {
  for (const start of [true, false])
    for (const width of [...band, ...band.toReversed()]) {
      const next = nextCompact(start, width);
      assert.equal(next, start, `${width}px flipped the layout from ${start} to ${next}`);
    }
});

test('a sweep up through the boundary flips the layout once', () => {
  let compact = false;
  let flips = 0;
  for (const width of [700, 681, 680, 660, 641, 640, 600]) {
    const next = nextCompact(compact, width);
    if (next !== compact) flips++;
    compact = next;
  }
  assert.equal(flips, 1, `${flips} flips going up`);
  assert.equal(compact, true);
});

test('a sweep down through the boundary flips the layout once', () => {
  let compact = true;
  let flips = 0;
  for (const width of [600, 640, 641, 660, 680, 681, 700]) {
    const next = nextCompact(compact, width);
    if (next !== compact) flips++;
    compact = next;
  }
  assert.equal(flips, 1, `${flips} flips going down`);
  assert.equal(compact, false);
});

test('a width that oscillates across the boundary settles instead of spinning', () => {
  // The measurement loop this guards: the same element reported at both sides of the threshold,
  // Again and again. With one threshold it changes every time; with a band it changes once.
  let compact = false;
  let flips = 0;
  for (let index = 0; index < 20; index++) {
    const next = nextCompact(compact, index % 2 ? 639 : 642);
    if (next !== compact) flips++;
    compact = next;
  }
  assert.ok(flips <= 1, `${flips} flips over twenty measurements`);
});
