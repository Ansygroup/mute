import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReleaseTag, releaseTag, sameRelease } from '../src/shared/release-tag.ts';

test('a release tag carries the name, the version and a short commit', () => {
  assert.equal(
    releaseTag({ name: 'Mute', version: '1.4.0', commit: '9f2a1c3d4e5f60718293a4b5' }),
    'mute@1.4.0+9f2a1c3d4e5f',
  );
});

test('a release tag works without a commit and with empty input', () => {
  assert.equal(releaseTag({ name: 'mute', version: '1.4.0' }), 'mute@1.4.0');
  assert.equal(releaseTag({}), 'app@0.0.0');
});

test('the name is reduced to a slug', () => {
  assert.equal(releaseTag({ name: ' Mute Server! ', version: '2.0.0' }), 'mute-server@2.0.0');
});

test('a tag parses back into its parts', () => {
  assert.deepEqual(parseReleaseTag('mute@1.4.0+abc123'), {
    name: 'mute',
    version: '1.4.0',
    commit: 'abc123',
  });
  assert.deepEqual(parseReleaseTag('mute@1.4.0'), { name: 'mute', version: '1.4.0', commit: '' });
});

test('a tag that does not look like a release is rejected', () => {
  assert.throws(() => parseReleaseTag('main'), /name@version/);
  assert.throws(() => parseReleaseTag(''), /name@version/);
});

test('two tags are the same release only when every part matches', () => {
  assert.equal(sameRelease('mute@1.4.0+abc123', ' mute@1.4.0+abc123 '), true);
  assert.equal(sameRelease('mute@1.4.0+abc123', 'mute@1.4.1+abc123'), false);
  assert.equal(sameRelease('mute@1.4.0+abc123', 'mute@1.4.0+def456'), false);
  assert.equal(sameRelease('not a tag', 'mute@1.4.0'), false);
});
