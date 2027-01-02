import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const script = new URL('../src/server/sandbox/sandbox-run.sh', import.meta.url).pathname;
const hasBwrap = spawnSync('sh', ['-c', 'command -v bwrap']).status === 0;

test(
  'sandbox-run: writes persist in the workspace, system is read-only, network is off',
  { skip: !hasBwrap && 'bwrap not installed in this environment' },
  () => {
    const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
    const out = execFileSync(script, [
      workspace,
      '--',
      'sh',
      '-c',
      'echo hello > /workspace/note.txt; echo x > /usr/nope.txt 2>&1 || echo WRITE-BLOCKED; curl -s -m 3 https://example.com || echo NETWORK-BLOCKED',
    ]).toString();
    assert.match(out, /WRITE-BLOCKED/);
    assert.match(out, /NETWORK-BLOCKED/);
    assert.equal(readFileSync(join(workspace, 'note.txt'), 'utf8').trim(), 'hello');
  },
);

test(
  'sandbox-run: refuses to run without a command',
  { skip: !hasBwrap && 'bwrap not installed in this environment' },
  () => {
    const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
    const result = spawnSync(script, [workspace, '--'], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no command given/);
  },
);

test(
  'sandbox-run: host environment does not leak into the box',
  { skip: !hasBwrap && 'bwrap not installed in this environment' },
  () => {
    const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
    const out = execFileSync(
      script,
      [
        workspace,
        '--',
        'sh',
        '-c',
        'echo "SENTINEL=[$SANDBOX_SENTINEL_SECRET] CONTROL=[$MUTE_SANDBOX_NETWORK] HOME=$HOME PATH=$PATH"',
      ],
      {
        env: {
          PATH: process.env.PATH,
          SANDBOX_SENTINEL_SECRET: 'must-not-appear',
          MUTE_SANDBOX_NETWORK: '0',
        },
      },
    ).toString();
    assert.match(out, /SENTINEL=\[\] CONTROL=\[\] HOME=\/workspace PATH=\/usr\/bin:\/bin/);
    assert.doesNotMatch(out, /must-not-appear/);
  },
);

// The writable-path checks run before bwrap is invoked, so these need no
// bwrap and must not skip: a rejection that only runs where bwrap exists
// would leave the escape unguarded exactly where it cannot be observed.
test('sandbox-run: a symlinked writable path is refused, outside untouched', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
  const outside = mkdtempSync(join(tmpdir(), 'sandbox-outside-'));
  symlinkSync(outside, join(workspace, 'link'), 'dir');
  mkdirSync(join(workspace, 'real'));
  symlinkSync(outside, join(workspace, 'real', 'link'), 'dir');
  for (const paths of ['link', 'real/link']) {
    const result = spawnSync(
      script,
      [workspace, '--', 'sh', '-c', 'echo escaped > /workspace/link/pwned.txt'],
      {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, MUTE_SANDBOX_PATHS: paths },
      },
    );
    assert.equal(result.status, 2, paths);
    assert.match(result.stderr, /must not cross a symlink/, paths);
  }
  assert.equal(existsSync(join(outside, 'pwned.txt')), false);
});

test('sandbox-run: "." as a writable path is refused, not the whole workspace', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
  const result = spawnSync(script, [workspace, '--', 'true'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, MUTE_SANDBOX_PATHS: '.' },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /must stay inside the workspace/);
});
