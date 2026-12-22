import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// The driver of the packaged engine is a script rather than a typed module, so its shape is named here.
const { engineSourcePathsFor, engineSourceBuiltPaths } =
  (await import('../desktop/scripts/engine-source.mjs')) as unknown as {
    engineSourcePathsFor: (platform?: string) => string[];
    engineSourceBuiltPaths: string[];
  };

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
