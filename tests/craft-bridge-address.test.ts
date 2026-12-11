import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import test from 'node:test';
import { craftBridgeCommand, craftBridgePort } from '../src/server/craft-bridge.ts';

/**
 * This starts the real bridge, so it needs `npx` to fetch the pinned supergateway and the
 * craft-anything CLI on PATH. CI has neither and no network for the fetch, so the test is opt-in:
 * `MUTE_CRAFT_BRIDGE_LIVE=1 npx tsx --test tests/craft-bridge-address.test.ts`. The pull request
 * carries the output of the run that was made with it set.
 */
const live = process.env.MUTE_CRAFT_BRIDGE_LIVE === '1';

/** The local addresses this machine says are listening on the bridge's port. */
function listeners(): string[] {
  const table = execFileSync('ss', ['-ltn'], { encoding: 'utf8' });
  return table
    .split('\n')
    .filter((line) => line.includes(`:${craftBridgePort}`))
    .map((line) => line.trim().split(/\s+/)[3] ?? '');
}

test(
  'the bridge listens on loopback and nothing else on the machine can reach it',
  { skip: live ? false : 'set MUTE_CRAFT_BRIDGE_LIVE=1 to start the real bridge' },
  async () => {
    const { command, args } = craftBridgeCommand();
    const child = spawn(command, args, { stdio: 'ignore' });
    try {
      const deadline = Date.now() + 90_000;
      let listening: string[] = [];
      while (Date.now() < deadline) {
        listening = listeners();
        if (listening.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      assert.deepEqual(
        listening,
        [`127.0.0.1:${craftBridgePort}`],
        `the bridge is listening on: ${listening.join(', ') || 'nothing'}`,
      );
    } finally {
      child.kill('SIGTERM');
    }
  },
);
