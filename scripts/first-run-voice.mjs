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
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { appRecord } from './lib/app-logs.mjs';
import { openBrowser } from './lib/browser-driver.mjs';
import { keylessProblem, keylessSummary } from './lib/first-run-keyless.mjs';
import { profileTaken } from './lib/first-run-outcome.mjs';
import { modelStatusPattern } from '../src/shared/model-status-lines.mjs';
import {
  classifySafely,
  FIRST_RUN_EXIT,
  flakeSentence,
  withRetry,
} from './lib/first-run-outcome.mjs';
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
      `MUTE_DESKTOP_USER_DATA=${process.env.MUTE_DESKTOP_USER_DATA ?? 'unset'} ` +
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
  /** @type {string|null} */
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
   * The head carries the window when the profiler knows when it started: the app writes
   * `Main thread profile over 29s from 2027-01-02T04:15:38.042Z.`, and a pattern that required the
   * full stop directly after the seconds read that summary as missing - the outcome said "the ranked
   * summary was not written" over a log that had it. The rule lives in the library so it can be
   * tested with strings rather than read out of this file.
   */
  const written = profileTaken(record);
  /*
   * The raw profile is worth more than the ranked line: a run that quits through `--quit` stops before
   * the profiler writes its summary, and the summary is what this check used to require. Run
   * 53230929903 kept `startup-profile-2027-01-02T02-05-52-398Z.cpuprofile` at 1,152,767 bytes in the
   * artifact while this file reported "it started and nothing was written" - the check could not see
   * the evidence it had already collected. The file is now looked for, and a raw-only run says so.
   */
  const rawProfile = await readdir(join(profile, 'logs'))
    .then((names) =>
      names.find((name) => name.startsWith('startup-profile-') && name.endsWith('.cpuprofile')),
    )
    .catch(() => undefined);
  const state = !requested
    ? 'not requested'
    : written
      ? 'present'
      : /Main thread profile: the profiler could not be stopped/.test(record)
        ? 'missing: the profiler could not be stopped'
        : /Main thread profile did not start/.test(record)
          ? 'missing: the profiler did not start'
          : rawProfile
            ? 'present: the raw profile was kept, the ranked summary was not written'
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
 * The OUTCOME line and its artifact, written after the app has quit rather than before it.
 *
 * The profile only exists once the app has flushed it, and the flush is on the quit path, so a report
 * taken before teardown says `[profile MISSING]` about a profile that lands a second later - a report
 * that tells the owner something different from what happened. The sentence is therefore printed
 * last, after the app is gone, and the profile is read when it exists.
 */
