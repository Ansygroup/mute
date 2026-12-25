import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cappedTimeout, taskSandbox } from '../src/shared/task-limits.ts';

// Per-task limits in the workspace sandbox: folders, network and time.
// Each case runs real bwrap and checks the effect it produces.

const script = new URL('../src/server/sandbox/sandbox-run.sh', import.meta.url).pathname;
const hasBwrap = spawnSync('sh', ['-c', 'command -v bwrap']).status === 0;
// A skip here is not a pass. Without bwrap these limits are untested on the one configuration that
// has no sandbox, which is what a deployment without Docker runs, and the run still reports green.
// So the absence is said out loud, and a job that must exercise the limits makes it a failure.
if (!hasBwrap) {
  if (process.env.MUTE_REQUIRE_SANDBOX === '1')
    throw new Error(
      'sandbox limits: bwrap is not installed, so the sandbox limits were not exercised. This job requires them (MUTE_REQUIRE_SANDBOX=1).',
    );
  process.stderr.write(
    'sandbox limits: NOT RUN. bwrap is not installed, so the workspace limits were not exercised on this machine. Set MUTE_REQUIRE_SANDBOX=1 where they must run.\n',
  );
}
const skip = !hasBwrap && 'bwrap not installed in this environment';

function run(workspace: string, command: string[], env: Record<string, string> = {}) {
  return spawnSync(script, [workspace, '--', ...command], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('sandbox limits: only the listed folders stay writable', { skip }, () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-limits-'));
  const result = run(
    workspace,
    [
      'sh',
      '-c',
      'echo in > /workspace/out/ok.txt; echo out > /workspace/note.txt 2>&1 || echo OUT-BLOCKED',
    ],
    { MUTE_SANDBOX_PATHS: 'out' },
  );
  assert.match(result.stdout, /OUT-BLOCKED/);
  assert.equal(readFileSync(join(workspace, 'out', 'ok.txt'), 'utf8').trim(), 'in');
});

test('sandbox limits: a path that leaves the workspace is refused', { skip }, () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-limits-'));
  const result = run(workspace, ['sh', '-c', 'echo hi'], { MUTE_SANDBOX_PATHS: '../escape' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /must stay inside the workspace/);
});

test('sandbox limits: the network stays off unless the task declares it', { skip }, async () => {
  const server = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-limits-'));
  const connect = `bash -c 'echo > /dev/tcp/127.0.0.1/${port} && echo NET-OK || echo NET-BLOCKED'`;
  try {
    const off = run(workspace, ['sh', '-c', connect]);
    assert.match(off.stdout, /NET-BLOCKED/);
    const on = run(workspace, ['sh', '-c', connect], { MUTE_SANDBOX_NETWORK: '1' });
    assert.match(on.stdout, /NET-OK/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('sandbox limits: a command is killed at its second limit', { skip }, () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-limits-'));
  const started = Date.now();
  const result = run(workspace, ['sh', '-c', 'sleep 20; echo FINISHED'], {
    MUTE_SANDBOX_SECONDS: '1',
  });
  const elapsed = Date.now() - started;
  assert.equal(result.status, 124);
  assert.doesNotMatch(result.stdout, /FINISHED/);
  assert.ok(elapsed < 15_000, `took ${elapsed}ms`);
});

test('sandbox limits: a bad second limit is refused before anything runs', { skip }, () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-limits-'));
  const result = run(workspace, ['sh', '-c', 'echo hi'], { MUTE_SANDBOX_SECONDS: 'soon' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /whole number of seconds/);
});

test('sandbox limits: a task session carries the limits its tools allow', () => {
  const quiet = taskSandbox(['read_source', 'files']);
  assert.equal(quiet.environment.MUTE_SANDBOX_NETWORK, '0');
  assert.equal(quiet.environment.MUTE_SANDBOX_PATHS, undefined);
  assert.equal(quiet.timeoutMs, undefined);

  const browsing = taskSandbox(['browser', 'files'], {
    paths: ['tasks/t1/drafts', 'tasks/t1/outputs'],
    seconds: 30,
  });
  assert.equal(browsing.environment.MUTE_SANDBOX_NETWORK, '1');
  assert.equal(browsing.environment.MUTE_SANDBOX_PATHS, 'tasks/t1/drafts:tasks/t1/outputs');
  assert.equal(browsing.environment.MUTE_SANDBOX_SECONDS, '30');
  assert.equal(browsing.timeoutMs, 30_000);

  assert.equal(taskSandbox(undefined).environment.MUTE_SANDBOX_NETWORK, '1');
  assert.equal(cappedTimeout(600_000, 30_000), 30_000);
  assert.equal(cappedTimeout(1_000, 30_000), 1_000);
  assert.equal(cappedTimeout(undefined, 30_000), 30_000);
  assert.equal(cappedTimeout(1_000, undefined), 1_000);
});

test('sandbox limits: the default keeps the whole workspace writable', { skip }, () => {
  const workspace = mkdtempSync(join(tmpdir(), 'sandbox-limits-'));
  execFileSync(script, [workspace, '--', 'sh', '-c', 'echo hi > /workspace/note.txt']);
  assert.equal(readFileSync(join(workspace, 'note.txt'), 'utf8').trim(), 'hi');
});
