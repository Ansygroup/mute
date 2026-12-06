import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultTrim, trimToolResult } from '../src/shared/tool-result-trim.ts';

const small = { maxChars: 100, headChars: 30, tailChars: 20 };

test('a short result is kept whole and nothing needs saving', () => {
  const out = trimToolResult('short', 'r.txt', small);
  assert.deepEqual(out, {
    text: 'short',
    trimmed: false,
    originalChars: 5,
    omittedChars: 0,
    keepOriginal: false,
  });
});

test('a result exactly at the limit is kept whole', () => {
  const text = 'a'.repeat(100);
  assert.equal(trimToolResult(text, 'r.txt', small).trimmed, false);
});

test('a long result keeps its start and end and names the file', () => {
  const text = `${'S'.repeat(30)}${'m'.repeat(200)}${'E'.repeat(20)}`;
  const out = trimToolResult(text, 'out/r1.txt', small);
  assert.equal(out.trimmed, true);
  assert.equal(out.keepOriginal, true);
  assert.equal(out.omittedChars, 200);
  assert.ok(out.text.startsWith('S'.repeat(30)));
  assert.ok(out.text.endsWith('E'.repeat(20)));
  assert.ok(out.text.includes('200 characters left out'));
  assert.ok(out.text.includes('out/r1.txt'));
  assert.ok(!out.text.includes('m'.repeat(10)));
});

test('the numbers add up: kept plus omitted is the original', () => {
  const text = 'x'.repeat(5000);
  const out = trimToolResult(text, 'r.txt');
  assert.equal(out.omittedChars + defaultTrim.headChars + defaultTrim.tailChars, out.originalChars);
});

test('options that keep more than the limit allows do not trim at all', () => {
  const out = trimToolResult('y'.repeat(500), 'r.txt', {
    maxChars: 100,
    headChars: 80,
    tailChars: 80,
  });
  assert.equal(out.trimmed, false);
  assert.equal(out.text.length, 500);
});

test('an empty result is kept as it is', () => {
  assert.equal(trimToolResult('', 'r.txt').text, '');
});