async function reportOutcome(result) {
  const profileAtEnd = await profileNote().catch(() => ({
    state: { state: 'unknown' },
    note: ' [profile state unknown: the app record could not be read]',
  }));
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
  if (profileAtEnd.state.state.startsWith('missing'))
    await writeFile(
      join(outDir, `${phase}-profile-missing.txt`),
      `MUTE_MAIN_PROFILE=1 was set and the app wrote no main-thread profile (${profileAtEnd.state.state}).\n` +
        'The app record was read after the app quit and holds no ranked profile line.\n',
    ).catch(() => {});
  if (result.status === 'failed')
    await writeFile(
      join(outDir, `${phase}-outcome.json`),
      JSON.stringify(
        {
          phase,
          status: 'failed',
          exit: result.exit,
          ...result.named,
          profile: profileAtEnd.state,
        },
        null,
        2,
      ),
    ).catch(() => {});
  const named = result.named;
  console.log(
    `OUTCOME: ${named.stage} (exit ${result.exit}) ${named.sentence}${profileAtEnd.note}${splitNote}`,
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
/** @type {null | { status: string, exit: number, named: unknown }} */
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
   * Two attempts inside the budget this stage always had, so a retry cannot double it: the first
   * attempt gets half of what is left and the second gets the rest. The point is the second attempt
   * itself - the thing that makes a flake a flake is that it passes the second time, and until now
   * nothing captured that, so one failure was a red and the retry never happened.
   */
  const walkDeadline = launchedAt + 420_000;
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
  /* `failed`, not `!== 'passed'`. The writer below reports a flake, and this block threw before it
     for every status that was not a clean pass - so the flake branch could never run and a walk that
     passed on its second attempt was reported as a failure with a failure's exit code. The type
     checker found it as an unreachable comparison; the reason it matters is that `withRetry` exists
     so a flake is named as one. */
  if (reach.status === 'failed') {
    const record = await readFile(startupRecord, 'utf8').catch(() => '');
    const outcome = classifySafely({ walk, record, message: reach.attempts.at(-1)?.message });
    await writeFile(
      join(outDir, `${phase}-outcome.json`),
      JSON.stringify(
        { phase, status: reach.status, attempts: reach.attempts, ...outcome },
        null,
        2,
      ),
    );
    /** @type {Error & { firstRunExit?: number, outcome?: unknown }} */
    const error = new Error(
      `${outcome.sentence}\n` +
        `outcome=${outcome.stage} exit=${FIRST_RUN_EXIT[outcome.stage]} ` +
        `attempts=${JSON.stringify(reach.attempts.map((record) => record.result))}\n` +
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
    /*
     * The first-run model skip is gone from the product, so this no longer asserts a press on a
     * step that does not exist. There is no `brain` step in `src/web/pages/onboarding/steps/` any
     * more: the onboarding is welcome, task, notifications, privacy, desktop-preferences, and the
     * walk's own record of it is ["","welcome","","task","notifications",""]. The old assertion
     * demanded a press labelled "Continue without a model", or "Continue" on `brain`, and no run
     * could satisfy it on today's onboarding - the walk pressed "Skip for now" on the task step
     * and was failed for not skipping a thing that had already been removed.
     *
     * What replaced it is the behaviour a person meets: with no model on a fresh profile, the
     * record control is there, it is enabled, and pressing it starts the preparation. That is the
     * defect that killed four walks - `microphoneDisabled` was true while the model was absent, so
     * the one control that starts the download was the one that refused the press - and it is what
     * this now pins, in the order a person meets it.
     */
    assert.ok(
      walk.presses.length > 0,
      'The walk pressed nothing at all on the road to chat, so it exercised no first run.',
    );
    /* The record control lives in the OPEN composer, and the chat page draws a resting bar until
       somebody asks to talk. Walk 5 proved that the hard way: this assertion looked for
       `.composer-right button.record-button` while the page was at rest, found nothing, and failed
       with the page's own words - "Zero is getting ready on this computer, 2.5 GB ... Mute is
       downloading a model" - which is the right state and the wrong place to look. `openComposer`
       is the driver's own way in, and it is what the voice half of this check already used. */
    await browser.openComposer();
    const control = await browser.evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(ptt)});
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return {
        disabled: Boolean(node.disabled),
        label: node.getAttribute('aria-label') || '',
        box: [Math.round(box.width), Math.round(box.height)],
      };
    })()`);
    assert.ok(
      control,
      'The first run reached a composer with no record control in it: ' +
        JSON.stringify(await browser.evaluate('document.body.innerText.slice(0, 400)')),
    );
    assert.ok(
      control.box[0] > 0 && control.box[1] > 0,
      `The record control is in the DOM at ${control.box.join('x')}, so it is not on screen to press.`,
    );
    assert.equal(
      control.disabled,
      false,
      `The record control is disabled on a fresh profile with no model ("${control.label}"). A disabled record button is the bug this check exists for: it is the control that starts the preparation.`,
    );
    /* The press, and what the app does with it. The observable is the engine's own state, not the
       ring: a ring is a picture of the preparation and the state is the preparation. Either the
       local input leaves `not_downloaded`, or it starts reporting progress - both mean the press
       reached the engine. A press that changes neither is the press that used to do nothing. */
    /*
     * The pattern is built in Node and carried into the page as source: the page cannot see this
     * module, and the words come from `src/shared/model-status-lines.mjs`, which is where the page
     * builds the sentences it renders. It used to be a hand-written pair of phrases here, and the
     * app grew a third way to say "preparing" that the reader did not know - run 53253399716
     * reported "the press reached nothing" over a page saying "Zero is starting on this computer".
     * `tests/model-status-lines.test.ts` fails if a sentence the page can render stops matching.
     */
    const statusPattern = modelStatusPattern();
    const modelLine = () =>
      browser
        .evaluate(
          `(() => {
            const text = document.body.innerText || '';
            const line = (text.match(new RegExp(${JSON.stringify(statusPattern.source)}, ${JSON.stringify(statusPattern.flags)})) || [])[0] || '';
            const bytes = (line.match(/([0-9.]+)\s*(GB|MB|KB)/i) || [])[0] || '';
            return { line: line.slice(0, 200), bytes };
          })()`,
        )
        .catch(() => ({ line: '', bytes: '' }));
    /* The reader is declared before the first call to it. It used to be declared after, and the
       walk died on `Cannot access 'modelLine' before initialization` - run 53247649132, OUTCOME:
       unclassified (exit 24) - so the press this whole phase exists for was never made. A check
       that cannot reach its own observable has to fail at that line, not at a line above it. */
    const before = await modelLine();
    await browser.evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(ptt)});
      if (!node) return false;
      node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1 }));
      return true;
    })()`);
    /*
     * The observable, and why it is the page rather than the API. `/api/transcription/status`
     * carries no `localInput` in this build, so the first version of this assertion compared
     * `null` to `null` and reported "the engine still says null" - a comparison between two absent
     * things, which is the same defect class as a check that passes because it saw nothing. What
     * does exist, and is what the person sees, is the app's own model line: the page says "Zero is
     * getting ready on this computer, 2.5 GB" and prints the bytes as they arrive. So the check
     * reads that line before and after the press.
     *
     * The press is satisfied when the page shows the preparation running after it - either the byte
     * count moved, or the line is there and says it is downloading. On a fresh profile the app
     * starts the download by itself ("It will start answering by itself"), and then the press has
     * nothing left to start: that is the app working, not the button doing nothing. What still
     * fails is a page with no preparation line at all and no movement, because then the press
     * reached nothing.
     */
    const after = await waitFor('the record press to reach the preparation', 25_000, async () => {
      const now = await modelLine();
      const moved = now.bytes !== before?.bytes || now.line !== before?.line;
      return now.line && (moved || /getting ready|downloading/i.test(now.line)) ? now : null;
    }).catch(() => null);
    if (after) {
      await writeFile(
        join(outDir, `${phase}-record-press.json`),
        JSON.stringify({ before, after, control }, null, 2),
      );
    }
    assert.ok(
      after,
      `Pressing the record control with no model showed no preparation: the page carried no model line before (${JSON.stringify(before)}) and none after, so the press reached nothing.`,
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
     * Nothing downloads until somebody asks for it, and on a fresh profile the voice control is the
     * only thing that asks. Until 2027-01-02 this phase switched voice on, navigated here and then
     * waited four minutes for a bar that could not appear, because it never opened the composer and
     * never pressed the microphone: the evidence from run 53228332284 is `composer: { open: false,
     * control: null }` and `speech: { state: "not_downloaded" }` in the same breath. So the walk was
     * named after a feature it had never once exercised.
     *
     * The control is found by its class, the same one this script already uses for the press
     * (`ptt`), and the wait matters as much as the press: pressing before it renders is the same
     * bug with a different stack trace.
     */
    const composerOpened = await browser.evaluate(`(() => {
      const box = document.querySelector('.composer textarea, .composer [contenteditable="true"], .composer');
      if (!box) return false;
      box.focus();
      box.click?.();
      return true;
    })()`);
    const control = await waitFor('the composer voice control to appear', 60_000, async () => {
      const seen = await browser.evaluate(`(() => {
        const button = document.querySelector(${JSON.stringify(ptt)});
        if (!button) return null;
        return { present: true, disabled: Boolean(button.disabled) };
      })()`);
      return seen?.present ? seen : false;
    });
    await writeFile(
      join(outDir, 'stall-control.json'),
      JSON.stringify({ composerOpened, control }, null, 2),
    );
    await browser.evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(ptt)});
      if (button) button.click();
      return Boolean(button);
    })()`);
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
    const started = await waitFor(
      'the bar to say how far the download has come',
      240_000,
      async () => {
        const seen = await browser.evaluate(hint);
        return Boolean(seen && /Getting the voice ready \(\d+%\)/.test(seen.text)) && seen;
      },
    );
    await writeFile(join(outDir, 'stall-started.json'), JSON.stringify({ started }, null, 2));
    /* What a person needs to know is whether the app can hear them, not what a widget said. The bar
       reaching a number is evidence the download is moving; this is evidence the product moved. */
    const after = await browser.evaluate(`fetch('/api/speech')
      .then((r) => r.json())
      .then((body) => body?.localInput ?? null)
      .catch(() => null)`);
    await writeFile(
      join(outDir, 'stall-speech-after.json'),
      JSON.stringify({ speech: after }, null, 2),
    );
    assert.notEqual(
      after?.state,
      'not_downloaded',
      'The download bar reported progress, but the product still says the recogniser is not downloaded. A bar that moves while the state does not is the widget lying, not the app working.',
    );
    const rule = `MuteVoiceStall-${process.env.GITHUB_RUN_ID ?? process.pid}-${Date.now()}`;
    const firewall = (command) =>
      run('powershell', ['-NoProfile', '-NonInteractive', '-Command', command]);
    try {
      await firewall(
        `New-NetFirewallRule -Name '${rule}' -DisplayName '${rule}' -Direction Outbound -Action Block -Program '${application}' -Profile Any | Out-Null`,
      );
      // Ten seconds is the bar's own threshold; give it the threshold plus a poll before asking.
      await delay(12_000);
      const stopped = await browser.evaluate(hint);
      await browser.shot('stall.png');
      await writeFile(join(outDir, 'stall.json'), JSON.stringify({ started, stopped }, null, 2));
      assert.ok(stopped, 'The bar was not on screen when the download was stopped.');
      assert.match(
        stopped.text,
        /stopped/,
        `The bar still claimed work after ten seconds of nothing: ${JSON.stringify(stopped)}`,
      );
      assert.match(
        stopped.text,
        /\d+%/,
        'The stopped line does not name the percentage it stopped at.',
      );
      assert.equal(
        stopped.tone,
        'error',
        `The stopped line is not in the error tone: ${JSON.stringify(stopped)}`,
      );
      console.log(`stall: ${JSON.stringify(stopped)}`);
    } finally {
      await firewall(`Remove-NetFirewallRule -Name '${rule}' -ErrorAction SilentlyContinue`).catch(
        () => {},
      );
      // The next phase in the same run needs the model, so the download is given the network back
      // and the time to finish before this app is quit. A run that leaves it half here would
      // redden the phase after it for a reason that is this one's fault.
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
      `open: chat reached with no key; window ${(windowMs / 1000).toFixed(1)} s, chat ${((chatMs ?? 0) / 1000).toFixed(1)} s after launch.`,
    );
  } else {
    const editor = await browser.openComposer();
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
    await browser.openComposer();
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
  /* The walk's own throws carry these two; an error from anywhere else does not, which is what the
     `unclassified` fallbacks are for. Read off the thrown value directly - no cast, because a cast
     is a promise to the checker and this is the same fact read at the only place that knows it. */
  const carriedExit =
    'firstRunExit' in error && typeof error.firstRunExit === 'number'
      ? error.firstRunExit
      : undefined;
  const code =
    typeof carriedExit === 'number' && Number.isInteger(carriedExit) && carriedExit > 0
      ? carriedExit
      : FIRST_RUN_EXIT.unclassified;
  const named =
    'outcome' in error && error.outcome
      ? error.outcome
      : { stage: 'unclassified', sentence: error.message };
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
