// The local browser driver was built, tested and then never selected: composition always built the
// Container driver, so `BROWSER_CONTAINER=local` was a name the constructor rejected. These test the
// Choice, not a launcher in isolation: which driver the environment selects, and what an unknown
// Value does at startup.

import assert from 'node:assert/strict';
import test from 'node:test';
import { browserComputerFor } from '../src/providers/container-browser/index.ts';
import {
  bridgeProgramPath,
  bridgeSocketPath,
} from '../src/providers/container-browser/protocol.ts';

const captured: { command: string; args: string[] }[] = [];

function launcher() {
  return ((command: string, args: string[]) => {
    captured.push({ command, args });
    throw new Error('the launcher stops before a process starts');
  }) as never;
}

const start = (env: Record<string, string | undefined>) => {
  captured.length = 0;
  const computer = browserComputerFor({ env, dataRoot: '/srv/mute', spawn: launcher() });
  // Asking for a page is what starts a bridge, so this is where the choice shows itself.
  return computer
    .act('choice-thread', { action: 'snapshot' } as never)
    .then(() => 'started')
    .catch((error: Error) => error);
};

test('BROWSER_CONTAINER=local starts the bridge in this container, with no docker', async () => {
  const outcome = await start({ BROWSER_CONTAINER: 'local' });
  assert.equal(outcome instanceof Error, true, `the driver answered ${String(outcome)}`);
  assert.equal(captured.length > 0, true, 'no bridge was started');
  for (const call of captured) {
    assert.equal(call.command, 'node', JSON.stringify(captured));
    assert.equal(call.args.includes('docker'), false, JSON.stringify(captured));
    assert.equal(call.args.includes('exec'), false, JSON.stringify(captured));
  }
});

test('any other value keeps the container driver, and no value keeps the default', async () => {
  for (const env of [
    { BROWSER_CONTAINER: 'mute-browser' },
    { BROWSER_CONTAINER: 'mute-browser-second' },
    {},
  ]) {
    const outcome = await start(env);
    assert.equal(outcome instanceof Error, true, `the driver answered ${String(outcome)}`);
    assert.equal(captured.length > 0, true, `${JSON.stringify(env)} started no bridge`);
    for (const call of captured) {
      assert.equal(call.command, 'docker', JSON.stringify({ env, captured }));
      assert.deepEqual(call.args.slice(0, 2), ['exec', '-i'], JSON.stringify({ env, captured }));
    }
  }
});

test('a value that names no Mute browser fails at startup with a message that says so', () => {
  assert.throws(
    () => browserComputerFor({ env: { BROWSER_CONTAINER: 'nope' }, dataRoot: '/srv/mute' }),
    /BROWSER_CONTAINER must identify a Mute browser/,
  );
});

test('the bridge program and its socket are the deployment’s to name', () => {
  assert.equal(bridgeProgramPath({}), '/app/bridge.mjs');
  assert.equal(
    bridgeProgramPath({ MUTE_BRIDGE_PATH: ' /srv/mute/build/bridge.mjs ' }),
    '/srv/mute/build/bridge.mjs',
  );
  assert.equal(bridgeSocketPath({}), '/data/control.sock');
});
