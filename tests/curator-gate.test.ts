import assert from 'node:assert/strict';
import test from 'node:test';
import { behindOwnerTurn } from '../src/server/curator-gate.ts';
import type { MemoryCurator } from '../src/ports/memory-curator.ts';

const base = (calls: string[]) => {
  const curator: MemoryCurator = {
    id: 'curator',
    configured: true,
    async curate(request) {
      calls.push(request.task);
      return { ok: true };
    },
  };
  return curator;
};

const request = (automatic: boolean) => ({
  task: 'reflect' as const,
  instructions: 'reflect',
  input: {},
  automatic,
});

test('a background call waits for the owner turn to finish', async () => {
  const calls: string[] = [];
  let running = true;
  const slept: number[] = [];
  const logged: string[] = [];
  const gated = behindOwnerTurn(base(calls), {
    turnRunning: async () => running,
    sleep: async (ms) => {
      slept.push(ms);
      if (slept.length === 2) running = false;
    },
    pollMs: 10,
    log: (line) => logged.push(line),
  });
  await gated.curate(request(true));
  assert.deepEqual(calls, ['reflect'], 'the work still ran');
  assert.equal(slept.length, 2, 'it waited twice, then the turn was over');
  assert.match(logged.join('\n'), /curator_waited_for_turn/);
});

test('a background call runs straight away when nothing is running', async () => {
  const calls: string[] = [];
  const logged: string[] = [];
  const gated = behindOwnerTurn(base(calls), {
    turnRunning: async () => false,
    log: (line) => logged.push(line),
  });
  await gated.curate(request(true));
  assert.deepEqual(calls, ['reflect']);
  assert.deepEqual(logged, [], 'no wait, nothing to record');
});

test('an explicit owner request is never delayed', async () => {
  const calls: string[] = [];
  const gated = behindOwnerTurn(base(calls), {
    turnRunning: async () => true,
    sleep: async () => {
      throw new Error('an explicit request must not wait');
    },
  });
  await gated.curate(request(false));
  assert.deepEqual(calls, ['reflect']);
});

test('the wait is bounded and says so when it gives up', async () => {
  const calls: string[] = [];
  const logged: string[] = [];
  let clock = 0;
  const gated = behindOwnerTurn(base(calls), {
    turnRunning: async () => true,
    waitMs: 100,
    pollMs: 40,
    sleep: async (ms) => {
      clock += ms;
    },
    log: (line) => logged.push(line),
  });
  const realNow = Date.now;
  Date.now = () => (clock += 40);
  try {
    await gated.curate(request(true));
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(calls, ['reflect'], 'it went ahead rather than never running');
  assert.match(logged.join('\n'), /curator_gate_expired/);
});
