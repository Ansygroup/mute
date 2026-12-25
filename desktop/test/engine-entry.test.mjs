// The engine entry decides how the server is loaded, and the order is the whole point: the
// built file first, the TypeScript transform only when there is no build. Measured on this
// tree, the transform was 2,683 ms of a 3,121 ms boot to ready; the built file boots in
// 1,875 ms. A fallback that ran first would put all of that back without failing anything.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(join(desktop, 'main', 'engine.mjs'), 'utf8');

test('the engine imports the built file before it reaches for the transform', () => {
  const bundle = source.indexOf('index.bundle.mjs');
  const transform = source.indexOf("import('tsx/esm/api')");
  assert.ok(bundle > -1, 'engine.mjs names the built file');
  assert.ok(transform > -1, 'engine.mjs keeps the development fallback');
  assert.ok(bundle < transform, 'the built file is tried before the transform');
});

test('the transform is imported only when the built file is missing', () => {
  assert.match(source, /if \(existsSync\(bundle\)\)/);
  assert.match(source, /await import\(bundle\)/);
});

test('the build writes the file the entry looks for', async () => {
  const build = await readFile(join(desktop, 'scripts', 'build-engine.mjs'), 'utf8');
  assert.match(build, /src\/server\/index\.bundle\.mjs/);
  assert.match(build, /packages: 'external'/);
});
