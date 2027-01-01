import assert from 'node:assert/strict';
import test from 'node:test';

import { claimPins, pinBox } from '../src/shared/browser-claims.ts';

const block = (text: string, x: number, y: number, w = 120, h = 18) => ({ text, x, y, w, h });

/* A pin that points at the wrong row is worse than no pin: the record holds a rectangle per block,
   and a claim gets a pin only when the record holds that claim word for word. */
test('a claim gets a pin only where the page record holds it', () => {
  const record = {
    blocks: [
      block('Turkish Airlines · TK 691', 40, 410),
      block('$779', 520, 410),
      block('Prices include taxes and fees', 40, 640),
    ],
  };
  const pins = claimPins(record, [
    '$779',
    'Turkish Airlines · TK 691',
    'A fact the page never said',
  ]);
  assert.equal(pins.length, 2);
  assert.deepEqual(
    pins.map((pin) => pin.claim),
    ['$779', 'Turkish Airlines · TK 691'],
  );
  assert.equal(pins[0]!.y, 410);
});

test('a claim with no recorded block gets no pin at all', () => {
  const pins = claimPins({ blocks: [block('Find your flight', 10, 20)] }, ['Cairo to Chicago']);
  assert.deepEqual(pins, []);
});

/* Whitespace is the page's business, not the claim's: the same sentence with a line break in it is
   still the same sentence. */
test('a claim matches its block when only the spacing differs', () => {
  const pins = claimPins({ blocks: [block('1 stop · 13h 20m', 10, 20)] }, ['1  stop ·  13h 20m']);
  assert.equal(pins.length, 1);
});

/* Two claims naming one block are one pin, not two drawn on top of each other. */
test('one block carries one pin however many claims name it', () => {
  const pins = claimPins({ blocks: [block('$779', 10, 20)] }, ['$779', ' $779 ']);
  assert.equal(pins.length, 1);
});

/* The pin is the block scaled into the picture, and a block outside the page is dropped rather
   than clamped onto an edge it does not belong to. */
test("a pin is placed by the picture's scale and never clamped", () => {
  const page = { width: 1000, height: 2000 };
  const box = { width: 500, height: 500 };
  const placed = pinBox(block('$779', 100, 400, 80, 20), page, box);
  assert.deepEqual(placed, { left: 25, top: 100, width: 20, height: 5 });
  assert.equal(pinBox(block('$779', -10, 0), page, box), undefined);
  assert.equal(pinBox(block('$779', 0, 0), { width: 0, height: 0 }, box), undefined);
});
