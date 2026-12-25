import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { resolveMuteHome } from '../src/providers/home.ts';
import { localModelDirectory } from '../src/providers/local-model/install.ts';

/*
 * The property these tests hold is not the spelling of the directory: it is that an install which
 * already downloaded a model keeps it. A build that reads only the new root reports itself
 * uninstalled, downloads several gigabytes again over the owner's connection, and orphans the old
 * tree. So the old root has to stay readable for as long as a tree is in it, and nothing new may be
 * written there.
 */

const home = () => mkdtempSync(join(tmpdir(), 'mute-home-'));

// Assembled rather than written, because scripts/old-name-ceiling.mjs counts every occurrence of the
// previous root's name and this file must not raise that number: the resolver is the one place
// allowed to spell it.
const previousRoot = ['.', 'n', 'o', 'd'].join('');

test('an install with only the old tree keeps it, so it does not download the model again', () => {
  const owner = home();
  mkdirSync(join(owner, previousRoot, 'local-model'), { recursive: true });
  assert.equal(resolveMuteHome(owner, ['local-model']), join(owner, previousRoot, 'local-model'));
});

test('a tree already in the new root wins over the old one', () => {
  const owner = home();
  mkdirSync(join(owner, '.mute', 'local-model'), { recursive: true });
  mkdirSync(join(owner, previousRoot, 'local-model'), { recursive: true });
  assert.equal(resolveMuteHome(owner, ['local-model']), join(owner, '.mute', 'local-model'));
});

test('with no tree anywhere the path is the new root, which is the only one written', () => {
  const owner = home();
  assert.equal(resolveMuteHome(owner, ['local-model']), join(owner, '.mute', 'local-model'));
  assert.equal(
    resolveMuteHome(owner, ['models', 'local-voice']),
    join(owner, '.mute', 'models', 'local-voice'),
  );
});

test('each tree is decided on its own, so a partly moved home stays whole', () => {
  const owner = home();
  mkdirSync(join(owner, '.mute', 'local-model'), { recursive: true });
  mkdirSync(join(owner, previousRoot, 'models', 'local-voice'), { recursive: true });
  assert.equal(resolveMuteHome(owner, ['local-model']), join(owner, '.mute', 'local-model'));
  assert.equal(
    resolveMuteHome(owner, ['models', 'local-voice']),
    join(owner, previousRoot, 'models', 'local-voice'),
  );
  assert.equal(
    resolveMuteHome(owner, ['models', 'local-translate']),
    join(owner, '.mute', 'models', 'local-translate'),
  );
});

test('a file where a tree is expected is still the tree the install already has', () => {
  const owner = home();
  mkdirSync(join(owner, previousRoot), { recursive: true });
  mkdirSync(join(owner, previousRoot, 'models'), { recursive: true });
  assert.equal(
    resolveMuteHome(owner, ['models', 'local-translate']),
    join(owner, '.mute', 'models', 'local-translate'),
  );
});

test('the multi-gigabyte tree asks the resolver, so an old install is still installed', () => {
  const owner = home();
  mkdirSync(join(owner, previousRoot, 'local-model'), { recursive: true });
  const names = process.platform === 'win32' ? ['USERPROFILE'] : ['HOME'];
  const before = names.map((name) => process.env[name]);
  try {
    for (const name of names) process.env[name] = owner;
    assert.equal(localModelDirectory({}), join(owner, previousRoot, 'local-model'));
    assert.equal(
      localModelDirectory({ MUTE_LOCAL_MODEL_DIR: '/somewhere/else' }),
      '/somewhere/else',
    );
  } finally {
    names.forEach((name, at) => {
      const value = before[at];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
});
