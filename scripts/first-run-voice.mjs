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
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { access, copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './lib/browser-driver.mjs';
import { keylessProblem, keylessSummary } from './lib/first-run-keyless.mjs';
import { run } from '../desktop/scripts/release-tools.mjs';

const phase = process.argv[2];
assert.ok(['fresh', 'cached', 'open'].includes(phase), 'Use fresh, cached or open.');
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
  console.error(`The ${phase} voice smoke exceeded 20 minutes. Last app stderr: ${terminal}`);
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
const runtimeSettling = (record) =>
  record.includes('Preparing local runtime.') && !/Local runtime (prepared|failed)\./.test(record);

async function waitForRuntimeToSettle(limitMs = 300_000) {
  const until = Date.now() + limitMs;
  while (Date.now() < until) {
    if (app?.exitCode !== null || app?.signalCode !== null) return 'gone';
    const record = await readFile(join(profile, 'logs', 'startup.log'), 'utf8').catch(() => '');
    if (!runtimeSettling(record)) return 'settled';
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
  const stopped = await Promise.race([
    closed.then(() => true),
    delay(35_000, false, { ref: false }),
  ]);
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
      `Teardown: the app did not exit within ${waited} s of the handoff. app pid=${app.pid} ` +
        `alive=${alive} profile=${profile} ${quitPid()} ${requestEnded}` +
        (requestStderr ? ` quit stderr=${requestStderr}` : '') +
        ` app stderr=${terminal || '(none)'}`,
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
    return (
      record.includes('Preparing local runtime.') &&
      !/Local runtime (prepared|failed)\./.test(record)
    );
  };
  const walk = await browser.walkSteps({
    until: () => browser.composer().then(Boolean),
    timeoutMs: 420_000,
    settling: appIsPreparing,
  });
  const chatMs = Date.now() - launchedAt;
  // The presses matter as much as the steps when this fails. A run that stopped on a screen with
  // no presses never found a control to press, which is the check's fault; one that pressed twenty
  // times and stayed on the same screen is the app not moving, which is not. Without both in the
  // message, a red cannot tell those apart and someone has to go looking for the walk's own log.
  assert.ok(
    walk.reached,
    `Could not reach chat with no key; steps=${JSON.stringify(walk.steps)} presses=${JSON.stringify(walk.presses)}${
      walk.page ? ` page=${JSON.stringify(walk.page)}` : ''
    }${
      walk.preparationTimedOutMs
        ? ` preparation=the setup screen was still preparing after ${walk.preparationTimedOutMs / 60_000} minutes`
        : ''
    }.`,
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
  /*
   * A composer on screen is not the chat. windows-build #200 declared "reached the composer" at
   * 20:31:38 while the app was still on its setup screen reading "Getting ready…": the editor was
   * mounted behind the onboarding overlay, the runtime record had just said
   * `Local runtime prepared. ms=105434`, and the press went to a composer that was not the chat's.
   * Six minutes later the page was on "Choose a model to start chatting" with "Reconnecting…" and
   * the transcript had nowhere to land, which the run reported as "Timed out waiting for new Arabic
   * words in the composer" - a recorder failure it was not.
   *
   * So wait on the app's own answers before pressing anything. `settings.onboardingCompleted` from
   * /api/account is the same field src/web/app.tsx:514 reads to decide whether to render the overlay
   * at all; the startup record is the app's own account of its local runtime, and it has to say
   * prepared and not failed.
   */
  const onboarded = () =>
    browser
      .evaluate(
        `fetch('/api/account')
          .then((response) => (response.ok ? response.json() : null))
          .then((session) => session?.settings?.onboardingCompleted === true)
          .catch(() => false)`,
      )
      .catch(() => false);
  const startRecord = () => readFile(startupLog, 'utf8').catch(() => '');
  // Not the open phase: that one stops at the launch step on purpose, and a voice wait must not be
  // able to turn it red.
  if (phase !== 'open') {
    await waitFor('the app to finish onboarding', phase === 'fresh' ? 240_000 : 90_000, onboarded);
    const record = await startRecord();
    assert.ok(
      /Local runtime prepared\./.test(record) && !/Local runtime failed\./.test(record),
      `The app never recorded its local runtime as prepared. Last lines: ${record
        .trim()
        .split('\n')
        .slice(-4)
        .join(' | ')}`,
    );
  }
  if (phase === 'fresh') {
    assert.ok(
      walk.presses.some(({ label }) => /continue without a model/i.test(label)),
      'Did not exercise the first-run model skip.',
    );
  }
  // The open phase exists for the launch step, which used to time a window handle and call that
  // chat. It stops here on purpose: the composer was reached and the app wrote its own record that
  // the chat window opened, with no key. Everything in the else branch is voice, which has its own
  // run, so a flake there cannot turn the open check red.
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
      // The record button carries no aria-pressed in any state: it renders aria-label,
      // aria-description, aria-haspopup, aria-expanded and aria-keyshortcuts
      // (src/web/components/composer.tsx:1249-1290). windows-build #199 waited the whole 12 s on that
      // attribute with the app already recording, and the instrument it printed said so: pressed null,
      // label "Stop and preview recording", class is-recording on the control. Read the app's own
      // recording state instead. is-recording and that label are both produced by
      // recorder.phase === 'recording' (composer.tsx:1254 for the class, :932 for the label).
      const recording = () => {
        const control = find();
        return (
          Boolean(control?.classList.contains('is-recording')) ||
          control?.getAttribute('aria-label') === 'Stop and preview recording'
        );
      };
      const deadline = performance.now() + 12000;
      while (!recording()) {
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
} catch (error) {
  const detail = `${error.message}\n${terminal}\n`;
  await writeFile(join(outDir, `${phase}-failure.txt`), detail);
  // The app keeps its own startup log beside the profile, and it is the only thing that says
  // Why a window never came up. Without it a failed launch is a screenshot of a recovery
  // Screen and nothing else, which is what the first Windows run produced.
  await copyFile(join(profile, 'logs', 'startup.log'), join(outDir, `${phase}-startup.log`)).catch(
    () => {},
  );
  await browser?.shot(`${phase}-failure.png`).catch(() => {});
  throw error;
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
  }
}
