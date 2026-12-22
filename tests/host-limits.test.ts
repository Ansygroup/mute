import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { containerBrowserOptions } from '../src/providers/container-browser/config.ts';
import { formatMemoryLimit, hostMemoryLimit, parseMemoryLimit } from '../scripts/host-limits.ts';

// The Compose defaults are the ones a machine of 8 GB or less gets without anyone choosing a value,
// So they have to be small enough to leave the host room and, for the browser, small enough to turn
// The two-session mode on. A direct `docker compose up` must never hand one container the whole host.

const compose = await readFile(fileURLToPath(new URL('../compose.yaml', import.meta.url)), 'utf8');

function composeDefault(name: string): number {
  const match = new RegExp(`\\$\\{${name}:-([^}]+)\\}`).exec(compose);
  if (!match?.[1]) throw new Error(`${name} has no default in compose.yaml.`);
  return parseMemoryLimit(match[1]);
}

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

test('a direct Compose run gets a browser ceiling that turns the session cap on', () => {
  const options = containerBrowserOptions('/data', 'x64', composeDefault('MUTE_BROWSER_MEMORY'));
  assert.equal(options.maxLiveSessions, 2);
  assert.equal(options.evictIdleMs, 15_000);
});

test('both Compose defaults fit a machine of 8 GB or less', () => {
  assert.ok(composeDefault('MUTE_BROWSER_MEMORY') < 2 * gib);
  assert.ok(composeDefault('MUTE_WORKSPACE_MEMORY') <= 2 * gib);
});
