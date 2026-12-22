// A single-image deployment runs the app and Chromium in one container, with no Docker daemon to
// Exec into. The bridge is the same program either way; only the way it is started differs, and
// The namespace is the container's, so a browser session started locally is the same session the
// Container deployment would have served.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  browserNamespace,
  containerBridgeProcess,
  localBridgeProcess,
} from '../src/providers/container-browser/index.ts';
import { bridgeSocketPath } from '../src/providers/container-browser/protocol.ts';

const captured: { command: string; args: string[] }[] = [];

function launcher() {
  return ((command: string, args: string[]) => {
    captured.push({ command, args });
    throw new Error('the launcher stops before a process starts');
  }) as never;
}

test('the local launcher starts the bridge in this container, with no docker', () => {
  captured.length = 0;
  const processes = localBridgeProcess(launcher());
  assert.throws(() => processes.launch(), /stops before a process starts/);
  assert.throws(() => processes.launchPersistent(), /stops before a process starts/);
  assert.equal(captured.length > 0, true, 'the bridge is started');
  for (const call of captured) {
    assert.equal(call.command, 'node', JSON.stringify(captured));
    assert.equal(call.args[0], '/app/bridge.mjs', JSON.stringify(captured));
    assert.equal(call.args.includes('exec'), false, JSON.stringify(captured));
    assert.equal(call.args.includes('docker'), false, JSON.stringify(captured));
  }
});

test('the container launcher still goes through docker exec', () => {
  captured.length = 0;
  const processes = containerBridgeProcess(launcher(), 'mute-browser');
  assert.throws(() => processes.launch(), /stops before a process starts/);
  assert.throws(() => processes.launchPersistent(), /stops before a process starts/);
  assert.equal(captured.length > 0, true, 'the bridge is started');
  for (const call of captured) {
    assert.equal(call.command, 'docker', JSON.stringify(captured));
    assert.deepEqual(call.args.slice(0, 3), ['exec', '-i', '--user'], JSON.stringify(captured));
  }
});

test('both deployments address the same browser namespace', () => {
  assert.equal(browserNamespace('/srv/mute'), browserNamespace('/srv/mute'));
  assert.notEqual(browserNamespace('/srv/mute'), browserNamespace('/srv/other'));
});

test('the bridge socket is the image path unless the deployment names another', () => {
  assert.equal(bridgeSocketPath({}), '/data/control.sock');
  assert.equal(
    bridgeSocketPath({ MUTE_BROWSER_SOCKET: ' /run/mute/control.sock ' }),
    '/run/mute/control.sock',
  );
});
