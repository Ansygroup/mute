// A single-image deployment runs the app and its tools in one container, with no Docker daemon to
// Start a workspace container in. The command, the limits and the frames stay the workspace
// Container's; only the way the supervisor starts differs, and these are the arguments it starts
// With, not a description of them.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  containerWorkspaceProcess,
  localWorkspaceProcess,
  type WorkspaceTarget,
} from '../src/providers/docker/command.ts';
import { containerUser } from '../src/shared/container-per-task.ts';

const captured: { command: string; args: string[]; cwd: string | undefined }[] = [];

function launcher() {
  return ((command: string, args: string[], options: { cwd?: string }) => {
    captured.push({ command, args, cwd: options.cwd });
    throw new Error('the launcher stops before a process starts');
  }) as never;
}

const target = (overrides: Partial<WorkspaceTarget> = {}): WorkspaceTarget => ({
  id: 'thread-identity',
  directory: '/workspace/thread-identity',
  install: false,
  ...overrides,
});

test('the local launcher runs the supervisor in this container, with no docker', () => {
  captured.length = 0;
  const processes = localWorkspaceProcess(launcher(), { workspaceRoot: '/srv/workspaces' });
  assert.throws(() => processes.launch(target())(), /stops before a process starts/);
  assert.equal(captured.length, 1, JSON.stringify(captured));
  const [call] = captured;
  assert.equal(call?.command, '/usr/bin/python3', JSON.stringify(captured));
  assert.deepEqual(call?.args.slice(0, 3), ['-I', '-u', '-c'], JSON.stringify(captured));
  assert.equal(call?.args.includes('docker'), false, JSON.stringify(captured));
  assert.equal(call?.cwd, '/srv/workspaces/thread-identity', JSON.stringify(captured));
});

test('the local launcher maps a workspace path to the directory this machine has', () => {
  captured.length = 0;
  const processes = localWorkspaceProcess(launcher(), { workspaceRoot: '/srv/workspaces' });
  assert.throws(() => processes.launch(target({ directory: '/workspace/some-other-thread' }))());
  assert.equal(captured[0]?.cwd, '/srv/workspaces/some-other-thread', JSON.stringify(captured));
});

test('a connected-CLI install runs outside the task directory, in both deployments', () => {
  captured.length = 0;
  assert.throws(() =>
    localWorkspaceProcess(launcher(), { workspaceRoot: '/srv/workspaces' }).launch(
      target({ install: true }),
    )(),
  );
  assert.throws(() =>
    containerWorkspaceProcess(launcher(), { container: 'mute-workspace' }).launch(
      target({ install: true }),
    )(),
  );
  assert.equal(captured[0]?.cwd, '/var/tmp', JSON.stringify(captured));
  assert.equal(captured[1]?.command, 'docker', JSON.stringify(captured));
  assert.equal(
    captured[1]?.args[captured[1].args.indexOf('--workdir') + 1],
    '/var/tmp',
    JSON.stringify(captured),
  );
});

test('the container launcher still goes through docker exec', () => {
  captured.length = 0;
  const processes = containerWorkspaceProcess(launcher(), { container: 'mute-workspace' });
  assert.throws(() => processes.launch(target())(), /stops before a process starts/);
  const [call] = captured;
  assert.equal(call?.command, 'docker', JSON.stringify(captured));
  // The user is the one the task container was created with, which is the host process's own.
  // Pinning a literal here would pass on a runner whose uid happens to match and fail on the
  // host this fix exists for, which is the assumption the sandbox carried.
  assert.deepEqual(
    call?.args.slice(0, 4),
    ['exec', '-i', '--user', containerUser()],
    JSON.stringify(captured),
  );
  assert.equal(call?.args.includes('mute-workspace'), true, JSON.stringify(captured));
  assert.equal(call?.args[captured[0].args.indexOf('--workdir') + 1], '/workspace/thread-identity');
});

test('only the container deployment sweeps processes by user id', () => {
  assert.equal(containerWorkspaceProcess(launcher(), { container: 'mute-workspace' }).sweep, true);
  // The app runs under the user id that sweep matches, so a local sweep would stop Mute itself.
  assert.equal(
    localWorkspaceProcess(launcher(), { workspaceRoot: '/srv/workspaces' }).sweep,
    false,
  );
});
