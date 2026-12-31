import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeLine, type RuntimeManifest } from '../scripts/release-runtime-line.mts';

/*
 * The runtime sentence in the Windows release body, for every shape of manifest.
 *
 * The one that matters is the first: with no parts the inline version printed "so this one ships
 * as ." and a release note with a hole in it is a thing the person has to explain. The build
 * refuses a manifest without exactly two parts today, so that shape is a guard rather than a path -
 * and a guard with no case is a guard nobody has ever seen work.
 */

const manifest = (parts: number, bytes = 2_040_000_000): RuntimeManifest => ({
  archive: { file: 'mute-Runtime-win32-x64.tar.gz', bytes },
  parts: Array.from({ length: parts }, (_, index) => ({
    path: `mute-Runtime-win32-x64.tar.gz.part${index + 1}`,
    bytes: Math.ceil(bytes / Math.max(parts, 1)),
  })),
});

test('a pack that fits under the cap ships whole, and the sentence names the file', () => {
  const line = runtimeLine(manifest(0));
  assert.match(line, /ships whole as `mute-Runtime-win32-x64\.tar\.gz`/);
  assert.match(line, /does not need joining/);
  assert.doesNotMatch(line, /ships as\s*\./);
});

test('a single part is named, not described as both parts', () => {
  const line = runtimeLine(manifest(1));
  assert.match(line, /ships whole as `mute-Runtime-win32-x64\.tar\.gz\.part1`/);
  assert.doesNotMatch(line, /both parts/);
});

test('two parts are named in order, and the sentence still reads as it always did', () => {
  const line = runtimeLine(manifest(2));
  assert.match(
    line,
    /ships as `mute-Runtime-win32-x64\.tar\.gz\.part1` and `mute-Runtime-win32-x64\.tar\.gz\.part2`/,
  );
  assert.match(line, /in two/);
  assert.match(line, /both parts/);
});

test('three parts are all named, and the sentence stops claiming there are two', () => {
  const line = runtimeLine(manifest(3));
  assert.match(line, /part3/);
  assert.match(line, /into parts/);
  assert.match(line, /every part/);
  assert.doesNotMatch(line, /both parts/);
});

test('no shape of manifest leaves a hole where a file name should be', () => {
  for (const count of [0, 1, 2, 3]) {
    const line = runtimeLine(manifest(count));
    assert.doesNotMatch(line, /ships as\s*[.,]/);
    assert.doesNotMatch(line, /as\s*\./);
    assert.match(line, /`mute-Runtime-win32-x64\.tar\.gz/);
  }
});
