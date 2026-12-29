import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { adoptDataRoot, dataFolderName, previousDataFolderName } from '../main/data-root.mjs';

/*
 * What these tests hold is not a folder name. It is that a person who has been using Mute finds their
 * threads, schedules and keys after an update: the profile is under the name the app used to carry,
 * and a build that only looked at the new name would open on an empty one and say nothing.
 */

const appData = () => mkdtempSync(join(tmpdir(), 'mute-app-data-'));

const profile = (root, name) => {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'marker'), name);
  return directory;
};

test('a fresh install is pointed at the new name and nothing is created', () => {
  const root = appData();
  assert.equal(adoptDataRoot({ appData: root }), join(root, dataFolderName(false)));
  assert.equal(existsSync(join(root, dataFolderName(false))), false);
  assert.equal(existsSync(join(root, previousDataFolderName(false))), false);
});

test('a profile under the previous name is moved once, with what is inside it', () => {
  const root = appData();
  const previous = profile(root, previousDataFolderName(false));
  assert.equal(adoptDataRoot({ appData: root }), join(root, dataFolderName(false)));
  assert.equal(existsSync(join(root, dataFolderName(false), 'marker')), true);
  assert.equal(
    readFileSync(join(root, dataFolderName(false), 'marker'), 'utf8'),
    previousDataFolderName(false),
  );
  assert.equal(existsSync(previous), false);
});

test('a profile already under the new name wins, and the old one is left alone', () => {
  const root = appData();
  const current = profile(root, dataFolderName(false));
  const previous = profile(root, previousDataFolderName(false));
  assert.equal(adoptDataRoot({ appData: root }), current);
  assert.equal(readFileSync(join(current, 'marker'), 'utf8'), 'Mute');
  assert.equal(readFileSync(join(previous, 'marker'), 'utf8'), previousDataFolderName(false));
});

test('a move that fails keeps the old profile in use rather than an empty new one', () => {
  const root = appData();
  const previous = profile(root, previousDataFolderName(false));
  const renamed = adoptDataRoot({
    appData: root,
    rename: () => {
      throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
    },
  });
  assert.equal(renamed, previous);
  assert.equal(existsSync(join(previous, 'marker')), true);
  assert.equal(existsSync(join(root, dataFolderName(false))), false);
});

test('the test install moves its own folder, not the real profile', () => {
  const root = appData();
  const previous = profile(root, previousDataFolderName(true));
  assert.notEqual(previousDataFolderName(true), previousDataFolderName(false));
  assert.equal(adoptDataRoot({ appData: root, testInstall: true }), join(root, 'mute Setup Test'));
  assert.equal(existsSync(previous), false);
  assert.equal(existsSync(join(root, dataFolderName(false))), false);
});
