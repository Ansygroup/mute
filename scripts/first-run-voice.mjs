#!/usr/bin/env node
// The installed-package voice check: a fresh profile, no key, the model setup skipped, a
// Real Arabic clip played into the app's own push-to-talk control, and the words required
// To appear in the draft. The cached phase runs the same thing again with the machine cut
// Off from the network.
//
// What a green here proves, and what it does not. Each line names the evidence that would
// Settle it, so a result is read against the list rather than guessed at:
//
// - "It works on this platform" means this script reached the composer, pressed the model
//   Skip when the phase was fresh, and saw the Arabic phrase appear after the clip. That is
//   Proven for the platform the job ran on, on an unsigned local build.
// - "The macOS package builds and starts" needs the installed-voice job to get this far on
//   macos-15 arm64 from the full disk image. A green proves packaging and launch there; it
//   says nothing about Intel, and nothing about a signed or notarised build.
// - "The machine really was offline" needs the negative control below: a public request made
//   from inside the app while the block is on, which must fail. Without that line a green
//   cached run only shows the cached path did not need the network, not that the network was
//   gone. `networkReachable` is written into the evidence for both phases so the control can
//   be checked after the fact: if it is false in the fresh phase too, the probe proves nothing
//   and the cached result must not be read as offline.
// - "The signed installer behaves the same" needs this script run against the signed release
//   artifact. A green on the unsigned build is not evidence about it.
//
// Three faults end this walk and all three are intermittent - the workspace image failing to
// install, the main process blocking long enough that a press does not land, and the free tier not
// connecting - so each is named separately, with its own sentence and its own exit code (see
// scripts/lib/first-run-outcome.mjs), and the walk is attempted twice inside one budget. A stage
// that fails once and passes once is a flake, which is reported as a flake and is not a green.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { access, copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { harnessStarvation, overlapMs, schedulingVerdict } from './lib/scheduling-verdict.mjs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { appRecord } from './lib/app-logs.mjs';
import { openBrowser } from './lib/browser-driver.mjs';
import { keylessProblem, keylessSummary } from './lib/first-run-keyless.mjs';
import { settledRecord } from './lib/settled-record.mjs';
import {
  classifySafely,
  FIRST_RUN_EXIT,
  flakeSentence,
  withRetry,
} from './lib/first-run-outcome.mjs';
import { pageErrorSummary, readPageErrors } from './lib/page-errors.mjs';
import { run } from '../desktop/scripts/release-tools.mjs';
import { gapSplitSentence, splitGaps } from './lib/gap-split.mjs';

const phase = process.argv[2];
/* Every phase this script runs, in one list. A phase named in the body and missing here is a walk
   that dies before it starts: run 381 on 0.10.31 passed the fresh phase and then failed on
   `Use fresh, cached or open.` because `stall` had a body and no entry in this list. The check
   below makes that mismatch fail at import on every platform instead of at the end of a Windows
   run. */
const PHASES = ['fresh', 'cached', 'stall', 'open'];
assert.ok(PHASES.includes(phase), `Use ${PHASES.join(', ')}.`);
const namedInBody = [
  ...new Set(
    [
      ...(await readFile(fileURLToPath(import.meta.url), 'utf8')).matchAll(
        /phase === '([a-z-]+)'/g,
      ),
    ].map((match) => match[1]),
  ),
];
assert.deepEqual(
  namedInBody.filter((name) => !PHASES.includes(name)),
  [],
  'A phase named in the body is missing from PHASES.',
);
const mac = process.platform === 'darwin';
const linux = process.platform === 'linux';
// One description of the first run for every platform: the Linux pipeline runs this same walk rather
// than keeping a second click path that drifts from it.
assert.ok(
  mac || process.platform === 'win32' || linux,
  'This smoke needs an installed Mute on Windows, macOS or Linux.',
);
const application = process.env.MUTE_APPLICATION;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const powershell = join(
  process.env.SYSTEMROOT ?? 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);
