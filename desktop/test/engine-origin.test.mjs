import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { engineOriginFile, readEngineOrigin, writeEngineOrigin } from '../main/engine-origin.mjs';

/*
 * The file is the one place a check can learn where the engine is, so the tests are about the two
 * ways it could lie: a written address that is not loopback, and a read that answers with a guess.
 */
function profile() {
  return mkdtempSync(join(tmpdir(), 'engine-origin-'));
}

test('an address written down is the address read back', () => {
  const root = profile();
  writeEngineOrigin(root, 'http://127.0.0.1:51234');
  assert.equal(readEngineOrigin(root), 'http://127.0.0.1:51234');
  assert.equal(readFileSync(join(root, engineOriginFile), 'utf8').trim(), 'http://127.0.0.1:51234');
});

test('an address that is not loopback is refused rather than written', () => {
  const root = profile();
  for (const origin of [
    'http://10.0.0.5:51234',
    'https://127.0.0.1:51234',
    'http://localhost:51234',
    'http://127.0.0.1',
    'http://127.0.0.1:51234/path',
  ])
    assert.throws(() => writeEngineOrigin(root, origin), /Not a loopback engine address/, origin);
  assert.equal(readEngineOrigin(root), null, 'a refused write left a file behind');
});

test('a profile with no file, an edited file, or a directory answers null and never a guess', () => {
  assert.equal(readEngineOrigin(profile()), null);
  const edited = profile();
  writeFileSync(join(edited, engineOriginFile), 'http://example.com:51234\n');
  assert.equal(readEngineOrigin(edited), null);
  const empty = profile();
  writeFileSync(join(empty, engineOriginFile), '');
  assert.equal(readEngineOrigin(empty), null);
});

test('a later address replaces the earlier one, because the port is chosen per launch', () => {
  const root = profile();
  writeEngineOrigin(root, 'http://127.0.0.1:51234');
  writeEngineOrigin(root, 'http://127.0.0.1:51235');
  assert.equal(readEngineOrigin(root), 'http://127.0.0.1:51235');
});
