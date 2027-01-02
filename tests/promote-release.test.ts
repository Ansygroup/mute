import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

/*
 * The three cases that decide whether a release may become `latest`.
 *
 * The defect behind this file: both build workflows publish with `softprops/action-gh-release` and
 * neither passes `prerelease`, so whichever platform finished first published a non-prerelease
 * release. On 0.10.33 that was Linux at 19:50:50Z, and the Windows installer arrived at 19:59:07Z -
 * eight minutes in which `latest` named a release that could not install.
 *
 * A promotion that cannot refuse is not a gate, so the refusals are the point: an incomplete release
 * and a stale one both have to stop, and the good one has to actually send the request rather than be
 * assumed to. The good case runs a real HTTP server and asserts the PATCH it received.
 */
const run = promisify(execFile);
const script = resolve('scripts/check-release-promotion.mjs');
const commit = 'fe6fb2b041d8d1fa05bce4a3c71be3c066cff0f7';

const windows = {
  version: '0.10.33',
  source: commit,
  platform: 'win32-x64',
  signing: { mode: 'unsigned' },
  installer: { file: 'mute-Setup-x64.exe', bytes: 1000, sha256: 'a'.repeat(64) },
  runtime: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 3000, sha256: 'b'.repeat(64) },
};
const runtime = {
  version: 1,
  platform: 'win32-x64',
  form: 'single-archive',
  archive: { file: 'mute-Runtime-win32-x64.tar.gz', bytes: 3000, sha256: 'b'.repeat(64) },
  installer: windows.installer,
  parts: [
    { path: 'mute-Runtime-win32-x64.tar.gz.part1', bytes: 2000 },
    { path: 'mute-Runtime-win32-x64.tar.gz.part2', bytes: 1000 },
  ],
};
const linux = {
  version: 1,
  platform: 'linux-x64',
  release: '0.10.33',
  source: commit,
  archive: { file: 'mute-linux-x64.tar.gz', bytes: 3000, sha256: 'e'.repeat(64) },
};

const assets = [
  {
    name: 'mute-Setup-x64.exe',
    size: 1000,
    digest: `sha256:${'a'.repeat(64)}`,
    browser_download_url: 'x',
  },
  {
    name: 'mute-Runtime-win32-x64.tar.gz.part1',
    size: 2000,
    digest: `sha256:${'c'.repeat(64)}`,
    browser_download_url: 'x',
  },
  {
    name: 'mute-Runtime-win32-x64.tar.gz.part2',
    size: 1000,
    digest: `sha256:${'d'.repeat(64)}`,
    browser_download_url: 'x',
  },
  {
    name: 'mute-linux-x64.tar.gz.part1',
    size: 2000,
    digest: `sha256:${'f'.repeat(64)}`,
    browser_download_url: 'x',
  },
  {
    name: 'mute-linux-x64.tar.gz.part2',
    size: 1000,
    digest: `sha256:${'1'.repeat(64)}`,
    browser_download_url: 'x',
  },
  { name: 'SHA256SUMS-win32-x64', size: 385, digest: 'sha256:5', browser_download_url: 'x' },
  { name: 'SHA256SUMS-linux-x64', size: 88, digest: 'sha256:6', browser_download_url: 'x' },
];

function fixture(
  options: { drop?: string; source?: string; runs?: unknown[]; artifacts?: unknown[] } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'promote-'));
  const release = {
    id: 42,
    tag_name: 'mute-v0.10.33',
    prerelease: true,
    assets: assets.filter((asset) => asset.name !== options.drop),
  };
  writeFileSync(join(dir, 'release.json'), JSON.stringify(release));
  writeFileSync(
    join(dir, 'release-win32-x64.json'),
    JSON.stringify({ ...windows, source: options.source ?? commit }),
  );
  writeFileSync(join(dir, 'runtime-release.json'), JSON.stringify(runtime));
  writeFileSync(join(dir, 'release-linux-x64.json'), JSON.stringify(linux));
  writeFileSync(
    join(dir, 'runs.json'),
    JSON.stringify({
      workflow_runs: options.runs ?? [
        { id: 53212307747, head_sha: commit, status: 'completed', conclusion: 'success' },
      ],
    }),
  );
  /* The checksum files a person runs `sha256sum -c` against. Their lines are the digests above, so a
   * fixture that is internally consistent passes and any fixture that is not refuses. */
  writeFileSync(
    join(dir, 'SHA256SUMS-win32-x64'),
    [
      `${'a'.repeat(64)}  mute-Setup-x64.exe`,
      `${'b'.repeat(64)}  mute-Runtime-win32-x64.tar.gz`,
      `${'c'.repeat(64)}  mute-Runtime-win32-x64.tar.gz.part1`,
      `${'d'.repeat(64)}  mute-Runtime-win32-x64.tar.gz.part2`,
      '',
    ].join('\n'),
  );
  writeFileSync(join(dir, 'SHA256SUMS-linux-x64'), `${'e'.repeat(64)}  mute-linux-x64.tar.gz\n`);
  writeFileSync(
    join(dir, 'artifacts.json'),
    JSON.stringify({
      artifacts: options.artifacts ?? [
        { name: 'windows-installer', size_in_bytes: 2316761999 },
        { name: 'windows-first-run-voice', size_in_bytes: 3536528 },
      ],
    }),
  );
  return dir;
}

