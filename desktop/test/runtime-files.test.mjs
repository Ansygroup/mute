// The pack is published as separate files so a first run can ask for what it needs instead of
// the whole 3 GB. These tests pin the two things that make that safe: the order the files are
// fetched in, and that a dropped part resumes rather than starting the file again.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { downloadFiles, resumableDownload } from '../runtime/assets.mjs';

// Enough disk, without asking the real filesystem.
const disk = async () => ({ bsize: 4096n, blocks: 10n ** 9n, bavail: 10n ** 9n });

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function release(files) {
  return {
    version: 1,
    platform: 'linux-x64',
    id: 'a'.repeat(64),
    archive: { sha256: 'b'.repeat(64), bytes: 1 },
    files: files.map((file) => ({
      path: file.path,
      bytes: file.bytes.length,
      mode: 0o644,
      sha256: hash(file.bytes),
      url: `https://example.test/${file.path}`,
    })),
  };
}

function serve(contents, { dropAfter } = {}) {
  const asked = [];
  const dropped = new Set();
  const fetch = async (url, { headers = {} } = {}) => {
    const range = headers.range;
    const start = range ? Number(/bytes=(\d+)-/.exec(range)[1]) : 0;
    asked.push({ url, start });
    const body = contents[url];
    if (!body) return { ok: false, status: 404, headers: new Map(), body: null };
    const slice = body.subarray(start);
    const drop = dropAfter !== undefined && !dropped.has(url);
    if (drop) dropped.add(url);
    const keep = drop ? Math.floor(slice.length / 2) : slice.length;
    const stream = (async function* () {
      yield slice.subarray(0, keep);
      // A connection that ends early rather than failing: the bytes that arrived are kept.
    })();
    return {
      ok: true,
      status: start ? 206 : 200,
      headers: new Map([['content-range', `bytes ${start}-${body.length - 1}/${body.length}`]]),
      body: { [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator]() },
    };
  };
  return { fetch, asked };
}

test('the host files and the database image are fetched before the two big ones', async () => {
  const guest = Buffer.alloc(64, 1);
  const postgres = Buffer.alloc(32, 2);
  const workspace = Buffer.alloc(48, 3);
  const browser = Buffer.alloc(16, 4);
  const files = [
    { path: 'images/workspace.tar.zst', bytes: workspace },
    { path: 'images/browser.tar.zst', bytes: browser },
    { path: 'guest.img', bytes: guest },
    { path: 'images/postgres.tar.zst', bytes: postgres },
  ];
  const contents = Object.fromEntries(
    release(files).files.map((file, index) => [file.url, files[index].bytes]),
  );
  const { fetch, asked } = serve(contents);
  const root = await mkdtemp(join(tmpdir(), 'mute-runtime-'));
  try {
    const assets = downloadFiles(release(files), { cacheRoot: root, fetch, inspectDisk: disk });
    await assets.ready('guest.img');
    await assets.ready('images/postgres.tar.zst');
    // The two files a first run needs are fetched first; the rest follow behind the window.
    const order = asked.map(({ url }) => url.replace('https://example.test/', ''));
    assert.deepEqual(order.slice(0, 2), ['guest.img', 'images/postgres.tar.zst']);
    assert.ok(
      order.indexOf('images/workspace.tar.zst') > 1,
      'the workspace image is not fetched before the two the window needs',
    );
    await assets.done;
    assert.deepEqual(
      asked.map(({ url }) => url.replace('https://example.test/', '')),
      [
        'guest.img',
        'images/postgres.tar.zst',
        'images/workspace.tar.zst',
        'images/browser.tar.zst',
      ],
    );
    assert.deepEqual(await readFile(join(assets.root, 'images/workspace.tar.zst')), workspace);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a dropped download resumes from the byte it reached instead of starting again', async () => {
  const guest = Buffer.alloc(100, 7);
  const asked = [];
  const fetch = async (url, { headers = {} } = {}) => {
    const range = headers.range;
    const from = range ? Number(/bytes=(\d+)-/.exec(range)[1]) : 0;
    asked.push(from);
    const slice = guest.subarray(from);
    return {
      ok: true,
      status: from ? 206 : 200,
      headers: new Map([['content-range', `bytes ${from}-${guest.length - 1}/${guest.length}`]]),
      body: (async function* () {
        yield slice;
      })(),
    };
  };
  const root = await mkdtemp(join(tmpdir(), 'mute-runtime-'));
  try {
    const target = join(root, 'guest.img');
    await writeFile(target, guest.subarray(0, 50), { mode: 0o600 });
    const { stream } = await resumableDownload('https://example.test/guest.img', target, {
      bytes: guest.length,
      fetch,
    });
    for await (const chunk of stream) void chunk;
    assert.deepEqual(asked, [50], 'the request asks for the rest, not the whole file');
    assert.deepEqual(await readFile(target), guest);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a file whose bytes do not match its hash is refused', async () => {
  const guest = Buffer.alloc(40, 9);
  const files = [{ path: 'guest.img', bytes: guest }];
  const contents = Object.fromEntries(release(files).files.map((file) => [file.url, guest]));
  contents['https://example.test/guest.img'] = Buffer.alloc(40, 8);
  const { fetch } = serve(contents);
  const root = await mkdtemp(join(tmpdir(), 'mute-runtime-'));
  try {
    const assets = downloadFiles(release(files), { cacheRoot: root, fetch, inspectDisk: disk });
    await assert.rejects(assets.ready('guest.img'), /SHA-256/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
