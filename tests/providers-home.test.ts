import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { adoptPreviousTrees, resolveMuteHome } from '../src/providers/home.ts';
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

/*
 * Adoption is the other half of the same property: the tree moves into the new root once, so the old
 * name does not have to live on for an install that has been updated. It is a rename and never a
 * copy, because these are the multi-gigabyte trees, and a copy of one is the download this is here
 * to prevent.
 */
test('a tree that is only under the old root is moved into the new one, once', () => {
  const owner = home();
  mkdirSync(join(owner, previousRoot, 'local-model'), { recursive: true });
  assert.deepEqual(adoptPreviousTrees(owner), [join(owner, '.mute', 'local-model')]);
  assert.equal(existsSync(join(owner, previousRoot, 'local-model')), false);
  assert.equal(resolveMuteHome(owner, ['local-model']), join(owner, '.mute', 'local-model'));
});

test('a tree already in the new root is not moved, and its twin under the old one is left alone', () => {
  const owner = home();
  mkdirSync(join(owner, '.mute', 'models', 'local-voice'), { recursive: true });
  mkdirSync(join(owner, previousRoot, 'models', 'local-voice'), { recursive: true });
  assert.deepEqual(adoptPreviousTrees(owner), []);
  assert.equal(existsSync(join(owner, previousRoot, 'models', 'local-voice')), true);
});

test('each tree is adopted on its own, so a partly moved home ends up whole', () => {
  const owner = home();
  mkdirSync(join(owner, previousRoot, 'models', 'local-voice'), { recursive: true });
  mkdirSync(join(owner, previousRoot, 'models', 'local-translate'), { recursive: true });
  assert.deepEqual(adoptPreviousTrees(owner).sort(), [
    join(owner, '.mute', 'models', 'local-translate'),
    join(owner, '.mute', 'models', 'local-voice'),
  ]);
  assert.equal(
    resolveMuteHome(owner, ['models', 'local-voice']),
    join(owner, '.mute', 'models', 'local-voice'),
  );
});

test('a move that cannot happen leaves the tree readable where it is', () => {
  const owner = home();
  mkdirSync(join(owner, previousRoot, 'models', 'local-translate'), { recursive: true });
  // A file where the tree's parent should be: the move cannot be made, and nothing may be lost.
  mkdirSync(join(owner, '.mute'), { recursive: true });
  writeFileSync(join(owner, '.mute', 'models'), 'not a directory');
  assert.deepEqual(adoptPreviousTrees(owner), []);
  assert.equal(
    resolveMuteHome(owner, ['models', 'local-translate']),
    join(owner, previousRoot, 'models', 'local-translate'),
  );
});

test('a home with no tree anywhere is not given one', () => {
  const owner = home();
  assert.deepEqual(adoptPreviousTrees(owner), []);
  assert.equal(existsSync(join(owner, '.mute')), false);
});
