import assert from 'node:assert/strict';
import test from 'node:test';
import { fold, same } from '../src/server/memory-tree.ts';

test('Arabic variants fold to one key', () => {
  assert.equal(fold('الإسكندرية'), fold('الاسكندريه'));
  assert.equal(fold('مُصطفى'), fold('مصطفي'));
  assert.equal(fold('القــاهرة'), fold('القاهرة'));
  assert.equal(fold('مدرسة'), fold('مدرسه'));
  assert.equal(fold('آمن'), fold('امن'));
  assert.equal(fold('أحمد'), fold('احمد'));
  assert.ok(same('يسكن في الإسكندرية', 'يسكن في الاسكندريه'));
});

test('Latin folding is unchanged', () => {
  assert.equal(fold('Café'), 'cafe');
  assert.equal(fold('Hello   World'), 'hello world');
});
