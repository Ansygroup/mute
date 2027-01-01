import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The two waits in the first-run walk, proven against the source rather than against a copy of it.
 *
 * Both were wall clocks that read a silence as an answer: the teardown gave an app 35 seconds and
 * called it hung, and the walk gave a page 5 seconds and called it empty. On 25 December the first
 * one fired 106.3 seconds late because the runner was importing a runtime, and the app it had
 * already called hung exited at 132.9 seconds. On 31 December the second one gave up on a page that
 * was still working. Neither could tell "still going" from "gone", because neither looked at
 * anything except the clock.
 *
 * The functions are sliced out of the scripts, so this file cannot pass while the scripts say
 * something else. If a marker below moves, this file fails loudly and the marker is what to update;
 * that is the cost of proving the real code instead of a re-implementation of it.
 */
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const voiceSource = readFileSync(join(repo, 'scripts/first-run-voice.mjs'), 'utf8');
const driverSource = readFileSync(join(repo, 'scripts/lib/browser-driver.mjs'), 'utf8');

function slice(startMark, endMark, source = voiceSource) {
  const start = source.indexOf(startMark);
  assert.ok(
    start >= 0,
    `the proof's start marker is not in the source: ${JSON.stringify(startMark)}`,
  );
  const end = source.indexOf(endMark, start + 1);
  assert.ok(
    end > start,
    `the proof's end marker is not after its start: ${JSON.stringify(endMark)}`,
  );
  return source.slice(start, end);
}

let clock = 0;
const delay = async (ms) => {
  clock += ms;
};
const join2 = (...parts) => parts.join('/');
const profile = '/profile';

/* The teardown's settle wait (0019), sliced with the state it is built on. */
const settleSource = slice('const runtimeState =', 'async function quit()');
const settle = new Function(
  'app',
  'readFile',
  'delay',
  'join',
  'profile',
  `${settleSource}\nreturn { runtimeState, waitForRuntimeToSettle };`,
);

/* The teardown's quit wait (0020), sliced with the loop that decides it. */
const quitSource = slice('  let stopped = false;', '  if (!stopped) {');
const quit = new Function(
  'readFile',
  'join',
  'delay',
  'app',
  'profile',
  'closed',
  'askedAt',
  `return (async () => { ${quitSource} return { stopped, waited, quietMs }; })();`,
);

async function onVirtualClock(body) {
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    return await body();
  } finally {
    Date.now = realNow;
  }
}

const growing = (t) => {
  let text = 'start\n';
  for (let i = 1; i * 5_000 <= t; i += 1) text += `line ${i} at ${i * 5_000}\n`;
  return text;
};

test('the settle wait reads the record, not the clock: preparing, then prepared, is settled', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    const record = (t) =>
      t < 40_000
        ? 'Preparing local runtime. ms=1000\n'
        : 'Preparing local runtime.\nLocal runtime prepared. ms=40000\n';
    const { waitForRuntimeToSettle } = settle(
      { exitCode: null, signalCode: null },
      async () => record(clock),
      delay,
      join2,
      profile,
    );
    assert.equal(await waitForRuntimeToSettle(), 'settled');
    assert.equal(clock, 40_000, 'it waited until the record said the install was done');
  });
});

test('the settle wait says "never-saw-it" when the record says nothing at all', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    const { waitForRuntimeToSettle } = settle(
      { exitCode: null, signalCode: null },
      async () => '',
      delay,
      join2,
      profile,
    );
    assert.equal(await waitForRuntimeToSettle(), 'never-saw-it');
    assert.equal(clock, 62_000, 'a minute of nothing is reported, not waited out for five');
  });
});

test('the settle wait is instant on a record that has already settled', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    const { waitForRuntimeToSettle } = settle(
      { exitCode: null, signalCode: null },
      async () => 'Local runtime prepared. ms=86256\n',
      delay,
      join2,
      profile,
    );
    assert.equal(await waitForRuntimeToSettle(), 'settled');
    assert.equal(clock, 0);
  });
});

