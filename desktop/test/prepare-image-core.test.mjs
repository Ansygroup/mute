// The 3 GB gunzip, tested without a child process or a Windows runner.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { expandImage, ImageSizeError } from '../runtime/prepare-image-core.mjs';

async function fixture(t, bytes) {
  const root = await mkdtemp(join(tmpdir(), 'prepare-image-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archive = join(root, 'guest.tar.gz');
  const image = join(root, 'guest.tar');
  await writeFile(archive, gzipSync(bytes));
  return { archive, image, bytes };
}

test('the archive expands to exactly the bytes it holds, and says how far it has come', async (t) => {
  const bytes = Buffer.alloc(64 * 1024, 'image ');
  const { archive, image } = await fixture(t, bytes);
  const seen = [];
  const { expanded } = await expandImage({
    archive,
    image,
    expandedBytes: bytes.length,
    report: (progress) => seen.push(progress.expanded),
  });
  assert.equal(expanded, bytes.length);
  assert.equal((await readFile(image)).length, bytes.length);
  assert.ok(seen.length > 0, 'no progress was reported for 64 KB');
  assert.equal(seen.at(-1), bytes.length);
});

test('an image larger than the manifest allows is refused while it streams', async (t) => {
  const bytes = Buffer.alloc(32 * 1024, 'x');
  const { archive, image } = await fixture(t, bytes);
  await assert.rejects(
    expandImage({ archive, image, expandedBytes: bytes.length - 1 }),
    (error) => {
      assert.ok(error instanceof ImageSizeError);
      assert.equal(error.retryable, false, 'a size failure would be retried, and it cannot change');
      assert.match(error.message, /too large/);
      return true;
    },
  );
});

test('an image smaller than the manifest says so rather than passing quietly', async (t) => {
  const bytes = Buffer.alloc(4096, 'y');
  const { archive, image } = await fixture(t, bytes);
  await assert.rejects(
    expandImage({ archive, image, expandedBytes: bytes.length + 1 }),
    (error) => {
      assert.match(error.message, /unexpected size/);
      assert.equal(error.retryable, false);
      return true;
    },
  );
});

test('a progress sink that throws does not fail the extraction it reports on', async (t) => {
  const bytes = Buffer.alloc(16 * 1024, 'z');
  const { archive, image } = await fixture(t, bytes);
  const { expanded } = await expandImage({
    archive,
    image,
    expandedBytes: bytes.length,
    report: () => {
      throw new Error('the window is gone');
    },
  });
  assert.equal(expanded, bytes.length);
});
