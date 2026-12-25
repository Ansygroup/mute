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

test('the signal is checked before the bundle is looked for', () => {
  const signal = source.indexOf("process.env.MUTE_ENGINE_SOURCE === '1'");
  const exists = source.indexOf('existsSync(bundle)');
  assert.ok(signal > -1, 'engine.mjs reads MUTE_ENGINE_SOURCE');
  assert.ok(exists > -1, 'engine.mjs still falls back to the built file');
  assert.ok(signal < exists, 'the signal is read before anything asks whether a bundle exists');
});

test('the source is taken when the signal is set, even with a bundle present', () => {
  // `fromSource || !existsSync(bundle)` is the shape: a set variable wins over an existing bundle,
  // which is the case that used to run the last build instead of the edit.
  assert.match(source, /if \(fromSource \|\| !existsSync\(bundle\)\)/);
  assert.match(source, /await import\('..\/..\/src\/server\/index\.ts'\)/);
});

test('desktop:dev is the run that sets the signal, and it does so portably', async () => {
  const scripts = JSON.parse(await readFile(join(desktop, '..', 'package.json'), 'utf8')).scripts;
  assert.match(scripts['desktop:dev'], /dev-start\.mjs/);
  const start = await readFile(join(desktop, 'scripts', 'dev-start.mjs'), 'utf8');
  assert.match(start, /MUTE_ENGINE_SOURCE: '1'/);
});

test('the build writes the file the entry looks for', async () => {
  const build = await readFile(join(desktop, 'scripts', 'build-engine.mjs'), 'utf8');
  assert.match(build, /src\/server\/index\.bundle\.mjs/);
  assert.match(build, /packages: 'external'/);
});
