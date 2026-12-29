import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { artifactDirectories, ownedArtifactPath } from '../src/shared/artifact-path.ts';

/*
 * An install that was renamed keeps every row it wrote before the rename, and those rows name files
 * under the root the app used then. A reader that only knows the new root refuses every one of them
 * while the profile itself looks healthy - the app starts, the thread is there, and every
 * attachment is "An attachment is unavailable."
 */
const owner = 'local-development';
const hash = createHash('sha256').update(owner).digest('hex');
const id = '6a1f1f9e-0000-4000-8000-000000000001';
const live = resolve('/home/someone/.config/Mute/profiles/local');
// The root this install used before the rename. Its name is not the point of the test.
const previous = resolve('/home/someone/.config/previous-profile/profiles/local');
const directories = artifactDirectories({
  localRoot: live,
  ownerId: owner,
  previousRoots: [previous],
});

test('a file written under the previous root is still this artifact', () => {
  const written = join(previous, 'artifacts', hash, id);
  assert.deepEqual(ownedArtifactPath(id, written, directories), { path: written, version: 1 });
});

test('a version written under the previous root keeps its version', () => {
  const written = join(previous, 'artifacts', hash, `${id}.3`);
  assert.deepEqual(ownedArtifactPath(id, written, directories), { path: written, version: 3 });
});

test('a file under the live root is unaffected', () => {
  const written = join(live, 'artifacts', hash, `${id}.2`);
  assert.deepEqual(ownedArtifactPath(id, written, directories), { path: written, version: 2 });
});

test('a path under neither root is refused', () => {
  assert.equal(ownedArtifactPath(id, join('/tmp', 'elsewhere', id), directories), undefined);
  assert.equal(
    ownedArtifactPath(id, join(previous, 'artifacts', hash, 'other-id'), directories),
    undefined,
  );
  assert.equal(
    ownedArtifactPath(id, `${join(previous, 'artifacts', hash, id)}.0`, directories),
    undefined,
  );
});

test('with no previous root, the old path is refused', () => {
  const written = join(previous, 'artifacts', hash, id);
  const onlyLive = artifactDirectories({ localRoot: live, ownerId: owner });
  assert.equal(ownedArtifactPath(id, written, onlyLive), undefined);
});
