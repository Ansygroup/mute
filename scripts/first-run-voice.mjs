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
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openBrowser } from './lib/browser-driver.mjs';

const phase = process.argv[2];
assert.ok(['fresh', 'cached'].includes(phase), 'Use fresh or cached.');
const mac = process.platform === 'darwin';
assert.ok(mac || process.platform === 'win32', 'This smoke needs installed Windows or macOS Mute.');
const application = process.env.MUTE_APPLICATION;
assert.ok(application, 'Point MUTE_APPLICATION at the installed executable.');
const port = Number(process.env.MUTE_DEBUG_PORT ?? 9237);
const outDir = resolve(process.env.VOICE_SMOKE_OUT ?? join(tmpdir(), 'first-run-voice'));
const appData = mac ? join(homedir(), 'Library', 'Application Support') : process.env.APPDATA;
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
} else {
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

async function quit() {
  if (!app || app.exitCode !== null || app.signalCode !== null) return;
  const closed = once(app, 'exit');
  const request = spawn(application, ['--quit'], { env: testEnvironment, stdio: 'ignore' });
  request.on('error', console.error);
  const stopped = await Promise.race([
    closed.then(() => true),
    delay(35_000, false, { ref: false }),
  ]);
  if (!stopped) {
    app.kill('SIGKILL');
    throw new Error('The installed app did not quit before relaunch.');
  }
}

try {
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
  const walk = await browser.walkSteps({
    until: () => browser.composer().then(Boolean),
    timeoutMs: 420_000,
  });
  assert.ok(walk.reached, `Could not reach chat with no key; steps=${JSON.stringify(walk.steps)}.`);
  // Positive evidence for whoever reads this run from outside: the workflow cannot see a browser
  // Page, so the moment chat is reached is written where the rest of the evidence lands. A run
  // That never reaches this line leaves no marker, which is the failure the verdict step reports.
  await writeFile(
    join(outDir, `${phase}-reached-chat.txt`),
    `${new Date().toISOString()} reached the composer after steps=${JSON.stringify(walk.steps)}\n`,
  );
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
    assert.ok(
      walk.presses.some(({ label }) => /continue without a model/i.test(label)),
      'Did not exercise the first-run model skip.',
    );
  }
  const editor = await browser.openComposer();
  const modelReady = await browser.evaluate(`fetch('/api/configuration').then(async (response) => {
    if (!response.ok) throw new Error('could not read the chat configuration');
    return (await response.json()).llmReady;
  })`);
  assert.equal(modelReady, false, 'Expected no chat model configured.');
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
  } finally {
    clearTimeout(watchdog);
  }
}
