import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  createMainProfile,
  idleLines,
  idleStretches,
  profileFileName,
  profileLines,
  summariseProfile,
} from '../main/main-profile.mjs';

/*
 * The block that freezes the window has been guessed at three times and named zero times. This
 * instrument's whole value is that its output is a measurement: the function that held the thread and
 * the milliseconds it held it for. These cases are about that number being right, and about the
 * instrument never being able to break startup when it fails.
 */

const profile = {
  nodes: [
    { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 } },
    {
      id: 2,
      callFrame: { functionName: 'readImage', url: 'file:///app/unpack.mjs', lineNumber: 41 },
    },
    { id: 3, callFrame: { functionName: 'hashFile', url: 'file:///app/hash.mjs', lineNumber: 9 } },
    { id: 4, callFrame: { functionName: '', url: 'file:///app/anon.mjs', lineNumber: 0 } },
  ],
  // One sample per millisecond, in microseconds, as V8 reports them.
  samples: [2, 2, 2, 3, 3, 4, 1],
  timeDeltas: [1000, 1000, 1000, 1000, 1000, 1000, 1000],
};

test('self time is attributed to the frame that held the thread, hottest first', () => {
  const summary = summariseProfile(profile);
  assert.deepEqual(summary, [
    { key: 'readImage file:///app/unpack.mjs:42', ms: 3 },
    { key: 'hashFile file:///app/hash.mjs:10', ms: 2 },
    { key: '(anonymous) file:///app/anon.mjs:1', ms: 1 },
    { key: '(root) (native)', ms: 1 },
  ]);
});

test('a function that took most of the window is the first line, not a caller of it', () => {
  const summary = summariseProfile(
    {
      nodes: [
        {
          id: 1,
          callFrame: { functionName: 'startup', url: 'file:///app/main.mjs', lineNumber: 0 },
        },
        {
          id: 2,
          callFrame: { functionName: 'blockingWork', url: 'file:///app/work.mjs', lineNumber: 0 },
        },
      ],
      samples: [1, 2, 2, 2, 2],
      timeDeltas: [1000, 1000, 1000, 1000, 1000],
    },
    { limit: 2 },
  );
  assert.equal(summary[0].key, 'blockingWork file:///app/work.mjs:1');
  assert.equal(summary[0].ms, 4);
  assert.equal(summary[1].ms, 1);
});

test('a profile with no samples says so instead of printing an empty list', () => {
  const summary = summariseProfile({ nodes: [], samples: [], timeDeltas: [] });
  assert.deepEqual(summary, []);
  assert.deepEqual(profileLines(summary, { totalMs: 180_000 }), [
    'Main thread profile over 180s. Nothing was sampled.',
  ]);
});

test('the lines name the window they cover and rank the functions', () => {
  const lines = profileLines(
    [
      { key: 'readImage file:///app/unpack.mjs:42', ms: 3120 },
      { key: 'hashFile file:///app/hash.mjs:10', ms: 240 },
    ],
    { totalMs: 180_000 },
  );
  assert.equal(lines[0], 'Main thread profile over 180s.');
  assert.match(lines[1], /^\s+1\. 3120 ms {2}readImage/);
  assert.match(lines[2], /^\s+2\. 240 ms {2}hashFile/);
});

function fakeSession({ failOn } = {}) {
  const calls = [];
  return {
    calls,
    connect() {
      if (failOn === 'connect') throw new Error('no inspector here');
      calls.push('connect');
    },
    post(method, params, callback) {
      calls.push(method);
      if (failOn === method) return callback(new Error(`${method} failed`));
      if (method === 'Profiler.stop') return callback(null, { profile });
      return callback(null, {});
    },
  };
}

test('a profile that cannot start reports that, and does not throw into startup', async () => {
  const profile = createMainProfile({ session: fakeSession({ failOn: 'connect' }) });
  assert.equal(await profile.start(), false);
  assert.equal(profile.running, false);
  assert.equal(await profile.stop(), null);
});

test('a profile that cannot stop writes the absence, and still claims no profile', async () => {
  const written = [];
  const profiler = createMainProfile({
    session: fakeSession({ failOn: 'Profiler.stop' }),
    writeProfile: () => written.push(['profile']),
    writeSummary: (lines) => written.push(['summary', lines]),
  });
  assert.equal(await profiler.start(), true);
  assert.equal(await profiler.stop(), null);
  assert.deepEqual(
    written.map(([kind]) => kind),
    ['summary'],
    'no profile file is claimed, but the absence is written',
  );
  assert.match(
    written[0][1].join(' '),
    /this run has no profile/,
    'a log that says the profile started must also say when none was written',
  );
});