const offline = (dir: string, extra: string[] = []) => [
  'mute-v0.10.33',
  '--release',
  join(dir, 'release.json'),
  '--assets',
  dir,
  '--commit',
  commit,
  '--runs',
  join(dir, 'runs.json'),
  '--artifacts',
  join(dir, 'artifacts.json'),
  ...extra,
];

test('an incomplete release does not become latest', async () => {
  const dir = fixture({ drop: 'mute-Runtime-win32-x64.tar.gz.part2' });
  await assert.rejects(run(process.execPath, [script, ...offline(dir)]), (error: any) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /is not on the release/);
    assert.match(error.stderr, /must not be promoted/);
    return true;
  });
});

test('a stale release does not become latest, even when every file is there', async () => {
  const dir = fixture({ source: '6138a485e0000000000000000000000000000000' });
  await assert.rejects(run(process.execPath, [script, ...offline(dir)]), (error: any) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /was built from the tag commit/);
    return true;
  });
});

test('a release whose commit has no packaged build does not become latest', async () => {
  const dir = fixture({ runs: [] });
  await assert.rejects(run(process.execPath, [script, ...offline(dir)]), (error: any) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /a packaged Windows build ran on fe6fb2b0/);
    assert.match(error.stderr, /no build of this commit to promote/);
    return true;
  });
});

test('a release whose packaged build failed does not become latest, and the run is named', async () => {
  const dir = fixture({
    runs: [{ id: 53212307747, head_sha: commit, status: 'completed', conclusion: 'failure' }],
  });
  await assert.rejects(run(process.execPath, [script, ...offline(dir)]), (error: any) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /53212307747: failure/);
    return true;
  });
});

test('a green run that kept no installer artifact does not become latest', async () => {
  const dir = fixture({ artifacts: [{ name: 'windows-runtime-assets', size_in_bytes: 1 }] });
  await assert.rejects(run(process.execPath, [script, ...offline(dir)]), (error: any) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /no green run on this commit kept windows-installer/);
    return true;
  });
});

test('a green build that only ran the open walk does not become latest', async () => {
  const dir = fixture({
    artifacts: [
      { name: 'windows-installer', size_in_bytes: 2316761999 },
      { name: 'windows-first-run-open', size_in_bytes: 5616893 },
    ],
  });
  await assert.rejects(run(process.execPath, [script, ...offline(dir)]), (error: any) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /no green run on this commit kept windows-first-run-voice/);
    assert.match(
      error.stderr,
      /voice is the default, and a tag build only ever runs the open walk/,
    );
    return true;
  });
});

/*
 * The checksum file is what a person verifies their download with, so a wrong line in it fails their
 * check on a correct download. Presence was the whole of the old test, and a stale file from an
 * earlier build is present.
 */
test('a checksum file whose installer line is a different digest refuses', async () => {
  const dir = fixture();
  writeFileSync(
    join(dir, 'SHA256SUMS-win32-x64'),
    [
      `${'9'.repeat(64)}  mute-Setup-x64.exe`,
      `${'b'.repeat(64)}  mute-Runtime-win32-x64.tar.gz`,
      `${'c'.repeat(64)}  mute-Runtime-win32-x64.tar.gz.part1`,
      `${'d'.repeat(64)}  mute-Runtime-win32-x64.tar.gz.part2`,
      '',
    ].join('\n'),
  );
  await assert.rejects(
    () => run(process.execPath, [script, ...offline(dir)]),
    (error: any) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /has a digest that is not the file's: mute-Setup-x64\.exe/);
      return true;
    },
  );
});

