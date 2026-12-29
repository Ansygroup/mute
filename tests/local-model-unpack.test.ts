// The archive Mute downloads is checked before it is opened, so the test's job is the other half:
// The entries that must never be written, and the layout that has to come out right.

import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readlink, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { serverBuilds } from '../src/providers/local-model/registry.ts';
import {
  requireBinary,
  unpackServerArchive,
  UnpackError,
} from '../src/providers/local-model/unpack.ts';

interface Entry {
  name: string;
  body?: string;
  mode?: number;
  type?: string;
  linkname?: string;
  /** A size in the header that does not match the bytes that follow. */
  declaredSize?: number;
}

function header(entry: Entry): Buffer {
  const block = Buffer.alloc(512, 0);
  block.write(entry.name, 0, 100, 'utf8');
  block.write(`${(entry.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100, 8, 'ascii');
  block.write('0000000\0', 108, 8, 'ascii');
  block.write('0000000\0', 116, 8, 'ascii');
  const size = entry.declaredSize ?? entry.body?.length ?? 0;
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
  block.write(
    `${Math.floor(Date.now() / 1000)
      .toString(8)
      .padStart(11, '0')}\0`,
    136,
    12,
    'ascii',
  );
  block.write('        ', 148, 8, 'ascii');
  block.write(entry.type ?? '0', 156, 1, 'ascii');
  if (entry.linkname) block.write(entry.linkname, 157, 100, 'utf8');
  block.write('ustar\0', 257, 6, 'ascii');
  block.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return block;
}

function tar(entries: Entry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    blocks.push(header(entry));
    if (entry.body) {
      const body = Buffer.from(entry.body, 'utf8');
      blocks.push(body);
      const padding = (512 - (body.length % 512)) % 512;
      if (padding) blocks.push(Buffer.alloc(padding, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(blocks));
}

async function archive(entries: Entry[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'local-model-archive-'));
  const path = join(directory, 'server.tar.gz');
  await writeFile(path, tar(entries));
  return path;
}

const linux = serverBuilds.find((build) => build.platform === 'linux' && build.arch === 'x64')!;

test('the archive is unpacked under the directory it is given, with the server executable', async () => {
  const path = await archive([
    { name: 'llama-b13691/', type: '5' },
    { name: 'llama-b13691/llama-server', body: '#!/bin/sh\n', mode: 0o755 },
    { name: 'llama-b13691/libggml.so', body: 'library' },
  ]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-unpack-'));
  const binary = await unpackServerArchive(path, destination, linux);
  assert.equal(binary, join(destination, 'llama-server'));
  assert.equal(await readFile(binary, 'utf8'), '#!/bin/sh\n');
  assert.equal(await readFile(join(destination, 'libggml.so'), 'utf8'), 'library');
  assert.ok((await stat(binary)).mode & 0o100, 'the server can be executed');
});

test('an entry outside the destination is refused instead of written', async () => {
  const path = await archive([
    { name: 'llama-b13691/llama-server', body: 'x', mode: 0o755 },
    { name: 'llama-b13691/../../../etc/passwd', body: 'root' },
  ]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-escape-'));
  await assert.rejects(
    () => unpackServerArchive(path, destination, linux),
    (error: Error) => {
      assert.ok(error instanceof UnpackError);
      assert.match(error.message, /outside the folder it belongs in/);
      return true;
    },
  );
});

test('an absolute path is refused', async () => {
  const path = await archive([{ name: '/etc/passwd', body: 'root' }]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-absolute-'));
  await assert.rejects(() => unpackServerArchive(path, destination, linux), UnpackError);
});

test("the release's own library links are written as links inside the folder", async () => {
  // The real archive carries ten of these: libggml.so -> libggml.so.1 -> libggml.so.1.3.0.
  const path = await archive([
    { name: 'llama-b13691/llama-server', body: 'x', mode: 0o755 },
    { name: 'llama-b13691/libggml.so.1.3.0', body: 'library' },
    { name: 'llama-b13691/libggml.so.1', type: '2', linkname: 'libggml.so.1.3.0' },
    { name: 'llama-b13691/libggml.so', type: '2', linkname: 'libggml.so.1' },
  ]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-link-'));
  await unpackServerArchive(path, destination, linux);
  assert.equal(await readlink(join(destination, 'libggml.so')), 'libggml.so.1');
  assert.equal(await readFile(join(destination, 'libggml.so'), 'utf8'), 'library');
});

test('a link that points out of the folder is refused', async () => {
  const path = await archive([
    { name: 'llama-b13691/llama-server', body: 'x', mode: 0o755 },
    { name: 'llama-b13691/escape', type: '2', linkname: '../../etc/passwd' },
  ]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-link-out-'));
  await assert.rejects(
    () => unpackServerArchive(path, destination, linux),
    (error: Error) => {
      assert.match(error.message, /link that points outside/);
      return true;
    },
  );
});

test('a hard link or a device is refused rather than skipped', async () => {
  const path = await archive([
    { name: 'llama-b13691/llama-server', body: 'x', mode: 0o755 },
    { name: 'llama-b13691/hard', type: '1', linkname: 'llama-server' },
  ]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-hard-'));
  await assert.rejects(
    () => unpackServerArchive(path, destination, linux),
    (error: Error) => {
      assert.match(error.message, /does not write/);
      return true;
    },
  );
});

test('an archive that ends in the middle of a file is refused', async () => {
  const path = await archive([{ name: 'llama-b13691/llama-server', declaredSize: 5000 }]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-short-'));
  await assert.rejects(
    () => unpackServerArchive(path, destination, linux),
    (error: Error) => {
      assert.match(error.message, /ends in the middle of a file/);
      return true;
    },
  );
});

test('a Windows build is not unpacked on this computer', async () => {
  const windows = serverBuilds.find((build) => build.platform === 'win32')!;
  if (process.platform === 'win32') return;
  const path = await archive([{ name: 'llama-server.exe', body: 'MZ' }]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-win-'));
  await chmod(destination, 0o755);
  await assert.rejects(
    () => unpackServerArchive(path, destination, windows),
    (error: Error) => {
      assert.match(error.message, /cannot be opened on this computer/);
      return true;
    },
  );
});

test('a folder without the server names the folder and what it holds, and not the archive', async () => {
  // The archive was verified against its sha256 before anything opened it, so the download is the
  // one thing this failure is never about. A sentence that names it sends the reader to check the
  // one part that was right, which is how a Windows install that wrote nothing was read as a bad
  // archive for a day.
  const path = await archive([{ name: 'llama-b13691/libggml.so', body: 'library' }]);
  const destination = await mkdtemp(join(tmpdir(), 'local-model-missing-'));
  await assert.rejects(
    () => unpackServerArchive(path, destination, linux),
    (error: Error) => {
      assert.match(error.message, /llama-server is not in/);
      assert.match(error.message, /libggml[.]so/);
      assert.doesNotMatch(error.message, /archive/);
      return true;
    },
  );
});

test('a Windows launcher with no library beside it is refused before the spawn', async () => {
  // The Windows run failed with a spawn ENOENT and a zero-byte log: the same error for a missing
  // file and for a launcher whose own libraries are missing. This decides it where it can be named.
  const windows = serverBuilds.find((build) => build.platform === 'win32')!;
  const destination = await mkdtemp(join(tmpdir(), 'local-model-dll-'));
  await writeFile(join(destination, 'llama-server.exe'), 'MZ');
  await assert.rejects(
    () => requireBinary(destination, windows),
    (error: Error) => {
      assert.match(error.message, /without the libraries it needs/);
      assert.match(error.message, /llama-server[.]exe/);
      return true;
    },
  );
});

test('the binary is returned when it and its library are both there', async () => {
  const windows = serverBuilds.find((build) => build.platform === 'win32')!;
  const destination = await mkdtemp(join(tmpdir(), 'local-model-dll-ok-'));
  await writeFile(join(destination, 'llama-server.exe'), 'MZ');
  await writeFile(join(destination, 'llama-server-impl.dll'), 'MZ');
  assert.equal(await requireBinary(destination, windows), join(destination, 'llama-server.exe'));
});
