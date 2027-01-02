import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';

/*
 * What the preflight reads, and what it does not.
 *
 * The defect behind this file: the preflight checked the Windows assets and then printed a sentence
 * about the whole release - "its bytes are the bytes its manifest names" - while the Linux archive
 * had not been hashed at all. A preflight that guards one platform and calls the release verified is
 * the same shape as every other instrument that could not see what it was checking.
 *
 * The fixture is one release served by a stub: the tag, main, the release, and the asset bytes. The
 * parts are real bytes so the join hash is a real hash, and each case changes exactly one thing.
 */
const script = resolve('deployment/release/preflight.mjs');
const COMMIT = 'f'.repeat(40);
const TAG = 'mute-v9.9.9';

const sha = (value) => createHash('sha256').update(value).digest('hex');

const installer = Buffer.from('the installer bytes');
const winPart1 = Buffer.from('windows part one');
const winPart2 = Buffer.from('windows part two');
const winPack = Buffer.concat([winPart1, winPart2]);
const linuxPart1 = Buffer.from('linux part one');
const linuxPart2 = Buffer.from('linux part two');
const linuxArchive = Buffer.concat([linuxPart1, linuxPart2]);

function files(options = {}) {
  const windows = {
    version: '9.9.9',
    source: COMMIT,
    platform: 'win32-x64',
    signing: { mode: 'unsigned' },
    installer: { file: 'mute-Setup-x64.exe', bytes: installer.length, sha256: sha(installer) },
    runtime: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: winPack.length, sha256: sha(winPack) },
  };
  const runtime = {
    version: 1,
    platform: 'win32-x64',
    form: 'single-archive',
    archive: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: winPack.length, sha256: sha(winPack) },
    installer: windows.installer,
    parts: [
      { path: 'mute-Runtime-win32-x64.tar.gz.part1', bytes: winPart1.length },
      { path: 'mute-Runtime-win32-x64.tar.gz.part2', bytes: winPart2.length },
    ],
  };
  const linux = {
    version: 1,
    platform: 'linux-x64',
    release: '9.9.9',
    source: COMMIT,
    archive: {
      file: 'mute-linux-x64.tar.gz',
      bytes: linuxArchive.length,
      sha256: options.linuxSha ?? sha(linuxArchive),
    },
    install: 'Extract the archive and run it.',
  };
  const map = new Map([
    ['release-win32-x64.json', Buffer.from(JSON.stringify(windows))],
    ['runtime-release.json', Buffer.from(JSON.stringify(runtime))],
    ['release-linux-x64.json', Buffer.from(JSON.stringify(linux))],
    [
      'SHA256SUMS-win32-x64',
      Buffer.from(
        [
          `${sha(installer)}  mute-Setup-x64.exe`,
          `${sha(winPack)}  mute-Runtime-win32-x64.tar.gz`,
          `${sha(winPart1)}  mute-Runtime-win32-x64.tar.gz.part1`,
          `${sha(winPart2)}  mute-Runtime-win32-x64.tar.gz.part2`,
          '',
        ].join('\n'),
      ),
    ],
    [
      'SHA256SUMS-linux-x64',
      Buffer.from(`${options.linuxSumsLine ?? sha(linuxArchive)}  mute-linux-x64.tar.gz\n`),
    ],
    ['mute-Setup-x64.exe', installer],
    ['mute-Runtime-win32-x64.tar.gz.part1', winPart1],
    ['mute-Runtime-win32-x64.tar.gz.part2', winPart2],
    ['mute-linux-x64.tar.gz.part1', linuxPart1],
    ['mute-linux-x64.tar.gz.part2', linuxPart2],
  ]);
  for (const name of options.drop ?? []) map.delete(name);
  return map;
}

/* One release, served the way the API serves it. The asset list is built from the files that are
 * actually there, so dropping a file drops the asset as well - which is what a release missing a part
 * looks like. */
async function serve(options = {}) {
  const map = files(options);
  const requests = [];
  let base = '';
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    requests.push(url.pathname);
    const reply = (body) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (url.pathname === `/repos/Ansygroup/mute/git/ref/tags/${TAG}`)
      return reply({ object: { type: 'commit', sha: COMMIT } });
    if (url.pathname === '/repos/Ansygroup/mute/git/ref/heads/main')
      return reply({ object: { sha: COMMIT } });
    if (url.pathname.includes('/compare/')) return reply({ ahead_by: 0, behind_by: 0 });
    if (url.pathname === `/repos/Ansygroup/mute/releases/tags/${TAG}`)
      return reply({
        id: 7,
        tag_name: TAG,
        draft: false,
        published_at: '2027-01-02T00:00:00Z',
        assets: [...map].map(([name, body]) => ({
          name,
          size: body.length,
          browser_download_url: `${base}/${name}`,
        })),
      });
    const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (!map.has(name)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    response.writeHead(200);
    response.end(map.get(name));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    requests,
    port: server.address().port,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

function run(port, extra = []) {
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [script, TAG, '--endpoint', `http://127.0.0.1:${port}`, ...extra],
      { encoding: 'utf8' },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => done({ status, stdout, stderr }));
  });
}

test('a release whose bytes are right passes, and the sentence names both platforms', async () => {
  const server = await serve();
  try {
    const result = await run(server.port);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /linux: 2 part\(s\), \d+ bytes/);
    assert.match(result.stdout, /the linux archive a person extracts/);
    assert.match(result.stdout, /both platforms' bytes are the bytes their manifests name/);
  } finally {
    await server.close();
  }
});

/*
 * The case the old preflight could not see: every part is the right size, the sums file agrees with
 * the manifest, and the joined bytes are not what the manifest says they are. Before this file the
 * script hashed the Windows pack and printed OK.
 */
test('a linux archive whose joined bytes do not hash to the manifest refuses', async () => {
  const wrong = 'e'.repeat(64);
  const server = await serve({ linuxSha: wrong, linuxSumsLine: wrong });
  try {
    const result = await run(server.port);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /the linux bytes hash to [0-9a-f]{64} and the manifest says e{64}/);
    assert.doesNotMatch(result.stdout, /both platforms' bytes/);
  } finally {
    await server.close();
  }
});

test('a release with no linux download at all refuses', async () => {
  const server = await serve({
    drop: ['mute-linux-x64.tar.gz.part1', 'mute-linux-x64.tar.gz.part2'],
  });
  try {
    const result = await run(server.port);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /carries neither mute-linux-x64\.tar\.gz nor its parts/);
  } finally {
    await server.close();
  }
});

test('a linux sums line that disagrees with the manifest refuses', async () => {
  const server = await serve({ linuxSumsLine: '9'.repeat(64) });
  try {
    const result = await run(server.port);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /SHA256SUMS-linux-x64 says mute-linux-x64\.tar\.gz is 9{64}/);
  } finally {
    await server.close();
  }
});

test('a linux part that is not the size the manifest implies refuses', async () => {
  const server = await serve({ drop: ['mute-linux-x64.tar.gz.part2'] });
  try {
    const result = await run(server.port);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /the linux parts are \d+ bytes and the manifest says \d+/);
  } finally {
    await server.close();
  }
});

test('--no-download checks the shapes and says the join hash was skipped', async () => {
  const server = await serve({ linuxSha: 'e'.repeat(64), linuxSumsLine: 'e'.repeat(64) });
  try {
    const result = await run(server.port, ['--no-download']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /skipped the join hash/);
  } finally {
    await server.close();
  }
});