test('the quit path flushes the profile, because a forced quit is the case it exists for', () => {
  const source = readFileSync(fileURLToPath(new URL('../main/main.mjs', import.meta.url)), 'utf8');
  assert.match(source, /let flushMainProfile = async \(\) => \{\};/, 'the flush hook exists');
  assert.match(
    source,
    /async function quitApp\(\) \{\n[\s\S]{0,1200}?flushMainProfile\(\)\n[\s\S]{0,200}?setTimeout\(\(\) => resolve\(false\), 3_000\)/,
    'quitApp flushes it first, and bounds the wait so a quit never hangs on an instrument',
  );
  /*
   * And the bound has to say when it loses. A three-second race that resolves in silence leaves a
   * run with no profile and no line saying so, which reads exactly like a profile that was taken -
   * run 53268059961 set MUTE_MAIN_PROFILE=1 on both phases and wrote nothing, and the startup log
   * could not tell the owner which of the two had happened.
   */
  assert.match(
    source,
    /if \(!flushed\)\n    writeDiagnosticSync\(\n      'Main thread profile: the flush did not finish within 3 s of the quit, so this launch has no profile\.',\n    \);/,
    'a flush that loses its race writes down that the launch has no profile',
  );
  assert.match(
    source,
    /flushMainProfile = \(\) => profiler\.stop\(\)/,
    'the hook is the profiler that was started',
  );
});

test('a completed profile writes the file and the summary lines', async () => {
  const written = [];
  let clock = 0;
  const profiler = createMainProfile({
    session: fakeSession(),
    writeProfile: (value) => written.push(['profile', value]),
    writeSummary: (lines) => written.push(['summary', lines]),
    now: () => (clock += 180_000),
  });
  assert.equal(await profiler.start(), true);
  const summary = await profiler.stop();
  assert.equal(summary[0].key, 'readImage file:///app/unpack.mjs:42');
  assert.deepEqual(
    written.map(([kind]) => kind),
    ['profile', 'summary'],
    'the raw profile and the readable lines both land',
  );
  assert.match(
    written[1][1][0],
    /Main thread profile over 180s from \S+\./,
    'the summary carries the window, so a gap can be matched against the samples',
  );
});

test('a raw profile that cannot be written still leaves the ranked lines, and says what is missing', async () => {
  const written = [];
  const profiler = createMainProfile({
    session: fakeSession(),
    writeProfile: () => {
      throw new Error('the disk is full');
    },
    writeSummary: (lines) => written.push(lines),
  });
  assert.equal(await profiler.start(), true);
  const summary = await profiler.stop();
  assert.equal(
    summary[0].key,
    'readImage file:///app/unpack.mjs:42',
    'the measurement survives the file that did not land',
  );
  const text = written.flat().join('\n');
  assert.match(
    text,
    /Main thread profile over \d+s from \S+\./,
    'the ranked lines are still written, with the window they cover',
  );
  assert.match(
    text,
    /raw \.cpuprofile could not be written/,
    'the missing raw profile is written down beside the lines it did produce',
  );
});

test('a summary that cannot be written does not throw into the quit path', async () => {
  const profiler = createMainProfile({
    session: fakeSession(),
    writeProfile: () => {},
    writeSummary: () => {
      throw new Error('the log is gone');
    },
  });
  assert.equal(await profiler.start(), true);
  const summary = await profiler.stop();
  assert.equal(summary[0].ms, 3, 'the stop still reports the measurement it took');
});

/*
 * One file per launch, because the launch that matters is the first one. A run that walks the app
 * twice used to write both profiles to one name, and the second launch's write destroyed the fresh
 * launch's - the only profile that can say whether a block sat inside a native call or beside it.
 */
test('two launches write two profiles, and the name carries the launch time', () => {
  const fresh = profileFileName(new Date('2027-01-01T12:25:52.012Z'));
  const offline = profileFileName(new Date('2027-01-01T12:29:24.015Z'));
  assert.equal(fresh, 'startup-profile-2027-01-01T12-25-52-012Z.cpuprofile');
  assert.equal(offline, 'startup-profile-2027-01-01T12-29-24-015Z.cpuprofile');
  assert.notEqual(fresh, offline, 'the second launch does not overwrite the first');
  for (const name of [fresh, offline]) {
    assert.ok(!/[:]/.test(name), 'a Windows file name cannot carry a colon');
    assert.ok(name.endsWith('.cpuprofile'), 'the collector copies *.cpuprofile and nothing else');
  }
});

test('a stretch with no JS is written down, because the ranked frames cannot name it', () => {
  const quiet = {
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '' } },
      { id: 2, callFrame: { functionName: '(idle)', url: '' } },
      { id: 3, callFrame: { functionName: 'work', url: 'file:///app/work.mjs', lineNumber: 0 } },
    ],
    samples: [3, 2, 2, 2, 2, 2, 3],
    timeDeltas: [1000, 1000000, 1000000, 1000000, 1000000, 1000000, 1000],
  };
  const stretches = idleStretches(quiet, { minMs: 1000 });
  assert.equal(stretches.length, 1, 'one stretch of five idle seconds');
  assert.equal(stretches[0].ms, 5000);
  const lines = idleLines(stretches);
  assert.match(lines[0], /no JS ran/, 'the absence is a statement');
  assert.match(lines[0], /cannot name them/, 'and it says the frames cannot name it');
  assert.match(lines[1], /5\.0 s with no JS/);
});

test('a profile with no idle stretch says nothing extra', () => {
  assert.deepEqual(idleLines(idleStretches({ nodes: [], samples: [], timeDeltas: [] })), []);
});
