import assert from 'node:assert/strict';
import test from 'node:test';
import { byteLength, capOutput } from '../src/shared/output-cap.ts';

test('output under the cap is returned unchanged', () => {
  const result = capOutput('hello', 100);
  assert.deepEqual(result, { text: 'hello', truncated: false, bytes: 5 });
});

test('output over the cap is cut and marked', () => {
  const result = capOutput('x'.repeat(500), 120);
  assert.equal(result.truncated, true);
  assert.ok(result.text.endsWith('[output truncated]'));
  assert.ok(byteLength(result.text) <= 120);
});

test('a cut never splits a multi-byte character', () => {
  const text = 'مرحبا '.repeat(60);
  const result = capOutput(text, 100);
  assert.equal(result.truncated, true);
  assert.ok(byteLength(result.text) <= 100);
  assert.doesNotMatch(result.text, /\uFFFD/);
  assert.equal(byteLength(result.text), byteLength(result.text.normalize('NFC')));
});

test('the original size is reported so the record shows what was lost', () => {
  const result = capOutput('y'.repeat(1000), 200);
  assert.equal(result.bytes, 1000);
});

test('a cap that is not a positive whole number is refused', () => {
  assert.throws(() => capOutput('a', 0), /whole number/);
  assert.throws(() => capOutput('a', 1.5), /whole number/);
});

test('a cap smaller than the marker still returns marked output', () => {
  const result = capOutput('z'.repeat(100), 5, '!');
  assert.equal(result.truncated, true);
  assert.ok(byteLength(result.text) <= 5);
});