assert.ok(application, 'Point MUTE_APPLICATION at the installed executable.');
const port = Number(process.env.MUTE_DEBUG_PORT ?? 9237);
const outDir = resolve(process.env.VOICE_SMOKE_OUT ?? join(tmpdir(), 'first-run-voice'));
const appData = mac
  ? join(homedir(), 'Library', 'Application Support')
  : linux
    ? (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'))
    : process.env.APPDATA;
assert.ok(appData, 'The installed app needs its regular profile root.');
const profile = join(appData, 'Mute', 'profiles', 'local');

/*
 * The harness's own liveness, recorded always rather than only when something fails.
 *
 * Two processes starved in the same wall-clock seconds is the one piece of evidence that separates a
 * starved runner from a stalled app, and the harness is the second process: on run 53269156496 its
 * one-second poll lost 55 s in the same minute the app's profile called 20.5 s idle. Keeping this on
 * every run also makes a chronically starved runner visible from runs that passed.
 */
const heartbeat = { last: 0, gaps: [] };
const heartbeatTimer = setInterval(() => {
  const at = Date.now();
  if (heartbeat.last) {
    const gapMs = at - heartbeat.last - 1_000;
    if (gapMs >= 3_000) heartbeat.gaps.push({ from: heartbeat.last, to: at, gapMs });
  }
  heartbeat.last = at;
}, 1_000);
heartbeatTimer.unref?.();
const cache = join(profile, 'models', 'whisper-base-int8');
const files = ['base-encoder.int8.onnx', 'base-decoder.int8.onnx', 'base-tokens.txt'];
// The one voice control, found by its class rather than its name: its accessible name follows
// Its state now, so waiting for a fixed string would pass on the wrong state.
const ptt = '.composer-right button.record-button';
const testEnvironment = { ...process.env, MUTE_DEBUG_PORT: String(port) };
for (const key of Object.keys(testEnvironment)) {
  if (
    /^(OPENAI|OPENROUTER|ELEVENLABS|GOOGLE_AI_STUDIO|GEMINI|ANTHROPIC|LLM_PROVIDER|STT_MODEL|(?:MUTE|NOD)_LIVE_TRANSCRIPTION)/.test(
      key,
    )
  )
    delete testEnvironment[key];
}
await access(application);
await mkdir(outDir, { recursive: true });
if (phase === 'fresh') {
  await assert.rejects(access(profile), { code: 'ENOENT' }, 'The installed profile is not fresh.');
} else if (phase === 'cached') {
  for (const file of files) await access(join(cache, file));
  if (!mac)
    assert.equal(
      process.env.VOICE_WINDOWS_FIREWALL,
      '1',
      'Add the app firewall rule before the cached smoke.',
    );
}

const audio = (await readFile(new URL('../tests/fixtures/audio/ar.wav', import.meta.url))).toString(
  'base64',
);
const appArgs = ['--autoplay-policy=no-user-gesture-required'];
if (linux) {
  // What a desktop session would otherwise supply: no sandbox and no GPU on a runner, and the keyring
  // backend named so safeStorage finds the session's keyring instead of failing at startup.
  appArgs.push('--no-sandbox', '--disable-gpu', '--password-store=gnome-libsecret');
}
let command = application;
if (mac && phase === 'cached') {
  // The app's engine is a child process, so the same restriction must cover the desktop and engine.
  const policy = join(outDir, 'loopback-only.sb');
  await writeFile(
    policy,
    '(version 1)\n(allow default)\n(deny network-outbound)\n(allow network-outbound (remote ip "localhost:*"))\n',
  );
  command = '/usr/bin/sandbox-exec';
  appArgs.unshift('-f', policy, application);
}

let browser;
let app;
let terminal = '';
const watchdog = setTimeout(() => {
  // The app's own record, not only its stderr: shutdown diagnostics go to startup.log, so an empty
  // stderr is not silence and must not be reported as if it were.
  console.error(
    `The ${phase} voice smoke exceeded 20 minutes. ${appRecord({ stderr: terminal, root: profile })}`,
  );
  app?.kill('SIGKILL');
  process.exit(1);
}, 1_200_000);

async function waitFor(message, ms, check) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (app?.exitCode !== null || app?.signalCode !== null)
      throw new Error(`Mute exited before ${message}.`);
    const value = await check();
    if (value) return value;
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${message}.`);
}

// The app prepares its runtime on its first launch, and that install writes into the profile: the
// guest image is imported and then extracted under `profiles/local`. A quit that lands in the middle
// of it aborts the install - the app's own startup log records `reason=second-instance-quit` - and
// leaves a profile the next phase inherits and fails in. So the teardown waits for the app's own
// record to say the install settled before it asks, and says so when it did not settle in time.
//
// Only the record's two facts count. `Local runtime prepared.` or `Local runtime failed.` is a
// settle; `Preparing local runtime.` with neither of those after it is not. And a record that says
// neither is not a settle either: it is an app that has not begun. The old shape read "not
// preparing" as "done", so on 25 December a run that had waited 4.0 s quit an app that had not
// started preparing yet, and the app then took 132.9 s to exit while the check's own 35 s timer,
// starved, did not fire until 106.3 s. An absence of evidence was read as evidence of absence.
const runtimeState = (record) => {
  if (/Local runtime (prepared|failed)\./.test(record)) return 'settled';
  if (record.includes('Preparing local runtime.')) return 'preparing';
  return 'unseen';
};

async function waitForRuntimeToSettle(limitMs = 300_000, unseenMs = 60_000) {
  const until = Date.now() + limitMs;
  const startedAt = Date.now();
  while (Date.now() < until) {
    if (app?.exitCode !== null || app?.signalCode !== null) return 'gone';
    const record = await readFile(join(profile, 'logs', 'startup.log'), 'utf8').catch(() => '');
    const state = runtimeState(record);
    if (state === 'settled') return 'settled';
    // Seeing neither line is the one case that cannot wait forever: a phase whose runtime was
    // already prepared by an earlier phase may write neither, so after a minute of seeing nothing,
    // say what was seen and go on rather than spending five minutes on it.
    if (state === 'unseen' && Date.now() - startedAt > unseenMs) return 'never-saw-it';
    await delay(2_000);
  }
  return 'timed out';
}

// Seeing, not fixing. A red run has to say what was actually on the runner: which windows existed and
// who owned them, what the installed build says it is called, and every mute- or nod-named directory
// under APPDATA and LOCALAPPDATA with what is inside it. "Wrote nothing under its own user data" then
// becomes either "these directories exist and are empty" or "these do not exist", which are different
// defects and were being read as the same one.
async function survey(label) {
  console.log(`Survey (${label}): what was on the runner when the check decided to fail.`);
  if (process.platform === 'win32') {
    const windows = await run(powershell, [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { 'window pid={0} process={1} title={2}' -f $_.Id, $_.ProcessName, $_.MainWindowTitle }",
    ]).catch((error) => `could not list windows: ${error.message}`);
    console.log(windows.trim() || 'window (none): no process had a main window title.');
    const identity = await run(powershell, [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$v = (Get-Item -LiteralPath $env:MUTE_APPLICATION).VersionInfo; 'build ProductName={0} FileDescription={1} InternalName={2} ProductVersion={3}' -f $v.ProductName, $v.FileDescription, $v.InternalName, $v.ProductVersion",
    ]).catch((error) => `could not read the installed build: ${error.message}`);
    console.log(identity.trim());
    const screen = join(outDir, `${phase}-failure-screen.png`);
    const shot = await run(powershell, [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size); $bmp.Save('${screen.replaceAll("'", "''")}',[System.Drawing.Imaging.ImageFormat]::Png); 'screen saved'`,
    ]).catch((error) => `could not capture the screen: ${error.message}`);
    console.log(`screen: ${shot.trim()} -> ${screen}`);
  }
  // The app's own record is the only thing that says where it wrote. A check that prints the path it
  // assumed, with no variable set, is a guess about where Electron put things.
  for (const base of [process.env.APPDATA, process.env.LOCALAPPDATA]) {
    if (!base) continue;
    const named = (await readdir(base).catch(() => [])).filter((name) => /mute|nod/i.test(name));
    if (!named.length) {
      console.log(`survey: ${base} has no mute- or nod-named directory.`);
      continue;
    }
    for (const name of named) {
      const directory = join(base, name);
      const children = (await readdir(directory).catch(() => [])).sort();
      console.log(
        `survey: ${directory} exists with ${children.length} entries: ${children.join(', ') || '(empty)'}`,
      );
      const log = join(directory, 'profiles', 'local', 'logs', 'startup.log');
      const size = await stat(log).then(
        (value) => value.size,
        () => null,
      );
      console.log(`survey: ${log} ${size === null ? 'does not exist' : `is ${size} bytes`}`);
    }
  }
  const declared = JSON.parse(
    await readFile(join(root, 'desktop/package.json'), 'utf8').catch(() => '{}'),
  );
  console.log(
    `survey: the repository declares name=${declared.name} productName=${declared.productName} appId=${declared.build?.appId ?? 'not declared'}`,
  );
}

