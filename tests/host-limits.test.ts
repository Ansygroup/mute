import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMemoryLimit, hostMemoryLimit, parseMemoryLimit } from '../scripts/host-limits.ts';

const gib = 1024 ** 3;
const eight = 8 * 1000 ** 3;

test('a memory limit follows the daemon down to an eighth of its memory', () => {
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('8g'), eight)), '1g');
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('8g'), 16 * gib)), '2g');
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('8g'), 32 * gib)), '4g');
});

test('a limit above the default is never raised on a large host', () => {
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('8g'), 64 * gib)), '8g');
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('512m'), 64 * gib)), '512m');
});

test('a smaller host wins over a larger request', () => {
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('32g'), eight)), '1g');
});

test('an unknown host size leaves the requested limit alone', () => {
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('8g'), Number.NaN)), '8g');
  assert.equal(formatMemoryLimit(hostMemoryLimit(parseMemoryLimit('8g'), 0)), '8g');
});

test('a size that is not a memory limit is refused instead of guessed', () => {
  assert.throws(() => parseMemoryLimit('eight'), /not a memory size/);
  assert.throws(() => parseMemoryLimit('0g'), /larger than zero/);
});
