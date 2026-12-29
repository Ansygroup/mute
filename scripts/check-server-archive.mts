// The model server Mute installs is llama.cpp's own release archive, and the registry says where its
// binary sits inside it: a folder for the tar.gz builds, the archive root for the Windows zips.
// Nothing in the build opened that archive. The registry pins its size and sha256, which proves the
// bytes and says nothing about their shape, so a registry entry naming the wrong folder, or a release
// whose layout moved, was found by the first person whose install downloaded 27 MB and then read that
// the binary was not in it. This opens the archive the registry pins and refuses the build when the
// binary is not where the app will look.
//
// Two checks, because they answer different questions and the build log should say which one broke:
// the listing says whether the archive holds the binary where the registry says it does, and
// `--unpack` says whether this computer's own unpacker writes it there. A listing that passes over an
// unpack that fails is an unpacker defect; both failing is the archive or the registry.
//
// Run: pnpm exec tsx scripts/check-server-archive.mts --platform win32 --arch x64 --unpack

import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { serverBuilds, serverBuildFor } from '../src/providers/local-model/registry.ts';
import { UnpackError, unpackServerArchive } from '../src/providers/local-model/unpack.ts';

function refuse(sentence: string): never {
  console.error(sentence);
  process.exit(1);
}

const argv = process.argv.slice(2);

function option(name: string, fallback: string): string {
  const at = argv.indexOf(name);
  if (at === -1) return fallback;
  const value = argv[at + 1];
  if (!value || value.startsWith('--')) refuse(`${name} needs a value.`);
  return value;
}

function text(bytes: Buffer, start: number, length: number): string {
  const slice = bytes.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

/** The entry names in a zip, read from its central directory: no decompression, so it costs nothing. */
function listZip(bytes: Buffer): string[] {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (bytes.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end === -1) refuse('The download is not a zip: it has no end-of-central-directory record.');
  const count = bytes.readUInt16LE(end + 10);
  const offset = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || offset === 0xffffffff)
    refuse(
      'The zip is large enough to use the zip64 directory this reader does not follow, so nothing was checked. Use a smaller archive or extend this reader.',
    );
  const names: string[] = [];
  let at = offset;
  for (let index = 0; index < count; index += 1) {
    if (bytes.readUInt32LE(at) !== 0x02014b50)
      refuse(
        `The zip's central directory ends after ${index} of ${count} entries, so it is damaged.`,
      );
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    names.push(bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8'));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

/** The entry names in a tar.gz, walked the way the app walks it. */
function listTar(bytes: Buffer): string[] {
  const raw = gunzipSync(bytes, { maxLength: 1024 ** 3 });
  const names: string[] = [];
  let at = 0;
  while (at + 512 <= raw.length) {
    const header = raw.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = text(header, 0, 100);
    const prefix = text(header, 345, 155);
    const size = Number.parseInt(text(header, 124, 12).trim() || '0', 8);
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    at += 512 + Math.ceil((Number.isFinite(size) ? size : 0) / 512) * 512;
    if (type === 'x' || type === 'g') continue;
    if (type === '0' || type === '5') names.push(prefix ? `${prefix}/${name}` : name);
  }
  return names;
}

const normalise = (name: string) => name.replace(/\\/g, '/').replace(/\/+$/, '');

const platform = option('--platform', process.platform);
const arch = option('--arch', process.arch);
const build = serverBuildFor(platform, arch);
if (!build)
  refuse(
    `No model server build is pinned for ${platform}-${arch}, so there is nothing to check and the app on that machine would have nothing to install. The registry pins ${serverBuilds
      .map((entry) => `${entry.platform}-${entry.arch}`)
      .join(', ')}.`,
  );

const response = await fetch(build.archive.url, { redirect: 'follow' });
if (!response.ok)
  refuse(
    `The archive the registry pins for ${platform}-${arch} could not be downloaded: ${build.archive.url} answered ${response.status}. Nothing was checked.`,
  );
const bytes = Buffer.from(await response.arrayBuffer());
const sha256 = createHash('sha256').update(bytes).digest('hex');
if (bytes.length !== build.archive.bytes || sha256 !== build.archive.sha256)
  refuse(
    `The archive at ${build.archive.url} is not the one the registry pins, so the app would download something this build never looked at.\n  registry: ${build.archive.bytes} bytes, sha256 ${build.archive.sha256}\n  download: ${bytes.length} bytes, sha256 ${sha256}`,
  );

const entries = (build.archive.format === 'zip' ? listZip(bytes) : listTar(bytes)).map(normalise);
const expected = build.root ? `${build.root}/${build.binary}` : build.binary;
if (!entries.includes(expected)) {
  const elsewhere = entries.filter(
    (entry) => entry === build.binary || entry.endsWith(`/${build.binary}`),
  );
  refuse(
    `The archive the registry pins for ${platform}-${arch} does not hold ${build.binary} at ${
      build.root ? `the folder ${build.root}` : 'its root'
    }, which is where the app looks after it unpacks.\n  archive: ${build.archive.url}\n  expected entry: ${expected}\n  the archive holds ${
      elsewhere.length
        ? elsewhere.join(', ')
        : `${entries.length} entries, none of them named ${build.binary}: ${entries.slice(0, 8).join(', ')}`
    }`,
  );
}

console.log(
  `${platform}-${arch}: ${build.archive.url}\n  ${bytes.length} bytes, sha256 ${sha256}\n  holds ${expected}, among ${entries.length} entries`,
);

if (argv.includes('--unpack')) {
  const directory = await mkdtemp(join(tmpdir(), 'mute-server-archive-'));
  let failed: string | undefined;
  try {
    const archivePath = join(
      directory,
      `server-${platform}-${arch}.${build.archive.format === 'zip' ? 'zip' : 'tar.gz'}`,
    );
    await writeFile(archivePath, bytes);
    const binary = await unpackServerArchive(archivePath, join(directory, 'server'), build);
    const { size } = await stat(binary);
    const written = await readdir(join(directory, 'server'), { recursive: true });
    if (size === 0)
      failed = `The archive holds ${expected}, but this computer's unpacker wrote ${build.binary} with no bytes in it.`;
    else
      console.log(
        `  this computer's unpacker wrote ${build.binary} (${size} bytes), among ${written.length} entries`,
      );
  } catch (error) {
    if (!(error instanceof UnpackError)) throw error;
    failed = `The archive holds ${expected}, but unpacking it on this computer did not produce ${build.binary}: ${error.message}`;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  if (failed) refuse(failed);
}
