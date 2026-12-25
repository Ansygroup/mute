import assert from 'node:assert/strict';
import test from 'node:test';
import {
  busyDeadline,
  busyMessage,
  busyPhase,
  readStateWhileBusy,
} from '../src/web/lib/state-read.ts';

// A fresh Windows install answered /api/state late while an update was preparing, the renderer's
// single 15-second deadline fired, and the person was left with "did not finish within 15 seconds.
// Try again" - and Try again failed the same way. The chat is the product; an update is background.
// These are the rules that came out of it.

const timeout = () =>
  Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' });
const state = { threadId: 't1' } as never;
const never = new AbortController().signal;

test('a read that answers first time is returned and nothing else happens', async () => {
  const phases: string[] = [];
  const answer = await readStateWhileBusy({
    signal: never,
    read: async () => state,
    phase: async () => 'downloading',
    onPhase: (message) => phases.push(message),
  });
  assert.equal(answer, state);
  assert.deepEqual(phases, []);
});

test('a transient timeout gets one more attempt before it is reported', async () => {
  let calls = 0;
  const answer = await readStateWhileBusy({
    signal: never,
    read: async () => {
      calls += 1;
      if (calls === 1) throw timeout();
      return state;
    },
    phase: async () => undefined,
    onPhase: () => {},
    wait: async () => {},
  });
  assert.equal(answer, state);
  assert.equal(calls, 2);
});

test('a stall with no phase to name is reported after that second attempt', async () => {
  let calls = 0;
  await assert.rejects(
    readStateWhileBusy({
      signal: never,
      read: async () => {
        calls += 1;
        throw timeout();
      },
      phase: async () => undefined,
      onPhase: () => {},
      wait: async () => {},
    }),
    /timed out/,
  );
  assert.equal(calls, 2, 'one retry, not a loop, when nothing says the app is busy');
});

test('an update preparing keeps the read waiting, and the message names the phase', async () => {
  let calls = 0;
  const messages: string[] = [];
  const answer = await readStateWhileBusy({
    signal: never,
    read: async () => {
      calls += 1;
      if (calls < 6) throw timeout();
      return state;
    },
    phase: async () => 'preparing',
    onPhase: (message) => messages.push(message),
    wait: async () => {},
  });
  assert.equal(answer, state);
  assert.equal(calls, 6, 'five timeouts in a row while the app was preparing, and none was fatal');
  assert.equal(messages.length, 5);
  assert.equal(messages[0], 'Mute is preparing the update. The chat opens when it is done.');
});

test('the waiting ends when the phase does, with the one free attempt already spent', async () => {
  let calls = 0;
  let phase: string | undefined = 'preparing';
  await assert.rejects(
    readStateWhileBusy({
      signal: never,
      read: async () => {
        calls += 1;
        throw timeout();
      },
      phase: async () => phase,
      onPhase: () => {},
      wait: async () => {
        if (calls === 2) phase = undefined;
      },
    }),
    /timed out/,
  );
  assert.equal(calls, 3, 'two attempts while it was busy, then one more once it was not');
});

test('a downloading update says so, and it keeps waiting past any fixed budget', async () => {
  let calls = 0;
  const messages: string[] = [];
  const answer = await readStateWhileBusy({
    signal: never,
    read: async () => {
      calls += 1;
      if (calls < 30) throw timeout();
      return state;
    },
    phase: async () => 'downloading',
    onPhase: (message) => messages.push(message),
    wait: async () => {},
  });
  assert.equal(answer, state);
  assert.equal(calls, 30, 'thirty attempts is far past one deadline, and none of them was fatal');
  assert.equal(messages[0], 'Mute is downloading the update. The chat opens when it is done.');
});

test('an error that is not a timeout is thrown at once, not retried', async () => {
  let calls = 0;
  await assert.rejects(
    readStateWhileBusy({
      signal: never,
      read: async () => {
        calls += 1;
        throw new Error('the database refused the connection');
      },
      phase: async () => 'downloading',
      onPhase: () => {},
      wait: async () => {},
    }),
    /database refused/,
  );
  assert.equal(calls, 1);
});

test('a page that is going away stops the loop instead of waiting for ever', async () => {
  const controller = new AbortController();
  let calls = 0;
  const attempt = readStateWhileBusy({
    signal: controller.signal,
    read: async () => {
      calls += 1;
      throw timeout();
    },
    phase: async () => 'downloading',
    onPhase: () => {},
    wait: async (_ms, signal) => {
      controller.abort();
      if (signal.aborted) throw signal.reason;
    },
  });
  await assert.rejects(attempt);
  assert.ok(calls <= 2, `expected the loop to stop, it called ${calls} times`);
});

test('the phase names only the two states the desktop reports as busy', () => {
  assert.equal(busyPhase('preparing'), 'preparing');
  assert.equal(busyPhase('downloading'), 'downloading');
  assert.equal(busyPhase('ready'), undefined);
  assert.equal(busyPhase('checking'), undefined);
  assert.equal(busyPhase(undefined), undefined);
  assert.equal(
    busyMessage('downloading'),
    'Mute is downloading the update. The chat opens when it is done.',
  );
});

test('an update that never finishes is a dead end, and it says how long it waited', async () => {
  // The loop used to have no bound while the desktop reported a phase, so a wedged updater left
  // "The chat opens when it is done" on screen with nothing that ever changed it.
  let clock = 0;
  let calls = 0;
  await assert.rejects(
    readStateWhileBusy({
      signal: never,
      read: async () => {
        calls += 1;
        // A loop with no bound would run forever here; this makes that a failure rather than a hang.
        if (calls > 6) throw new Error('the loop never stopped');
        throw timeout();
      },
      phase: async () => 'preparing',
      onPhase: () => {},
      wait: async () => {
        clock += 40_000;
      },
      now: () => clock,
      busyDeadlineMs: 120_000,
    }),
    /preparing the update for 2 minutes, so the chat cannot open\. Reopen Mute once the update has finished\./,
  );
  assert.ok(calls <= 4, `expected the bound to stop the loop, it called ${calls} times`);
});

test('the wait the message states is the wait that happened, not a constant', () => {
  assert.match(
    busyDeadline('downloading', 60_000).message,
    /downloading the update for 1 minute, so the chat cannot open/,
  );
  assert.match(
    busyDeadline('preparing', 300_000).message,
    /preparing the update for 5 minutes, so the chat cannot open/,
  );
});
