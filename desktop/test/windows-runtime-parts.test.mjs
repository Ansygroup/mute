import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  WINDOWS_RUNTIME_FILE,
  WINDOWS_RUNTIME_PART_BYTES,
  windowsRuntimePart,
  windowsRuntimeParts,
} from '../../src/shared/windows-release.mjs';
import { downloadVerified } from '../runtime/assets.mjs';
import { createUpdateSource } from '../main/updates.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const partSize = 8;
const pack = Buffer.from('0123456789abcdefghij'); // 20 bytes: parts of 8, 8, 4
const slices = [pack.subarray(0, 8), pack.subarray(8, 16), pack.subarray(16)];
const namedParts = slices.map((slice, index) => ({
  file: windowsRuntimePart(index + 1),
  bytes: slice.length,
  sha256: digest(slice),
}));

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'mute-windows-parts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// Serves the synthetic pack parts by address suffix, honouring Range like a release host.
function partFetch(counts, corrupt = new Set()) {
  return async (url, options = {}) => {
    const match = /\.part(\d+)$/.exec(String(url));
    assert.ok(match, `unexpected download address ${url}`);
    const index = Number(match[1]) - 1;
    counts[index] = (counts[index] ?? 0) + 1;
    let body = slices[index];
    if (corrupt.has(index) && counts[index] === 1) body = Buffer.alloc(body.length, 0x78);
    const range = options.headers?.range;
    if (range) {
      const start = Number(/bytes=(\d+)-/.exec(range)[1]);
      return new Response(body.subarray(start), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` },
      });
    }
    return new Response(body, { status: 200 });
  };
}

test('windowsRuntimeParts derives the split for a manifest that names no parts', () => {
  const bytes = WINDOWS_RUNTIME_PART_BYTES + 5;
  const parts = windowsRuntimeParts({
    file: WINDOWS_RUNTIME_FILE,
    bytes,
    sha256: digest(pack),
  });
  assert.deepEqual(parts, [
    { file: windowsRuntimePart(1), bytes: WINDOWS_RUNTIME_PART_BYTES },
    { file: windowsRuntimePart(2), bytes: 5 },
  ]);
});

test('windowsRuntimeParts refuses a part list that does not describe the pack', () => {
  const runtime = {
    file: WINDOWS_RUNTIME_FILE,
    bytes: WINDOWS_RUNTIME_PART_BYTES + 5,
    sha256: digest(pack),
  };
  const good = [
    { file: windowsRuntimePart(1), bytes: WINDOWS_RUNTIME_PART_BYTES, sha256: digest(slices[0]) },
    { file: windowsRuntimePart(2), bytes: 5, sha256: digest(slices[1]) },
  ];
  assert.equal(windowsRuntimeParts({ ...runtime, parts: good }).length, 2);
  for (const parts of [
    [good[1], good[0]],
    [{ ...good[0], bytes: 4 }, good[1]],
    [{ ...good[0], sha256: 'nope' }, good[1]],
    [good[0]],
    [...good, { file: windowsRuntimePart(3), bytes: 1, sha256: digest(slices[2]) }],
  ])
    assert.throws(() => windowsRuntimeParts({ ...runtime, parts }), /Windows runtime/);
});

test('a named-parts pack downloads part by part and joins byte for byte', async (t) => {
  const root = await directory(t);
  const counts = [];
  const target = join(root, WINDOWS_RUNTIME_FILE);
  await downloadVerified(
    {
      url: `https://example.invalid/${WINDOWS_RUNTIME_FILE}`,
      bytes: pack.length,
      sha256: digest(pack),
      parts: namedParts,
    },
    target,
    { fetch: partFetch(counts), partSize },
  );
  assert.deepEqual(await readFile(target), pack);
  assert.deepEqual(counts, [1, 1, 1]);
});

test('a corrupt part is re-downloaded alone, the sound parts are not fetched again', async (t) => {
  const root = await directory(t);
  const counts = [];
  const target = join(root, WINDOWS_RUNTIME_FILE);
  await downloadVerified(
    {
      url: `https://example.invalid/${WINDOWS_RUNTIME_FILE}`,
      bytes: pack.length,
      sha256: digest(pack),
      parts: namedParts,
    },
    target,
    { fetch: partFetch(counts, new Set([1])), partSize },
  );
  assert.deepEqual(await readFile(target), pack);
  assert.deepEqual(counts, [1, 2, 1]);
});