test('the settle wait stops at once for an app that has already exited', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    const { waitForRuntimeToSettle } = settle(
      { exitCode: 0, signalCode: null },
      async () => '',
      delay,
      join2,
      profile,
    );
    assert.equal(await waitForRuntimeToSettle(), 'gone');
    assert.equal(clock, 0);
  });
});

test('a quiet app that keeps writing is not called hung: 25 December, 132 s', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    let exit;
    const closed = new Promise((resolve) => {
      exit = resolve;
    });
    let fired = false;
    const result = await quit(
      async () => {
        const text = growing(clock);
        if (!fired && clock >= 132_000) {
          fired = true;
          exit();
        }
        return text;
      },
      join2,
      delay,
      { pid: 1 },
      profile,
      closed,
      0,
    );
    assert.equal(result.stopped, true, 'the app exited and the wait saw it');
    assert.equal(clock, 132_000);
  });
});

test('the same 132 s app against a flat 35 s clock is the old red, for comparison', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    let exit;
    const closed = new Promise((resolve) => {
      exit = resolve;
    });
    let fired = false;
    const tick = async (ms) => {
      clock += ms;
      if (!fired && clock >= 132_000) {
        fired = true;
        exit();
      }
    };
    const stopped = await Promise.race([closed.then(() => true), tick(35_000).then(() => false)]);
    assert.equal(stopped, false, 'a flat clock calls this app hung while it is still writing');
    assert.equal(clock, 35_000);
  });
});

test('a healthy app is not made to wait for the quiet budget', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    let exit;
    const closed = new Promise((resolve) => {
      exit = resolve;
    });
    let fired = false;
    const result = await quit(
      async () => {
        if (!fired && clock >= 4_000) {
          fired = true;
          exit();
        }
        return 'start\n';
      },
      join2,
      delay,
      { pid: 1 },
      profile,
      closed,
      0,
    );
    assert.equal(result.stopped, true);
    assert.equal(clock, 4_000);
  });
});

test('an app that never exits and never writes still fails, on silence, and says how much', async () => {
  await onVirtualClock(async () => {
    clock = 0;
    const result = await quit(
      async () => 'start\n',
      join2,
      delay,
      { pid: 1 },
      profile,
      new Promise(() => {}),
      0,
    );
    assert.equal(result.stopped, false);
    assert.equal(result.quietMs, 35_000, 'the number the failure line prints');
    assert.equal(clock, 36_000);
  });
});

test("the walk reads the app's own getting-ready screen as a preparation screen", () => {
  /*
   * 31 December: the walk finished onboarding, the page posted its completion, and the app drew
   * `SetupProgress` reading "Getting ready…" while the main process ran the local setup. The page
   * had no `.ob` root and none of the preparation copy, so the walk called it "nothing
   * recognisable", counted five seconds and reported that the onboarding root was gone. The
   * marker below is what makes that screen a screen to wait on.
   */
  assert.match(
    driverSource,
    /setup-progress-status\[role="status"\]/,
    "the driver does not recognise the web app's getting-ready screen",
  );
  const component = readFileSync(join(repo, 'src/web/components/setup-progress.tsx'), 'utf8');
  assert.match(
    component,
    /className="setup-progress-status"/,
    'the component renamed the class the driver looks for',
  );
  assert.match(
    component,
    /role=\{error \? 'alert' : 'status'\}/,
    'the component no longer draws the status role the driver keys on',
  );
  const onboarding = readFileSync(join(repo, 'src/web/pages/onboarding/index.tsx'), 'utf8');
  assert.match(
    onboarding,
    /<SetupProgress title="Getting ready…"/,
    'the onboarding page no longer draws the getting-ready screen',
  );
});

test('the walk keeps waiting on a page it cannot name, and gives up on one that is gone', () => {
  const match = driverSource.match(/const unnamedBudgetMs = ([\d_]+);/);
  assert.ok(match, "the walk's unnamed budget is not in the driver");
  const budget = Number(match[1].replaceAll('_', ''));
  assert.ok(
    budget >= 60_000,
    `a page gets ${budget} ms before it is called empty, which is under a minute`,
  );
  assert.equal(11_000 > budget, false, "31 December's 11 s of silence is no longer a give-up");
  assert.equal(70_000 > budget, true, 'a page gone for over a minute still fails');
});