test('a checksum file naming a file the release does not have refuses', async () => {
  const dir = fixture();
  writeFileSync(
    join(dir, 'SHA256SUMS-linux-x64'),
    `${'e'.repeat(64)}  mute-linux-x64.tar.gz\n${'2'.repeat(64)}  something-else.tar.gz\n`,
  );
  await assert.rejects(
    () => run(process.execPath, [script, ...offline(dir)]),
    (error: any) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /names something-else\.tar\.gz/);
      return true;
    },
  );
});

test('a checksum file that is not a list of digests refuses', async () => {
  const dir = fixture();
  writeFileSync(join(dir, 'SHA256SUMS-win32-x64'), 'sorry, no checksums today\n');
  await assert.rejects(
    () => run(process.execPath, [script, ...offline(dir)]),
    (error: any) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /that are not a sha256 and a file name/);
      return true;
    },
  );
});

test('a complete, current release is promoted, and the request it sends says so', async () => {
  const dir = fixture();
  const seen: { method?: string; url?: string; body?: string } = {};
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      seen.method = request.method;
      seen.url = request.url;
      seen.body = body;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: 42, prerelease: false }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    const { stdout } = await run(process.execPath, [
      script,
      ...offline(dir, ['--apply', '--endpoint', `http://127.0.0.1:${port}`]),
    ]);
    assert.match(stdout, /PROMOTED/);
    assert.match(stdout, /run 53212307747 kept windows-installer \(2316761999 bytes\)/);
    assert.match(
      stdout,
      /run 53212307747 kept windows-first-run-voice \(3536528 bytes\), so a packaged voice walk passed on this commit/,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.equal(seen.method, 'PATCH');
  assert.equal(seen.url, '/repos/Ansygroup/mute/releases/42');
  assert.deepEqual(JSON.parse(seen.body ?? '{}'), { prerelease: false, make_latest: true });
});

/*
 * The tag itself is one of two shapes, and the gate resolves both to the commit before comparing it
 * with the manifests. Both arms of that ternary used to be `ref.object.sha`, so it decided nothing:
 * every mute tag since 0.10.29 is annotated, so the gate compared the manifests against a tag object's
 * sha and would have refused a correct release as stale. These two cases assert which read was made,
 * not only that the answer was right - an answer that is right by accident is the defect.
 */
async function tagServer(type: 'tag' | 'commit', dir: string) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    const url = request.url ?? '';
    response.writeHead(200, { 'content-type': 'application/json' });
    if (url.includes('/releases/tags/')) {
      response.end(readFileSync(join(dir, 'release.json'), 'utf8'));
      return;
    }
    if (url.includes('/git/ref/tags/')) {
      response.end(
        JSON.stringify({
          ref: 'refs/tags/mute-v0.10.33',
          object: { type, sha: type === 'tag' ? 't'.repeat(40) : commit },
        }),
      );
      return;
    }
    if (url.includes('/git/tags/')) {
      response.end(
        JSON.stringify({ tag: 'mute-v0.10.33', object: { type: 'commit', sha: commit } }),
      );
      return;
    }
    response.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  return {
    requests,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const noCommit = (dir: string, port: number) => [
  'mute-v0.10.33',
  '--assets',
  dir,
  '--runs',
  join(dir, 'runs.json'),
  '--artifacts',
  join(dir, 'artifacts.json'),
  '--endpoint',
  `http://127.0.0.1:${port}`,
];

test('an annotated tag is resolved through its tag object to the commit', async () => {
  const dir = fixture();
  const server = await tagServer('tag', dir);
  try {
    const { stdout } = await run(process.execPath, [script, ...noCommit(dir, server.port)]);
    assert.match(stdout, /PROMOTE/);
    assert.ok(
      server.requests.some((url) => url.includes(`/git/tags/${'t'.repeat(40)}`)),
      'the tag object was never read, so the commit came from somewhere else',
    );
  } finally {
    await server.close();
  }
});

test('a lightweight tag is the commit, and no tag object is read', async () => {
  const dir = fixture();
  const server = await tagServer('commit', dir);
  try {
    const { stdout } = await run(process.execPath, [script, ...noCommit(dir, server.port)]);
    assert.match(stdout, /PROMOTE/);
    assert.ok(
      !server.requests.some((url) => url.includes('/git/tags/')),
      'a lightweight tag points at the commit, so nothing should have been read past its ref',
    );
  } finally {
    await server.close();
  }
});