test('a resumed download keeps completed parts and passes its integrity check', async (t) => {
  const root = await directory(t);
  const counts = [];
  const target = join(root, WINDOWS_RUNTIME_FILE);
  // Part 1 whole, part 2 half saved, part 3 missing: the state an interrupted download leaves.
  await writeFile(`${target}.1`, slices[0]);
  await writeFile(`${target}.2`, slices[1].subarray(0, 3));
  const progress = [];
  await downloadVerified(
    {
      url: `https://example.invalid/${WINDOWS_RUNTIME_FILE}`,
      bytes: pack.length,
      sha256: digest(pack),
      parts: namedParts,
    },
    target,
    { fetch: partFetch(counts), partSize, onProgress: (value) => progress.push(value) },
  );
  assert.deepEqual(await readFile(target), pack);
  assert.equal(counts[0] ?? 0, 0, 'a completed part must not be downloaded again');
  assert.equal(progress.at(-1), 1);
  assert.ok(
    progress.every((value) => value <= 1),
    'progress never exceeds the whole pack',
  );
});

test('the direct update source names part addresses, never only the unpublished file', async () => {
  const bytes = WINDOWS_RUNTIME_PART_BYTES + 5;
  const manifest = {
    version: '0.11.0',
    platform: 'win32-x64',
    source: 'a'.repeat(40),
    signing: { mode: 'unsigned' },
    installer: { file: 'mute-Setup-x64.exe', bytes: 10, sha256: digest(slices[0]) },
    runtime: { file: WINDOWS_RUNTIME_FILE, bytes, sha256: digest(pack) },
  };
  const fetch = async (url) => {
    if (String(url).includes('/releases/latest/download/'))
      return new Response(null, {
        status: 302,
        headers: {
          location:
            'https://github.com/Ansygroup/mute/releases/download/mute-v0.11.0/release-win32-x64.json',
        },
      });
    return Response.json(manifest);
  };
  const source = createUpdateSource({ os: 'win32', fetch });
  const candidate = await source.latest('0.10.27');
  assert.deepEqual(
    candidate.runtime.parts.map((part) => part.file),
    [windowsRuntimePart(1), windowsRuntimePart(2)],
  );
  assert.ok(candidate.runtime.parts.every((part) => part.url.endsWith(part.file)));
  const resolved = await source.runtimeDownloadUrl({
    releaseTag: 'mute-v0.11.0',
    guest: { bytes, sha256: digest(pack) },
  });
  assert.deepEqual(
    resolved.parts.map((part) => part.url),
    candidate.runtime.parts.map((part) => part.url),
  );
});

test('a configured source resolves the part assets a release actually publishes', async () => {
  const bytes = WINDOWS_RUNTIME_PART_BYTES + 5;
  const parts = [
    { file: windowsRuntimePart(1), bytes: WINDOWS_RUNTIME_PART_BYTES, sha256: digest(slices[0]) },
    { file: windowsRuntimePart(2), bytes: 5, sha256: digest(slices[1]) },
  ];
  const manifest = {
    version: '0.11.0',
    platform: 'win32-x64',
    source: 'a'.repeat(40),
    signing: { mode: 'unsigned' },
    installer: { file: 'mute-Setup-x64.exe', bytes: 10, sha256: digest(slices[0]) },
    runtime: { file: WINDOWS_RUNTIME_FILE, bytes, sha256: digest(pack), parts },
  };
  const assets = [
    { id: 1, name: 'release-win32-x64.json', size: 100, state: 'uploaded' },
    {
      id: 2,
      name: 'mute-Setup-x64.exe',
      size: 10,
      state: 'uploaded',
      digest: `sha256:${digest(slices[0])}`,
    },
    ...parts.map((part, index) => ({
      id: 3 + index,
      name: part.file,
      size: part.bytes,
      state: 'uploaded',
      digest: `sha256:${part.sha256}`,
    })),
  ];
  const release = { id: 7, draft: false, tag_name: 'mute-v0.11.0', assets };
  const fetch = async (url) => {
    const address = String(url);
    if (address.endsWith('/releases')) return Response.json([release]);
    if (address.endsWith('/releases/7')) return Response.json(release);
    if (address.includes('/assets/1/')) return Response.json(manifest);
    throw new Error(`unexpected request ${address}`);
  };
  const source = createUpdateSource({
    os: 'win32',
    sourceUrl: 'https://updates.example.invalid',
    fetch,
  });
  const candidate = await source.latest('0.10.27');
  assert.equal(candidate.runtime.parts.length, 2);
  assert.ok(candidate.runtime.parts.every((part) => part.url.includes('/assets/')));
});
