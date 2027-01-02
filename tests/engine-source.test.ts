import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { engineSourcePathsFor, engineSourceBuiltPaths } from '../desktop/scripts/engine-source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// #1070 renamed LICENSE to LICENSES/Apache-2.0.txt and NOTICE to THIRD-PARTY-NOTICES.md while the
// Copy list still named the old two. The first thing that noticed was the Windows release build for
// Mute-v0.10.25, after a tag was pushed. A path that is gone fails here instead.
test('every path the packaged engine copies exists', () => {
  const built = new Set(engineSourceBuiltPaths);
  const missing = engineSourcePathsFor('win32').filter(
    (path) => !built.has(path) && !existsSync(join(root, path)),
  );
  assert.deepEqual(missing, []);
});

test('the copy list still carries the licence and the notices', () => {
  const paths = engineSourcePathsFor();
  assert.ok(paths.includes('LICENSES'), 'the Apache text is not copied into the app');
  assert.ok(paths.includes('THIRD-PARTY-NOTICES.md'), 'the notices are not copied into the app');
});

/*
 * The preparation child and the core it imports have to travel together. They were split across two
 * trees - the child forked out of the app, the core shipped in the engine - so the package carried
 * one half and the app looked for both, and a packaged install died on its first import with exit 1
 * and nothing else. A path in the list is not enough: the file the child imports has to be in it.
 */
test('the image child and the core it imports are both in the engine', () => {
  const paths = engineSourcePathsFor('win32');
  assert.ok(paths.includes('desktop/main/prepare-image.mjs'), 'the child is not in the engine');
  assert.ok(
    paths.includes('desktop/runtime/prepare-image-core.mjs'),
    'the core the child imports is not in the engine',
  );
  const child = join(root, 'desktop/main/prepare-image.mjs');
  const imported = /from '([^']*prepare-image-core\.mjs)'/.exec(readFileSync(child, 'utf8'))?.[1];
  assert.ok(imported, 'the child no longer imports the core, so this test cannot guard it');
  assert.ok(
    paths.includes(join('desktop/main', imported).replaceAll('\\', '/')),
    `the child imports ${imported} and the engine does not carry it`,
  );
});