async function quit() {
  if (!app || app.exitCode !== null || app.signalCode !== null) return;
  const settlingAt = Date.now();
  const settled = await waitForRuntimeToSettle();
  console.log(
    `Teardown: the runtime install was ${settled} after ${((Date.now() - settlingAt) / 1000).toFixed(1)} s.`,
  );
  if (settled === 'timed out')
    console.log(
      'Teardown: the runtime install did not settle in 5 minutes; asking the app to quit anyway.',
    );
  if (settled === 'never-saw-it')
    console.log(
      'Teardown: the app wrote neither "Preparing local runtime." nor "Local runtime prepared." in 60 s, so there is nothing to wait on; asking it to quit.',
    );
  // An app that exited during the settle wait has already done what this function asks for. The old
  // shape went on to spawn --quit and wait on an exit event that had already fired, so a healthy app
  // that quit on its own was reported as one that would not quit.
  if (settled === 'gone' || app.exitCode !== null || app.signalCode !== null) {
    console.log(
      `Teardown: the app had already exited (code=${app.exitCode} signal=${app.signalCode}); nothing to ask.`,
    );
    return;
  }

  // Evidence, printed before anything is killed, because this is the check that decides whether the
  // app failed to quit or the check failed to watch it. Both processes are spawned with no profile
  // flag and the same environment, so they take the same default directory; the line below makes
  // that a fact in the log instead of an assumption, and names the variable that would change it.
  // The same arguments the app was launched with, because a bare --quit process on Linux aborts in
  // Chromium's SUID sandbox helper (chrome-sandbox is not setuid root on a runner) and never asks the
  // running app anything. On macOS the launch may be wrapped in sandbox-exec, so the command carries
  // the flags too.
  const quitArgs = [...appArgs, '--quit'];
  const request = spawn(command, quitArgs, {
    env: testEnvironment,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const quitPid = () => `quit pid=${request.pid}`;
  let requestStderr = '';
  let requestEnded = 'still running';
  request.stderr.on('data', (chunk) => (requestStderr = `${requestStderr}${chunk}`.slice(-1500)));
  request.on('error', console.error);
  const askedAt = Date.now();
  const closed = once(app, 'exit');
  void once(request, 'exit').then(([code, signal]) => {
    requestEnded =
      `exit=${code}${signal ? ` signal=${signal}` : ''} ` +
      `after ${((Date.now() - askedAt) / 1000).toFixed(1)} s`;
    console.log(`Teardown: the --quit process ${quitPid()} ${requestEnded}`);
  });
  console.log(
    `Teardown: app pid=${app.pid} application=${application} profile=${profile} ` +
      `MUTE_DESKTOP_USER_DATA=${testEnvironment.MUTE_DESKTOP_USER_DATA ?? 'unset'} ` +
      `| ${quitPid()} argv=${JSON.stringify(quitArgs)} same profile, same environment`,
  );
  /*
   * Progress, not wall clock. A flat 35 seconds measured the machine rather than the app: on 25
   * December this timer fired 106.3 seconds after the handoff because the runner was busy importing
   * a runtime, and the app then exited at 132.9 seconds, well after the check had called it a
   * failure. So the clock resets on evidence that the app is still doing something - a line it had
   * not written before - and it fails only after 35 seconds in which the record did not move.
   */
  let stopped = false;
  void closed.then(() => {
    stopped = true;
  });
  const quietBudgetMs = 35_000;
  let quietMs = 0;
  let lastRecord = null;
  while (!stopped && quietMs < quietBudgetMs) {
    await delay(1_000);
    const record = await readFile(join(profile, 'logs', 'startup.log'), 'utf8').catch(() => '');
    if (record !== lastRecord) {
      lastRecord = record;
      quietMs = 0;
    } else {
      quietMs += 1_000;
    }
  }
  const waited = ((Date.now() - askedAt) / 1000).toFixed(1);
  if (!stopped) {
    const alive = (() => {
      try {
        process.kill(app.pid, 0);
        return true;
      } catch {
        return false;
      }
    })();
    console.log(
      `Teardown: the app did not exit within ${waited} s of the handoff, and its own record had ` +
        `not moved for ${(quietMs / 1000).toFixed(0)} s of that. app pid=${app.pid} ` +
        `alive=${alive} profile=${profile} ${quitPid()} ${requestEnded}` +
        (requestStderr ? ` quit stderr=${requestStderr}` : '') +
        ` ${appRecord({ stderr: terminal, root: profile })}`,
    );
    await survey('the app did not quit').catch((error) =>
      console.log(`survey: could not finish: ${error.message}`),
    );
    app.kill('SIGKILL');
    throw new Error('The installed app did not quit before relaunch.');
  }
  console.log(
    `Teardown: the app exited ${waited} s after the handoff; ${quitPid()} ${requestEnded}.`,
  );
}

/*
 * What the main-thread profile did, read from the app's own record rather than assumed.
 *
 * The first profile run wrote `Main thread profile started.` and nothing else: the reducer only ran
 * when the app exited on its own, and the harness quits with `--quit` after a failure, so the run
 * that most needed a profile left a line that reads as though one was taken. A run that asked for a
 * profile and did not get one is now its own fact in the outcome, and it is said out loud.
 */
async function profileState() {
  const requested = process.env.MUTE_MAIN_PROFILE === '1';
  const record = await readFile(join(profile, 'logs', 'startup.log'), 'utf8').catch(() => '');
  const started = /Main thread profile started\./.test(record);
  /*
   * `over Ns.` is the ranked profile. The two other profile lines say the opposite of a profile,
   * and one of them starts `Main thread profile:` - a looser pattern reads a failure to stop the
   * profiler as a profile that was taken, which is how a report ends up claiming the one thing it
   * was added to prove.
   */
  /*
   * `over 141s from 2027-01-02T08:22:14.639Z.` is the shape `profileLines` writes whenever it has a
   * window, and this pattern used to require the full stop directly after the seconds. So on run
   * 53269156496 the same file, read at the same moment, went two ways: `blockSplits` below found the
   * line and split a 906,476-byte profile by its own gaps, while this said "it started and nothing
   * was written". Two readers of one line disagreeing is the whole class of defect this week has
   * been about, so the pattern now accepts the window clause the writer actually emits.
   */
  const written = /Main thread profile over \d+s(?: from \S+)?\./.test(record);
  const state = !requested
    ? 'not requested'
    : written
      ? 'present'
      : /Main thread profile: the profiler could not be stopped/.test(record)
        ? 'missing: the profiler could not be stopped'
        : /Main thread profile did not start/.test(record)
          ? 'missing: the profiler did not start'
          : /the flush did not finish within 3 s of the quit/.test(record)
            ? 'missing: the flush did not finish within 3 s of the quit'
            : 'missing: it started and nothing was written';
  return { requested, started, written, state };
}

/** The suffix the OUTCOME line carries, so a missing profile cannot read as a quiet success. */
async function profileNote() {
  const state = await profileState();
  if (state.state === 'not requested') return { state, note: '' };
  if (state.state === 'present') return { state, note: ' [profile present]' };
  return {
    state,
    note: ` [profile MISSING (${state.state}): MUTE_MAIN_PROFILE=1 was set, so this run cannot name the block]`,
  };
}

/*
 * What the watcher's gaps were made of: the loop running, or the loop never being given its timer.
 *
 * `watchEventLoop` can only see that its 1 s timer fired late, and that happens both when the thread is
 * busy and when the process is not scheduled - on 2027-01-01 a 6.8 s line covered a window in which the
 * profile showed the main thread 100% idle. So a reported total is an upper bound until the profile is
 * put against it, which is what this does, per launch, using each launch's own profile window.
 */
async function blockSplits() {
  const record = await readFile(join(profile, 'logs', 'startup.log'), 'utf8').catch(() => '');
  const segments = record.split('Main thread profile started. This launch writes ').slice(1);
  const splits = [];
  for (const segment of segments) {
    const end = segment.indexOf('.cpuprofile');
    if (end < 0) continue;
    const name = segment.slice(0, end + '.cpuprofile'.length);
    const window = /Main thread profile over \d+s from (\S+)\./.exec(segment);
    if (!window) continue;
    const gaps = [
      ...segment.matchAll(
        // The line names what was measured and then what it means: the opening clause is the
        // timer's lateness, and `shape` says whether the wall moved alone. Only the window is read
        // here, because the split is what decides the rest.
        /timer arrived [\d.]+s late\. phase=\S+ stage=\S+ runtime=\S+\. from=(\S+) to=(\S+)\./g,
      ),
    ].map((match) => ({ from: match[1], to: match[2] }));
    if (!gaps.length) continue;
    const raw = await readFile(join(profile, 'logs', name), 'utf8').catch(() => null);
    if (!raw) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    splits.push({ name, ...splitGaps(parsed, { fromMs: Date.parse(window[1]), gaps }) });
  }
  return splits;
}

/*
 * Does a profile file exist yet, and how long did it take to appear.
 *
 * The directory is read rather than the log line, because the two can disagree - and did. This is
 * the measurement the report quotes; `profileState` stays the reading of what the app itself said.
 */
async function waitForProfileFile(limitMs) {
  const started = Date.now();
  const directory = join(profile, 'logs');
  for (;;) {
    const files = await readdir(directory).catch(() => []);
    const found = files.filter((name) => name.endsWith('.cpuprofile')).sort();
    if (found.length)
      return { found: true, name: found.at(-1), seconds: (Date.now() - started) / 1000 };
    if (Date.now() - started >= limitMs)
      return { found: false, seconds: (Date.now() - started) / 1000 };
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

/*
 * The OUTCOME line and its artifact, written after the app has quit rather than before it.
 *
 * The profile only exists once the app has flushed it, and the flush is on the quit path, so a report
 * taken before teardown says `[profile MISSING]` about a profile that lands a second later - a report
 * that tells the owner something different from what happened. The sentence is therefore printed
 * last, after the app is gone, and the profile is read when it exists.
 */
async function reportOutcome(result) {
  /*
   * Wait for the file rather than decide it is absent. The flush is on the quit path, so a report
   * taken the instant the process exits can precede the write; run 53269156496 printed MISSING two
   * seconds after exit while the collector found a 906 KB profile in the same folder thirty-five
   * seconds later. Polling turns "missing" into a duration - appeared at N seconds, or never - and
   * that is the difference between an instrument and a guess.
   */
  const waited = await waitForProfileFile(60_000);
  const readState = await profileNote().catch(() => ({
    state: { state: 'unknown' },
    note: ' [profile state unknown: the app record could not be read]',
  }));
  /*
   * The file is the fact and the log line is the app's account of it; the note reports the file
   * first and the account second, so a disagreement between them shows up in the sentence instead
   * of being resolved silently in whichever direction the reader happened to trust.
   */
  const profileAtEnd = waited.found
    ? {
        state: { ...readState.state, file: waited.name, seconds: waited.seconds },
        note:
          ` [profile ${waited.name} appeared ${waited.seconds.toFixed(0)}s after the quit` +
          (readState.state.state === 'present'
            ? ", and the app's own record says so]"
            : `; the app's record reads "${readState.state.state}"]`),
      }
    : {
        state: { ...readState.state, file: null, seconds: waited.seconds },
        note: ` [profile MISSING: no .cpuprofile appeared in ${waited.seconds.toFixed(0)}s after the quit (${readState.state.state})]`,
      };
  /*
   * The split, when the profile and the gaps are both there. The fresh launch is the first segment and
   * the one this walk is about; every launch's split goes into the artifact.
   */
  const splits = await blockSplits().catch(() => []);
  if (splits.length)
    await writeFile(
      join(outDir, `${phase}-block-split.json`),
      JSON.stringify(splits, null, 2),
    ).catch(() => {});
  const split = splits[0];
  const splitNote = split ? ` ${gapSplitSentence(split)}` : '';
  /*
   * Whose fault it was. The app's profile says how much of the window had no JS running; this
   * harness's own late timers say whether it was losing the same seconds, and only the wall-clock
   * overlap of the two can tell a starved machine from a stalled app.
   */
  const starved = harnessStarvation(heartbeat.gaps);
  const idleWindows = split?.gaps
    ?.filter((gap) => (gap.idleMs ?? 0) > (gap.busyMs ?? 0))
    .map((gap) => ({ from: Date.parse(gap.from), to: Date.parse(gap.to) }))
    .filter((window) => Number.isFinite(window.from) && Number.isFinite(window.to));
  const sharedMs = idleWindows ? overlapMs(idleWindows, starved.gaps) : 0;
  const scheduling = schedulingVerdict({
    busyMs: split?.busyMs ?? 0,
    idleMs: split?.idleMs ?? 0,
    harnessLostMs: starved.totalMs,
    sharedMs,
  });
  await writeFile(
    join(outDir, `${phase}-scheduling.json`),
    JSON.stringify(
      { ...scheduling, starved, sharedMs, busyMs: split?.busyMs ?? 0, idleMs: split?.idleMs ?? 0 },
      null,
      2,
    ),
  ).catch(() => {});
  /*
   * In every OUTCOME line, not only a failing one: a run that lost seconds and still passed is how a
   * chronically starved runner becomes visible before it starts turning greens red.
   */
  const schedulingNote = starved.count
    ? ` [this harness's own 1 s poll lost ${(starved.totalMs / 1000).toFixed(1)}s in ${starved.count} late timer(s)]`
    : '';
  const causeNote = scheduling.sentence ? ` ${scheduling.sentence}.` : '';
  /*
   * A run the machine did not give a fair chance is void, not a red about the app.
   *
   * The verdict above is computed from two clocks: the app's own profile and this harness's poll. When
   * both were starved, the run measured the machine. Run 53340336858 lost 97.0 s out of its own 1 s
   * poll and 133 s of the app's 151 s, then reported `no composer on screen`, and the annotation that
   * reaches the check list said the app had no composer. The run stays red, because a run that proved
   * nothing must never read green; what changes is that it is named as the runner's, with exit 25, the
   * code this check already keeps for "not green and not a fault".
   */
  if (result.status === 'failed' && scheduling.cause === 'environment')
    result = {
      status: 'flaked',
      exit: FIRST_RUN_EXIT.flaked,
      named: {
        stage: 'the runner',
        sentence:
          `Void, not a red about the app: ${scheduling.sentence}. ` +
          `The check stopped with "${result.named.sentence}", and a stop on a machine that was not running the app is not a result about the app.`,
      },
    };
  if (!waited.found)
    await writeFile(
      join(outDir, `${phase}-profile-missing.txt`),
      `MUTE_MAIN_PROFILE=1 was set and no .cpuprofile appeared under ${join(profile, 'logs')} in ${waited.seconds.toFixed(0)}s after the quit.\n` +
        `The app's own record reads "${readState.state.state}".\n`,
    ).catch(() => {});
  /* Written for a flaked run too: a run that is red without being a fault still has to say so in the
     artifact, and the workflow reads this file to name it. */
  if (result.status !== 'reached')
    await writeFile(
      join(outDir, `${phase}-outcome.json`),
      JSON.stringify(
        {
          phase,
          status: result.status,
          exit: result.exit,
          ...result.named,
          profile: profileAtEnd.state,
        },
        null,
        2,
      ),
    ).catch(() => {});
  const named = result.named;
  /*
   * The cause goes on a failing run's line and the harness's own lost seconds go on every line. The
   * order matters to a reader: what happened, whose fault the measurement says it was, then the
   * instruments' own caveats.
   */
  const cause = result.status === 'failed' ? causeNote : '';
  console.log(
    `OUTCOME: ${named.stage} (exit ${result.exit}) ${named.sentence}${cause}${profileAtEnd.note}${splitNote}${schedulingNote}`,
  );
  process.exitCode = result.exit;
}

/*
 * Why the walk stopped, in one sentence, from the result it returned. Three of the four ways out of
 * this walk are not "the app did not move": the setup screen was still preparing, the model step
 * offered only its skip and the free tier never connected, or no control was drawn at all. The
 * message names which, because a red that only says where it stopped sends someone to the walk's own
 * log to find out why.
 */
function reachMessage(walk) {
  return (
    `Could not reach chat with no key; steps=${JSON.stringify(walk.steps)} ` +
    `presses=${JSON.stringify(walk.presses)}` +
    (walk.attempts ? ` attempts=${JSON.stringify(walk.attempts)}` : '') +
    (walk.unnamedForMs
      ? ` unnamed=${(walk.unnamedForMs / 1000).toFixed(0)}s with no step, no preparation screen and no composer`
      : '') +
    (walk.page ? ` page=${JSON.stringify(walk.page)}` : '') +
    (walk.preparationTimedOutMs
      ? ` preparation=the setup screen was still preparing after ${walk.preparationTimedOutMs / 60_000} minutes`
      : '') +
    (walk.timedOutWaitingForModelMs
      ? ` model=the step offered only "Continue without a model" and the free tier did not connect within ${walk.timedOutWaitingForModelMs / 60_000} minutes${
          walk.note ? ` (${walk.note})` : ''
        }`
      : '') +
    '.'
  );
}

/* Set by the walk and printed after teardown, because the profile is flushed on the quit path. */
let outcome = null;

try {
  const launchedAt = Date.now();
  app = spawn(command, appArgs, { env: testEnvironment, stdio: ['ignore', 'ignore', 'pipe'] });
  app.on('error', (error) => {
    terminal = error.message;
  });
  app.stderr.on('data', (chunk) => {
    terminal = `${terminal}${chunk}`.slice(-1500);
  });
  await waitFor('the desktop debug port', 180_000, async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(2_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  });
  // The runtime may replace the setup window before the local renderer exists.
  browser = await waitFor('a desktop renderer target', 180_000, () =>
    openBrowser({
      attachTo: port,
      outDir,
      redact: (value) => String(value),
      carries: () => false,
    }).catch(() => null),
  );
  // The window is on screen once its page exists: the moment a renderer target answered, not the
  // moment a process had a handle, which the setup window supplies long before chat exists.
  const windowMs = Date.now() - launchedAt;
  // The app's own record of whether it is still starting, which is the fact behind the setup
  // screen's copy. `Preparing local runtime.` with no `Local runtime prepared.` or `Local runtime
  // failed.` after it means the import is still running, whatever the screen happens to say.
  const startupRecord = join(profile, 'logs', 'startup.log');
  /*
   * The page's own errors, read from the file the app keeps for them. A missing file is not "no
   * errors": the app creates it when it writes its first log line, so absence means the app never
   * got that far and the page was never checked. `pageErrorSummary` says which of the three it is.
   */
  const pageErrors = await readPageErrors(join(profile, 'logs', 'page-errors.log'));
  const appIsPreparing = async () => {
    const record = await readFile(startupRecord, 'utf8').catch(() => '');
    const state = runtimeState(record);
    if (state === 'preparing') return true;
    if (state === 'settled') return false;
    // Neither line yet. The walk must not read that as "not preparing" - that reading is what let
    // the teardown quit an app before it began on 25 December - but it cannot wait on nothing for
    // ever either, so the first half minute after launch counts as preparing and after that the
    // record's silence is reported as silence rather than as readiness.
    return Date.now() - launchedAt < 30_000;
  };
  /*
   * How long the app's own runtime took to prepare, from the line it writes when it is done.
   *
   * The composer's editor arrives after the page reconnects to that runtime, so this is the only
   * number in the record that says how long the page may reasonably need. Run 566: `Local runtime
   * prepared. ms=166655`, and a fixed fifteen-second wait after the click, which is why the wait
   * now scales with this rather than with a constant.
   */
  const runtimePreparedMs = async () => {
    const record = await readFile(startupRecord, 'utf8').catch(() => '');
    const prepared = /Local runtime prepared\. ms=(\d+)/.exec(record);
    return prepared ? Number(prepared[1]) : 0;
  };
  /*
   * Two attempts inside the budget this stage always had, so a retry cannot double it: the first
   * attempt gets half of what is left and the second gets the rest. The point is the second attempt
   * itself - the thing that makes a flake a flake is that it passes the second time, and until now
   * nothing captured that, so one failure was a red and the retry never happened.
   */
  /*
   * 600 s, because a first run on a clean Windows machine needs 221 s just to say "your private
   * computer is ready" before the walk does anything with it (measured on 4679f2ca9, 2027-01-02,
   * run 561: `Installing your private computer…` at 1.9 s, `Your private computer is ready.` at
   * 221.1 s). The attempt gets half of what is left, so attempt one now has 300 s - a budget short
   * of the app's own first-run time on a perfect window is not measuring the product.
   */
  const walkDeadline = launchedAt + 600_000;
  let lastWalk;
  const reach = await withRetry('reach chat', async (attemptNumber) => {
    const remaining = Math.max(60_000, walkDeadline - Date.now());
    const timeoutMs = attemptNumber === 1 ? Math.round(remaining / 2) : remaining;
    console.log(
      `Walk attempt ${attemptNumber}: up to ${(timeoutMs / 1000).toFixed(0)} s for this attempt.`,
    );
    lastWalk = await browser.walkSteps({
      until: () => browser.composer().then(Boolean),
      timeoutMs,
      settling: appIsPreparing,
    });
    if (!lastWalk.reached) throw new Error(reachMessage(lastWalk));
    return lastWalk;
  });
  const walk = reach.value ?? lastWalk;
  const chatMs = walk.reached ? Date.now() - launchedAt : undefined;
  // The presses matter as much as the steps when this fails. A run that stopped on a screen with
  // no presses never found a control to press, which is the check's fault; one that pressed twenty
  // times and stayed on the same screen is the app not moving, which is not. Without both in the
  // message, a red cannot tell those apart and someone has to go looking for the walk's own log.
  /*
   * The message has to say why the walk stopped, not only where. Three of the four ways out of this
   * walk are not "the app did not move": the setup screen was still preparing, the model step offered
   * only its skip and the free tier never connected, or no control was drawn at all. The first two
   * were recorded on the result and dropped here, so a red read "it reached 'brain' and stopped" and
   * someone had to go looking for the walk's own log to find out which it was.
   */
  if (reach.status !== 'passed') {
    /*
     * The app's account of this failure, not the file as it stood a millisecond before the app
     * wrote it. Run 572 gave up on the window at 18:45:55.925 and the app wrote its own two lines
     * about that instant at .925 and .927, so the read taken here had neither and the outcome said
     * "a reason this check does not name yet" while the app's record named it. `settledRecord`
     * waits for the file to stop growing, bounded, and returns it as it stands at the deadline.
     */
    const record = await settledRecord(startupRecord);
    const outcome = classifySafely({ walk, record, message: reach.attempts.at(-1)?.message });
    await writeFile(
      join(outDir, `${phase}-outcome.json`),
      JSON.stringify(
        {
          phase,
          status: reach.status,
          attempts: reach.attempts,
          pageErrors,
          ...outcome,
        },
        null,
        2,
      ),
    );
    const error = new Error(
      `${outcome.sentence}\n` +
        `outcome=${outcome.stage} exit=${FIRST_RUN_EXIT[outcome.stage]} ` +
        `attempts=${JSON.stringify(reach.attempts.map((record) => record.result))}\n` +
        `${pageErrorSummary(pageErrors)}\n` +
        reachMessage(walk),
    );
    error.firstRunExit = FIRST_RUN_EXIT[outcome.stage];
    error.outcome = outcome;
    throw error;
  }
  /*
   * A stage that failed once and passed once is a flake. It is written where the evidence lands and
   * it is not a green: the walk reached chat on the second attempt, which is a different report from
   * a clean run and must not be read as one.
   */
  if (reach.status === 'flaked')
    await writeFile(
      join(outDir, `${phase}-outcome.json`),
      JSON.stringify(
        {
          phase,
          status: 'flaked',
          stage: reach.stage,
          sentence: flakeSentence(reach),
          attempts: reach.attempts,
          pageErrors,
        },
        null,
        2,
      ),
    );
  else
    await writeFile(
      join(outDir, `${phase}-outcome.json`),
      JSON.stringify(
        {
          phase,
          status: 'passed',
          stage: reach.stage,
          sentence: `The walk reached the composer with no key on attempt 1.`,
          attempts: reach.attempts,
          pageErrors,
        },
        null,
        2,
      ),
    );
  // Positive evidence for whoever reads this run from outside: the workflow cannot see a browser
  // Page, so the moment chat is reached is written where the rest of the evidence lands. A run
  // That never reaches this line leaves no marker, which is the failure the verdict step reports.
  await writeFile(
    join(outDir, `${phase}-reached-chat.txt`),
    `${new Date().toISOString()} reached the composer after steps=${JSON.stringify(walk.steps)}\n`,
  );
  // The frames the walk took, in the order it took them, so the evidence folder can be read as a
  // sequence without opening the job log to find out which screen each file is.
  await writeFile(join(outDir, `${phase}-frames.txt`), `${walk.frames.join('\n')}\n`);
  // The composer is only in the chat window, so reaching it means chat opened. Say it in the
  // app's own words as well: the startup log is the record a failed run is read from, and a
  // window that opened without one having been written is a different bug worth a red.
  const startupLog = join(profile, 'logs', 'startup.log');
  await waitFor('the app to record that chat opened', 30_000, async () =>
    readFile(startupLog, 'utf8')
      .then((record) => /Chat window opened\./.test(record))
      .catch(() => false),
  );
  if (phase === 'fresh') {
    /* The model step has two shapes on the road: the provider list, whose footer skip is labelled
       "Continue without a model", and the redesigned "Start with Zero." screen, whose primary
       button says "Continue" and runs the same skip (src/web/pages/onboarding/steps/brain.tsx
       calls onSkip then onNext). The press has to be on the brain step either way, so a
       "Continue" on another step cannot satisfy this. Run 380 on 0.10.31 pressed "Continue" on
       "brain" and was failed by this assertion alone, before the voice half of the walk ran. */
    assert.ok(
      walk.presses.some(
        ({ step, label }) =>
          /continue without a model/i.test(label) ||
          (step === 'brain' && /^continue$/i.test(label.trim())),
      ),
      // The presses are the evidence this assertion judges, and it used to say only that it was
      // unhappy: run 53234362802 reported "Did not exercise the first-run model skip" with no record
      // of what the walk actually pressed, so the reader had to open the job log to learn whether the
      // app drew no control or the walk pressed the wrong one. Name both. The acceptance itself is
      // unchanged: "Continue" cannot be pressed until the free tier is connected
      // (src/shared/onboarding-model.ts modelStepContinue), so a run that reached `brain` and pressed
      // nothing is a walk that arrived and stopped, which is what this exists to catch.
      `Did not exercise the first-run model skip. steps=${JSON.stringify(walk.steps)} presses=${JSON.stringify(walk.presses)}`,
    );
  }
  // The open phase exists for the launch step, which used to time a window handle and call that
  // chat. It stops here on purpose: the composer was reached and the app wrote its own record that
  // the chat window opened, with no key. Everything in the else branch is voice, which has its own
  // run, so a flake there cannot turn the open check red.
  /* The bar's stalled state, in the built app, on the frame's own surface.
     The defect this proves: a download that stops advancing used to look exactly like one that
     was racing, because the line carried no number it could be checked against. The way to stage
     a stall without a slow network is to let the download start and then take the network away
     mid-flight, which is what the app's own outbound block does. The rule is always removed in
     the finally, and a run that cannot add it fails here rather than passing quietly. */
  if (phase === 'stall') {
    assert.equal(process.platform, 'win32', 'The stall frame is a Windows check.');
    assert.ok(application, 'MUTE_APPLICATION is not set, so there is no app to block.');
    const origin = await browser.evaluate('location.origin');
    /*
     * Voice input is off on a fresh install, and while it is off nothing downloads for it: the engine
     * answers `POST /api/speech/prepare` with 403 and says so in its own words - "Voice input is off.
     * Turn it on in Settings, Voice and audio, then try again." The server's comment is explicit that
     * this is the rule ("While voice input is off, nothing downloads for it, whoever asks"), and the
     * settings page says the same to the person: "Off by default. Nothing listens, records, or
     * downloads voice files until you turn this on."
     *
     * So a phase that waits for `Getting the voice ready` without turning it on is asserting behaviour
     * the product refuses on purpose - it was red for that reason on 2027-01-01 and would be red
     * forever. This turns it on through the same switch a person uses, and if the switch cannot be
     * turned on it says that it found voice input off, which is a setup step this phase skipped and
     * not the bar failing.
     */
    await browser.navigate(new URL('/settings/voice', origin).href);
    const switched = await waitFor('voice input to be switched on', 60_000, async () =>
      browser.evaluate(`(() => {
        const toggle = document.querySelector('[role="switch"][aria-label="Voice input"], button[aria-label="Voice input"]');
        if (!toggle) return false;
        if (toggle.getAttribute('aria-checked') === 'true') return true;
        toggle.click();
        return false;
      })()`),
    );
    const gate = await browser.evaluate(`fetch('/api/transcription/status')
      .then((r) => r.json())
      .then((body) => body?.voice ?? null)
      .catch(() => null)`);
    await writeFile(join(outDir, 'stall-gate.json'), JSON.stringify({ switched, gate }, null, 2));
    if (gate === 'off')
      throw new Error(
        'Voice input is off, so nothing was asked for and there was no download to stall. That is a setup step this phase needs, not the bar failing: the switch at Settings, Voice and audio could not be turned on.',
      );
    await browser.navigate(new URL('/talk', origin).href);
    /*
     * Whether this box can reach the model host at all, asked before anything is staged.
     *
     * The phase stages a stall by letting the first download start and then taking the network away
     * mid-stream. Run 53313133963 is the case where there was nothing to take away: the bar went to
     * "On-device transcription could not start. fetch failed Check the connection for the first
     * download, then try again.", `stall-speech.json` said `{"state":"downloading","progress":0}`,
     * and the same runner's `fresh.json` said `networkReachable: false`. A first download on a box
     * with no outbound route cannot be stalled, and a red that no runner can turn green teaches
     * everyone to read this phase as noise.
     *
     * The app's own policy is Report-Only (`src/server/csp.ts`), so this probe measures the network
     * rather than a refused fetch. It is one input of the skip below, never the only one: the skip
     * also needs the bar to say the download could not start, so a networked runner that really did
     * stall cannot fall through it.
     */
    const reachable = await browser.evaluate(
      `fetch('https://huggingface.co/', { mode: 'no-cors', cache: 'no-store' }).then(() => true).catch(() => false)`,
    );
    const hint = `(() => {
      const line = document.querySelector('.shell > .voice .hint');
      return line ? { text: line.textContent.trim(), tone: line.getAttribute('data-tone') } : null;
    })()`;
    /*
     * Ask the engine what there is to download before asking the bar to report it.
     *
     * Two failures used to share one sentence here: a bar that cannot show progress on a download
     * that is running, and a download that is not running at all because the recogniser is already
     * on disk. The second is what a stale cache produces, and it read as the first - "the bar never
     * said how far" - so a run that never had a download to stall looked like a broken bar.
     */
    const speech = await browser.evaluate(`fetch('/api/speech')
      .then((r) => r.json())
      .then((body) => body?.localInput ?? null)
      .catch(() => null)`);
    await writeFile(join(outDir, 'stall-speech.json'), JSON.stringify({ speech }, null, 2));
    if (speech?.state === 'ready') {
      throw new Error(
        `The recogniser is already on disk (${JSON.stringify(speech)}), so this phase had nothing to download and could not test the stalled bar. The cache is meant to be removed before this phase runs; a run that reaches here has a cache removal that did not happen.`,
      );
    }
    /*
     * Name where the phase is before it waits, and refuse to wait on a page that cannot show the bar.
     *
     * Run 53268059961 spent four minutes waiting for a numbered line the page was never going to
     * draw, and the log it left said `no onward control on step ""` - an unnamed step and an empty
     * footer - so the run could not say whether the bar was missing, the download was missing, or
     * the walk was on the wrong screen. A timeout is only evidence when the thing it waited for had
     * somewhere to appear, so this writes the screen down first and fails at once when the page is
     * still in setup: on the composer the onboarding root is gone, and an onboarding root that is
     * still there means the phase never got to the bar at all.
     */
    const where = await browser.evaluate(`(() => {
      const root = document.querySelector('.ob');
      const line = document.querySelector('.shell > .voice .hint');
      return {
        url: location.href,
        onboardingStep: root ? (root.dataset.step ?? '') : null,
        onboardingPresent: Boolean(root),
        hint: line ? { text: line.textContent.trim(), tone: line.getAttribute('data-tone') } : null,
      };
    })()`);
    await writeFile(join(outDir, 'stall-where.json'), JSON.stringify(where, null, 2));
    if (where.onboardingPresent)
      throw new Error(
        `The stall phase refuses to wait for the bar: it is still in setup at ${where.url}, on step ${JSON.stringify(where.onboardingStep)}, and the voice line is ${where.hint ? JSON.stringify(where.hint) : 'not drawn'}. Nothing here can draw a numbered download line, so a 240 s wait could only time out.`,
      );
    /*
     * And once the page is the right one, refuse the wait the moment the engine says there is
     * nothing to wait for.
     *
     * `/api/speech` answers `localInput` from `transcriptionStatus()`, which has two states -
     * `ready` and `not_downloaded` - and adds `progress` only while `state === 'downloading'`
     * (src/providers/local-voice/offline-stt.ts). So a percent can only exist while a download is
     * running: waiting 240 s for one when the engine answers `not_downloaded` asserts a state the
     * provider cannot produce, and a timeout cannot tell that apart from a slow download. On
     * 2027-01-02 this step timed out at 240 s and the gate after it said "the bar did not say the
     * voice download stopped" about a download that never started.
     *
     * Every poll asks both questions, and the refusal names the URL, the step, the engine's own
     * answer and the app's own `still-not-downloaded after=` line when it is in `engine.log`.
     */
    const speechAsk = `fetch('/api/speech')
      .then((r) => r.json())
      .then((body) => body?.localInput ?? null)
      .catch(() => null)`;
    const polled = [];
    let lastSeen = null;
    const started = await waitFor(
      `the bar to say how far the download has come (last seen at ${where.url}: ${where.hint ? JSON.stringify(where.hint) : 'no voice line drawn'})`,
      240_000,
      async () => {
        const seen = await browser.evaluate(hint);
        if (seen) lastSeen = seen;
        if (seen && /Getting the voice ready \(\d+%\)/.test(seen.text)) return seen;
        const now = await browser.evaluate(speechAsk);
        polled.push({
          at: new Date().toISOString(),
          state: now?.state ?? null,
          hint: seen?.text ?? null,
        });
        if (now?.state === 'ready')
          throw new Error(
            `The recogniser became ready while this step waited for a percent (/api/speech answered ${JSON.stringify(now)}), so there was no download left to stall. That is a cache that filled before the stall could be staged, not the bar failing.`,
          );
        if (
          now?.state === 'not_downloaded' &&
          polled.filter((one) => one.state === 'not_downloaded').length >= 40
        ) {
          const log = await readFile(join(profile, 'logs', 'engine.log'), 'utf8').catch(() => '');
          const silence = log
            .split('\n')
            .filter((line) => line.includes('still-not-downloaded'))
            .slice(-3);
          const waitedMs = Date.parse(polled.at(-1).at) - Date.parse(polled[0].at);
          throw new Error(
            [
              'The engine says there is no download running, so waiting for the bar to say how far it has come cannot succeed.',
              `URL: ${new URL('/api/speech', origin).href} answered localInput.state=not_downloaded on ${polled.length} polls over ${(waitedMs / 1000).toFixed(1)} s.`,
              `Step: the bar to say how far the download has come (scripts/first-run-voice.mjs, phase stall).`,
              'Code path: transcriptionStatus() returns only ready or not_downloaded, and progress is added only when state is downloading, so no percent can appear in this state.',
              `The bar last drew: ${JSON.stringify(lastSeen)}.`,
              `The app's own line: ${silence.length ? silence.join(' | ') : 'none in engine.log'}.`,
            ].join('\n'),
          );
        }
        return false;
      },
    ).catch(async (error) => {
      await writeFile(
        join(outDir, 'stall-polls.json'),
        JSON.stringify({ polled, lastSeen }, null, 2),
      );
      throw error;
    });
    await writeFile(
      join(outDir, 'stall-polls.json'),
      JSON.stringify({ polled, lastSeen }, null, 2),
    );
    await writeFile(join(outDir, 'stall-started.json'), JSON.stringify({ started }, null, 2));
    const rule = `MuteVoiceStall-${process.env.GITHUB_RUN_ID ?? process.pid}-${Date.now()}`;
    /*
     * stdout only, not combined: `run` returns stdout + stderr by default, and both the capture of the
     * profiles and the "is anything still open" count are parsed as text. A single warning on stderr
     * would corrupt `Name=Action;Name=Action` and make the restore command unparseable - and its
     * `.catch(() => {})` would swallow that, leaving a CI runner with outbound blocked for the rest of
     * the job. The diagnostic of a failed command still reaches the thrown Error's `diagnostic` field.
     */
    const firewall = (command) =>
      run('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], {
        output: 'stdout',
      });
    /*
     * The whole host goes to Block, not only mute.exe.
     *
     * The app is one process among several: the engine runs as a child, and on the installer the guest
     * runs in a container behind the host. A rule scoped to the app leaves the engine's own egress
     * open, so a download keeps running through the block and finishes. Run 53343604826 is that case:
     * the bar was drawing `Getting the voice ready (19%)` when the rule went on, and twelve seconds
     * later the engine's own log said `[voice] prepare input status=200 ms=3475 localInput=ready`. The
     * offline phase earlier in the workflow already blocks the whole host for exactly this reason; the
     * stall phase never got the lesson. A download that is not blocked is not a stall, and a phase
     * that cannot stage one has measured nothing.
     */
    const captureProfiles = `(Get-NetFirewallProfile | ForEach-Object { "$($_.Name)=$($_.DefaultOutboundAction)" }) -join ";"`;
    let profilesBefore = '';
    try {
      profilesBefore = await firewall(captureProfiles);
      await firewall(
        `New-NetFirewallRule -Name '${rule}' -DisplayName '${rule}' -Direction Outbound -Action Block -Program '${application}' -RemoteAddress Any -Profile Any | Out-Null; ` +
          `Set-NetFirewallProfile -Profile Domain,Private,Public -DefaultOutboundAction Block`,
      );
      const stillOpen = await firewall(
        `(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { $_.DefaultOutboundAction -ne 'Block' } | Measure-Object).Count`,
      );
      if (stillOpen.trim() !== '0')
        throw new Error(
          `Outbound is still allowed on ${stillOpen.trim()} profile(s), so this run did not take the network away and a stall cannot be staged.`,
        );
      // Ten seconds is the bar's own threshold; give it the threshold plus a poll before asking.
      await delay(12_000);
      const stopped = await browser.evaluate(hint);
      await browser.shot('stall.png');
      await writeFile(
        join(outDir, 'stall.json'),
        JSON.stringify({ started, stopped, reachable }, null, 2),
      );
      assert.ok(stopped, 'The bar was not on screen when the download was stopped.');
      /*
       * A stall that could not be staged is a named skip, not a red.
       *
       * Both inputs have to agree before this fires: the box has to say it cannot reach the model
       * host, and the bar has to say the download could not start. A networked runner whose download
       * really did stall, or whose bar stopped claiming work, goes down the assertions below as it
       * always did. What is written here says plainly that this phase measured nothing, so nobody
       * reads a green step as a measured stall.
       */
      const couldNotStart = /could not start|fetch failed/i.test(stopped.text ?? '');
      if (!reachable && couldNotStart) {
        await writeFile(
          join(outDir, 'stall-not-staged.json'),
          JSON.stringify({ reachable, started, stopped }, null, 2),
        );
        console.log(
          `stall: not staged - this runner has no outbound network (its own probe answered ${reachable}) and the bar says ${JSON.stringify(stopped.text)}. A mid-stream stall needs a runner with outbound access, so this phase measured nothing.`,
        );
      } else {
        /*
         * Both honest endings pass on a runner that can reach the host.
         *
         * A mid-stream stall ends at `stopped at N%`, and a fetch that fails before any byte arrives
         * ends at `could not start ... fetch failed`. Both are the bar doing its job, and the old
         * assertion demanded only the first, so a correct fast failure was called a stall it did not
         * have. The percent is still required of the first ending, because a stop that names no
         * number is the defect this phase exists to catch.
         */
        assert.equal(
          stopped.tone,
          'error',
          `The stopped line is not in the error tone: ${JSON.stringify(stopped)}`,
        );
        const stalled = /stopped/i.test(stopped.text ?? '');
        assert.ok(
          stalled || couldNotStart,
          `The bar is in the error tone but says neither that the download stopped nor that it could not start: ${JSON.stringify(stopped)}`,
        );
        if (stalled)
          assert.match(
            stopped.text,
            /\d+%/,
            'The stopped line does not name the percentage it stopped at.',
          );
        console.log(`stall: ${JSON.stringify(stopped)}`);
      }
    } finally {
      await firewall(`Remove-NetFirewallRule -Name '${rule}' -ErrorAction SilentlyContinue`).catch(
        () => {},
      );
      // Every profile back to what it was before this phase, read from the machine rather than assumed:
      // a runner whose outbound was already blocked must not be left blocked by this check.
      const restore = profilesBefore
        .split(';')
        .filter(Boolean)
        .map((pair) => {
          const [name, action] = pair.split('=');
          return `Set-NetFirewallProfile -Name '${name}' -DefaultOutboundAction ${action}`;
        })
        .join('; ');
      if (restore) await firewall(restore).catch(() => {});
      // The next phase in the same run needs the model, so the download is given the network back
      // and the time to finish before this app is quit. A run that leaves it half here would
      // redden the phase after it for a reason that is this one's fault.
      if (reachable)
        await waitFor('the recogniser to finish downloading', 240_000, async () => {
          for (const file of files) {
            const info = await stat(join(cache, file)).catch(() => null);
            if (!info || info.size === 0) return false;
          }
          return true;
        });
    }
  }

  if (phase === 'open') {
    await browser.shot('open.png');
    await writeFile(
      join(outDir, 'open.json'),
      JSON.stringify(
        {
          phase,
          platform: process.platform,
          arch: process.arch,
          msToWindow: windowMs,
          msToChat: chatMs,
        },
        null,
        2,
      ),
    );
    console.log(
      `open: chat reached with no key; window ${(windowMs / 1000).toFixed(1)} s, chat ${(chatMs / 1000).toFixed(1)} s after launch.`,
    );
  } else {
    const editor = await browser.openComposer(15_000, {
      settling: appIsPreparing,
      runtimeMs: await runtimePreparedMs(),
    });
    // The fact this check holds is the connection list: no connection of the owner's own. Neither the
    // composer's readiness flag nor the configuration's provider answers that in every keyless state -
    // the first is true while the local road is coming, the second is 'compatible' once the free row
    // is built. See scripts/lib/first-run-keyless.mjs for both reds that came of asking them.
    const models = await browser.evaluate(`fetch('/api/models').then(async (response) => {
      if (!response.ok) throw new Error('could not read the model connections');
      return await response.json();
    })`);
    const configuration = await browser.evaluate(
      `fetch('/api/configuration').then(async (response) => {
      if (!response.ok) throw new Error('could not read the chat configuration');
      return await response.json();
    })`,
    );
    const keyless = keylessProblem(models);
    if (keyless) assert.fail(keyless);
    console.log(keylessSummary(models, configuration));
    const currentDraft = `(() => { const field = document.querySelector(${JSON.stringify(editor)}); return (field?.value ?? field?.innerText ?? '').trim(); })()`;
    const reachable = await browser.evaluate(
      `fetch('https://huggingface.co/', { mode: 'no-cors', cache: 'no-store' })
        .then(() => true)
        .catch(() => false)`,
    );
    if (phase === 'cached')
      assert.equal(
        reachable,
        false,
        'A public request from the app succeeded, so this run was not offline and does not prove the offline path.',
      );
    /* Voice input is a consent gate and it is off on a fresh install, so the check turns it on
       through the product's own route before it presses anything - not a stub, not a default.
       Then it reloads, because the page reads the gate when it mounts, and waits for the build to
       say it can hear. The press below is unchanged and is still the assertion: a build whose gate
       does not open leaves the control disabled and this run goes red at the wait for it. Turning
       the gate on and then not pressing would prove nothing, which is why both are here. */
    const gate = await browser.evaluate(`fetch('/api/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voiceInputEnabled: true }),
    }).then(async (response) => ({ ok: response.ok, status: response.status, body: (await response.text()).slice(0, 200) }))`);
    assert.equal(
      gate.ok,
      true,
      `The app refused voice input being turned on: ${JSON.stringify(gate)}`,
    );
    await browser.reload();
    const hearing = await waitFor('the app to say it can hear', 30_000, async () => {
      const status = await browser.evaluate(
        `fetch('/api/transcription/status').then((response) => response.json())`,
      );
      return status?.enabled === true && status;
    });
    await writeFile(join(outDir, `${phase}-gate.json`), JSON.stringify({ gate, hearing }, null, 2));
    /* The reload above puts the composer back at rest, and at rest the bar draws its own circle -
       `.composer-circle`, which only opens the composer - and no `.composer-right` and no
       `.record-button` at all, so the selector below could not match while the page was at rest.
       `openComposer` is the driver's own way in: it handles the circle's paint race, refuses a
       zero-size circle and waits for a visible editor rather than for an element that merely exists.
       The press stays the assertion; this only puts the page back where a person would have it. */
    await browser.openComposer(15_000, {
      settling: appIsPreparing,
      runtimeMs: await runtimePreparedMs(),
    });
    const before = await browser.evaluate(currentDraft);
    await waitFor('the no-key voice control', 20_000, () =>
      browser.evaluate(`(() => {
        const control = document.querySelector(${JSON.stringify(ptt)});
        return Boolean(control) && !control.disabled;
      })()`),
    );
    await browser.evaluate(`(async () => {
      const ctx = new AudioContext();
      await ctx.resume();
      const bytes = Uint8Array.from(atob(${JSON.stringify(audio)}), (ch) => ch.charCodeAt(0));
      const fixture = await ctx.decodeAudioData(bytes.buffer);
      const mic = ctx.createMediaStreamDestination();
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => mic.stream });
      const find = () => document.querySelector(${JSON.stringify(ptt)});
      find().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1 }));
      const deadline = performance.now() + 12000;
      while (find()?.getAttribute('aria-pressed') !== 'true') {
        if (performance.now() > deadline) throw new Error('Push to talk never started recording.');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const source = ctx.createBufferSource();
      source.buffer = fixture;
      source.connect(mic);
      source.onended = () => {
        performance.mark('voice-smoke-finished-speaking');
        find()?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse', button: 0 }));
      };
      source.start(0, 0.83, 2.87);
    })()`);
    const phrase = /ك[أا]س\s+العرب/u;
    const text = await waitFor(
      'new Arabic words in the composer',
      phase === 'fresh' ? 330_000 : 35_000,
      async () => {
        const draft = await browser.evaluate(currentDraft);
        const appended = draft.startsWith(before) ? draft.slice(before.length) : '';
        return phrase.test(appended) && appended.trim();
      },
    );
    const latencyMs = await browser.evaluate(
      `Math.round(performance.now() - performance.getEntriesByName('voice-smoke-finished-speaking')[0].startTime)`,
    );
    for (const file of files) await access(join(cache, file));
    assert.ok(Number.isFinite(latencyMs), 'The app did not finish the fixture recording.');
    await browser.shot(`${phase}.png`);
    await writeFile(
      join(outDir, `${phase}.json`),
      JSON.stringify(
        {
          phase,
          platform: process.platform,
          arch: process.arch,
          text,
          latencyMs,
          networkReachable: reachable,
        },
        null,
        2,
      ),
    );
    console.log(
      `${phase}: Arabic words appeared with no key; end of audio to observed draft ${latencyMs} ms.`,
    );
  }
  outcome =
    reach.status === 'flaked'
      ? {
          status: 'flaked',
          exit: FIRST_RUN_EXIT.flaked,
          named: { stage: 'flaked', sentence: flakeSentence(reach) },
        }
      : {
          status: 'reached',
          exit: 0,
          named: {
            stage: 'reached',
            sentence: 'The walk reached the composer with no key on attempt 1.',
          },
        };
} catch (thrown) {
  /*
   * Nothing here may leave the exit code at 0, and nothing may escape as a bare 1: a value thrown
   * that is not an Error, or a classifier that fails, still lands on a named outcome.
   */
  const error = thrown instanceof Error ? thrown : new Error(String(thrown));
  const detail = `${error.message}\n${terminal}\n`;
  await writeFile(join(outDir, `${phase}-failure.txt`), detail);
  // The app keeps its own startup log beside the profile, and it is the only thing that says
  // Why a window never came up. Without it a failed launch is a screenshot of a recovery
  // Screen and nothing else, which is what the first Windows run produced.
  await copyFile(join(profile, 'logs', 'startup.log'), join(outDir, `${phase}-startup.log`)).catch(
    () => {},
  );
  /* What the page was actually showing, in its own words. Three people read this failure from a
     screenshot and disagreed about whether the voice control was absent or disabled; the page can
     answer that in one line, and a picture cannot. */
  const composerState = await browser
    ?.evaluate(
      `(() => {
      const control = document.querySelector(${JSON.stringify(ptt)});
      const bar = document.querySelector('.composer-resting-bar');
      return {
        open: Boolean(document.querySelector('.composer-right')),
        control: control ? control.outerHTML.slice(0, 500) : null,
        controlDisabled: control ? Boolean(control.disabled) : null,
        resting: bar ? bar.outerHTML.slice(0, 500) : null,
      };
    })()`,
    )
    .catch(() => null);
  if (composerState)
    await writeFile(join(outDir, `${phase}-composer.json`), JSON.stringify(composerState, null, 2));
  await browser?.shot(`${phase}-failure.png`).catch(() => {});
  /*
   * The exit code is the outcome, so the workflow and a person reading the job can tell the three
   * faults apart without opening this log: 21 the workspace image, 22 the block, 23 the free-tier
   * connect, 24 something this check does not name. The sentence is printed last so it is the line
   * a reader sees, and it is written to the artifact beside the evidence.
   */
  const code =
    Number.isInteger(error.firstRunExit) && error.firstRunExit > 0
      ? error.firstRunExit
      : FIRST_RUN_EXIT.unclassified;
  const named = error.outcome ?? { stage: 'unclassified', sentence: error.message };
  outcome = { status: 'failed', exit: code, named };
} finally {
  browser?.close();
  try {
    await quit();
  } catch (error) {
    // The open check has already written its evidence by the time teardown runs, and a handoff that
    // fails is a teardown fault, not that check failing: say so and stop the app instead of turning a
    // reached chat window red. The other phases keep the hard failure, because there a live app can
    // mean the run was measured on the wrong process.
    if (phase !== 'open') throw error;
    console.error(`Teardown: ${error.message} The open check's evidence stands; stopping the app.`);
    app?.kill('SIGKILL');
  } finally {
    clearTimeout(watchdog);
    // After the app is gone, because the profile is flushed on the quit path.
    if (outcome) await reportOutcome(outcome);
  }
}
