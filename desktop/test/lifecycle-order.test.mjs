import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDesktopLifecycle } from '../main/lifecycle.mjs';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function harness({ pendingMove = false, fails = 0 } = {}) {
  const calls = [];
  const saved = { pendingMove };
  let failures = fails;
  const lifecycle = createDesktopLifecycle({
    openDatabase: async () => ({
      get pendingMove() {
        return saved.pendingMove;
      },
      moved: async () => {
        saved.pendingMove = false;
      },
    }),
    prepareRuntime: async ({ database, onMoved } = {}) => {
      calls.push('computer');
      if (failures > 0) {
        failures -= 1;
        throw new Error('The computer did not start.');
      }
      // The real preparation moves the saved data into the computer and then reports it, in that
      // order (desktop/runtime/index.mjs, finishRuntime), and the service is waiting for both.
      if (saved.pendingMove) {
        await database.moved();
        await onMoved?.();
      }
      return { environment: {} };
    },
    stopRuntime: async () => {},
    validateStart: async () => {},
    startEngine: async () => {
      calls.push('engine');
    },
    stopEngine: async () => {},
    onRuntimeStatus: () => {},
    onRuntime: () => {},
  });
  return { lifecycle, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

/*
 * The computer used to be prepared by `start` (and by `warmup` before it), so a launch paid for a
 * 3 GB download, gunzip and import beside the engine's own start: issue 1608 is the run where that
 * starved the window, and the measured 0.10.30 first run spent 108.6 s there while the chat window
 * opened at 14.6 s. Nothing on the launch path prepares it any more.
 */
test('a launch brings the service up and prepares no computer', async () => {
  const { lifecycle, calls } = harness();
  await lifecycle.start();
  await settle();
  assert.deepEqual(calls, ['engine'], 'the launch path is the service and nothing else');
});

test('warmup brings the service up and prepares no computer', async () => {
  // The setup window asks for warmup before the chat window exists; that is the path issue 1608 took.
  const { lifecycle, calls } = harness();
  lifecycle.warmup();
  lifecycle.allowEngine();
  await settle();
  assert.deepEqual(calls, ['engine'], 'the service answers and the computer has not started');
});

test('a computer is prepared when something asks for one, once', async () => {
  const { lifecycle, calls } = harness();
  await lifecycle.start();
  const first = lifecycle.prepareComputer();
  const second = lifecycle.prepareComputer();
  assert.equal(await first, await second, 'a second ask joins the preparation in flight');
  await settle();
  assert.deepEqual(calls, ['engine', 'computer'], 'and it is prepared exactly once');
  const prepared = await lifecycle.prepareComputer();
  await settle();
  assert.equal(
    calls.filter((call) => call === 'computer').length,
    1,
    'a prepared computer is handed back, not prepared again',
  );
  assert.ok(prepared);
});

test('a computer that failed starts again when the person asks it to', async () => {
  const { lifecycle, calls } = harness({ fails: 1 });
  await lifecycle.start();
  await assert.rejects(lifecycle.prepareComputer(), /did not start/);
  await lifecycle.prepareComputer({ retry: true });
  await settle();
  assert.deepEqual(calls, ['engine', 'computer', 'computer'], 'the retry is a second preparation');
});

/*
 * The one case a lazy start must not skip. A profile whose saved data still lives in the native
 * database has to move it into the computer, and the service waits for that: skipping the computer
 * here would hang the engine instead of losing a tool, which is worse than the two minutes.
 */
test('a profile whose saved data has to move still prepares the computer as the service starts', async () => {
  const { lifecycle, calls } = harness({ pendingMove: true });
  await lifecycle.start();
  await settle();
  assert.deepEqual(
    calls,
    ['computer', 'engine'],
    'the move happens first, and the service starts after it',
  );
});

/*
 * The tests above prove the lifecycle no longer prepares anything on its own. What asks for the
 * computer is in the main process, so the two call sites are asserted by name: a change that drops
 * the turn ask, or puts the launch path back, leaves every test above green and puts a first run
 * back on a two minute download before anything can use it.
 */
test('a turn asks for the computer, and the launch path does not', () => {
  const source = readFileSync(join(desktop, 'main', 'main.mjs'), 'utf8');
  const body = (marker, end = '\n') => {
    const at = source.indexOf(marker);
    assert.ok(at >= 0, `${marker} is in the main process`);
    return source.slice(
      at,
      source.indexOf(end, at) === -1 ? source.length : source.indexOf(end, at),
    );
  };
  assert.match(
    body("message?.type === 'mute-working'", '\n  });'),
    /computerWanted\.idle\(\)/,
    'a turn finishing is what asks for the computer on the unattended path',
  );
  assert.ok(
    !/computerWanted\.ask\(/.test(source),
    'a turn starting is not a trigger: 3 GB of download would slow the answer',
  );
  assert.match(
    body("message?.type === 'mute-computer-needed'", '\n    }'),
    /computerWanted\.need\(\)/,
    'a tool that reached for the computer asks for it at once',
  );
  assert.match(
    body('async function prepare(', '\n  })()'),
    /void startComputer\(\)/,
    'the local launch path asks for the computer through the trigger',
  );
  assert.ok(
    !/lifecycle\.start\(\{[^}]*afterPresent/.test(source),
    'the launch no longer hands the computer to the lifecycle',
  );
  assert.match(
    body('function startComputer(', '\n}'),
    /lifecycle\.prepareComputer\(\)/,
    'the trigger is what prepares it',
  );
});
