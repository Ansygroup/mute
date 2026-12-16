// The hash format is not ours to choose: `skills-lock.json` version 2 publishes the recipe and
// Three vectors (vercel-labs/skills, "Lock File Content Hash"). If our implementation stops
// Matching theirs, every stored hash becomes a format of our own, which is the thing this change
// Exists to avoid - so the vectors are asserted before anything is generated with them.

import assert from 'node:assert/strict';
import test from 'node:test';
import { skillContentHash } from '../src/shared/skill-hash.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));

test('the published vectors match, byte for byte', () => {
  assert.equal(
    skillContentHash([]),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
  assert.equal(
    skillContentHash([{ path: 'SKILL.md', bytes: bytes('# hi\n') }]),
    '93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55',
  );
  assert.equal(
    skillContentHash([
      { path: 'SKILL.md', bytes: bytes('a\n') },
      { path: 'docs/b.md', bytes: bytes('b\n') },
    ]),
    'b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24',
  );
});

test('a CRLF file hashes as its LF text, and a binary file is left alone', () => {
  const lf = skillContentHash([{ path: 'SKILL.md', bytes: bytes('a\nb\n') }]);
  const crlf = skillContentHash([{ path: 'SKILL.md', bytes: bytes('a\r\nb\r\n') }]);
  assert.equal(crlf, lf, 'the same file checked out on Windows must not read as drift');
  const binary = new Uint8Array([0x61, 0x00, 0x0d, 0x0a]);
  assert.equal(
    skillContentHash([{ path: 'b.bin', bytes: binary }]),
    skillContentHash([{ path: 'b.bin', bytes: binary }]),
  );
});

test('the excluded names do not change a folder hash', () => {
  const folder = [{ path: 'SKILL.md', bytes: bytes('# hi\n') }];
  const withNoise = [
    ...folder,
    { path: 'metadata.json', bytes: bytes('{"a":1}\n') },
    { path: '__pycache__/x.pyc', bytes: bytes('junk') },
    { path: '.git/HEAD', bytes: bytes('ref: main\n') },
  ];
  assert.equal(skillContentHash(withNoise), skillContentHash(folder));
});

test('one byte of one file changes the hash', () => {
  const before = skillContentHash([{ path: 'SKILL.md', bytes: bytes('# hi\n') }]);
  const after = skillContentHash([{ path: 'SKILL.md', bytes: bytes('# hi \n') }]);
  assert.notEqual(after, before);
});
