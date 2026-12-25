import assert from 'node:assert/strict';
import test from 'node:test';
import { audit, licenceIds, parseCargo } from '../scripts/check-crate-notices.mjs';

// The gate that would have caught windows-client/: a crate declared a licence, no text existed and
// no record named it, and nothing failed because nothing looked. These cases are the rule itself,
// not a repository, so a red here means the rule changed, not that a file moved.

const empty = { records: new Map(), notices: '', licences: new Set(['MIT']) };

test('a crate with a record and a text passes', () => {
  const { failures, checked } = audit({
    ...empty,
    crates: [{ name: 'hand', path: 'hand/Cargo.toml', licence: 'MIT' }],
    records: new Map([['hand', '# hand\n\nMIT.']]),
  });
  assert.deepEqual(failures, []);
  assert.equal(checked, 1);
});

test('a crate with no record and no notices line fails by name', () => {
  const { failures } = audit({
    ...empty,
    crates: [{ name: 'mute-windows-hand', path: 'windows-client/Cargo.toml', licence: 'MIT' }],
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /mute-windows-hand \(windows-client\/Cargo\.toml\)/);
  assert.match(failures[0], /desktop\/licenses\/mute-windows-hand\.md/);
});

test('a line in the notices is a record too', () => {
  const { failures } = audit({
    ...empty,
    crates: [{ name: 'hand', path: 'hand/Cargo.toml', licence: 'MIT' }],
    notices: '- hand, MIT License, Copyright (c) 2026 Ansygroup.',
  });
  assert.deepEqual(failures, []);
});

test('a declared licence with no text fails even when a record exists', () => {
  const { failures } = audit({
    ...empty,
    crates: [{ name: 'hand', path: 'hand/Cargo.toml', licence: 'MIT' }],
    records: new Map([['hand', 'MIT']]),
    licences: new Set(),
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /LICENSES\/MIT\.txt does not exist/);
});

test('a dual licence needs both texts', () => {
  const { failures } = audit({
    ...empty,
    crates: [{ name: 'hand', path: 'hand/Cargo.toml', licence: 'MIT OR Apache-2.0' }],
    records: new Map([['hand', 'MIT OR Apache-2.0']]),
    licences: new Set(['MIT']),
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /LICENSES\/Apache-2\.0\.txt/);
});

test('a record that does not name the new licence fails', () => {
  const { failures } = audit({
    ...empty,
    crates: [{ name: 'hand', path: 'hand/Cargo.toml', licence: 'MIT OR Apache-2.0' }],
    records: new Map([['hand', 'MIT only, written when the crate was MIT alone.']]),
    licences: new Set(['MIT', 'Apache-2.0']),
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /does not name Apache-2\.0/);
});

test('a crate with no licence field is not checked', () => {
  const { failures, checked } = audit({
    ...empty,
    crates: [{ name: 'scratch', path: 'scratch/Cargo.toml', licence: undefined }],
  });
  assert.deepEqual(failures, []);
  assert.equal(checked, 0);
});

test('the Cargo.toml fields are read from [package], not from a dependency', () => {
  const text = [
    '[package]',
    'name = "hand"',
    'version = "0.1.0"',
    'license = "MIT"',
    '',
    '[dependencies]',
    'serde_json = "1"',
    '',
    '[dev-dependencies]',
    'name = "not-this"',
  ].join('\n');
  assert.deepEqual(parseCargo(text), { name: 'hand', licence: 'MIT' });
});

test('a Cargo.toml with no [package] section yields nothing', () => {
  assert.deepEqual(parseCargo('[workspace]\nmembers = ["a"]\n'), {});
});

test('an SPDX expression is split into ids, and an exception is not a file', () => {
  assert.deepEqual(licenceIds('MIT OR Apache-2.0'), ['MIT', 'Apache-2.0']);
  assert.deepEqual(licenceIds('(MIT AND BSD-3-Clause)'), ['MIT', 'BSD-3-Clause']);
  assert.deepEqual(licenceIds('Apache-2.0 WITH LLVM-exception'), ['Apache-2.0']);
  /*
   * The shorthand a great many crates actually write. It is not a licence id and there is no file
   * that could ever be named after it, so a gate that reads it as one refuses a tree that is right.
   */
  assert.deepEqual(licenceIds('MIT/Apache-2.0'), ['MIT', 'Apache-2.0']);
  assert.deepEqual(licenceIds('MIT/Apache-2.0 OR BSD-3-Clause'), [
    'MIT',
    'Apache-2.0',
    'BSD-3-Clause',
  ]);
  assert.deepEqual(licenceIds('(MIT OR Apache-2.0) AND BSD-3-Clause'), [
    'MIT',
    'Apache-2.0',
    'BSD-3-Clause',
  ]);
});
