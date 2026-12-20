#!/usr/bin/env node
// Does the installed Windows app answer a message, on the machine it was installed on?
//
// The Linux check drives a browser against the dev server, where the access value is printed in the
// Url. A packaged app never writes that value anywhere: desktop/main/main.mjs:3202 keeps it in
// Memory and hands it to the engine as NOD_DESKTOP_AUTH_TOKEN. So the only honest way to prove the
// Installed app can answer is to drive its own window, which is what this does: it attaches to the
// Debugging port the app was started with and types into the composer the person would use.
//
// It proves the window, the engine behind it, the runtime download and one reply, together. It
// Proves nothing about a real provider's answer quality.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openBrowser } from './lib/browser-driver.mjs';

const application = process.env.MUTE_APPLICATION;
const port = Number(process.env.MUTE_DEBUG_PORT ?? 9222);
const outDir = process.env.FIRST_RUN_OUT ?? path.join(process.env.TEMP ?? '/tmp', 'first-run-chat');
const prompt = process.env.FIRST_RUN_PROMPT ?? 'Say hello to prove the first run works.';
const replyDeadlineMs = Number(process.env.FIRST_RUN_REPLY_DEADLINE_MS ?? 300_000);
const startupDeadlineMs = Number(process.env.FIRST_RUN_STARTUP_DEADLINE_MS ?? 300_000);
// The first run downloads a 3.0 GB runtime before the setup page becomes the chat page, so the walk
// Has to wait for it: run 50685790023 attached while 134,438,454 of 3,006,341,754 bytes were on
// Disk, the setup page went away under the session, and the check reported "Session with given id
// Not found. (Runtime.evaluate)" instead of anything about the app. Fifteen minutes is generous for
// 3 GB and still bounded.
const runtimeDeadlineMs = Number(process.env.FIRST_RUN_RUNTIME_DEADLINE_MS ?? 900_000);
const runtimeLog = path.join(
  process.env.APPDATA ?? path.join(process.env.USERPROFILE ?? '', 'AppData/Roaming'),
  'Mute/profiles/local/logs/startup.log',
);
const runtimeBytes = Number(process.env.RUNTIME_BYTES ?? 0);

if (!application) {
  console.error('MUTE_APPLICATION is not set: this check drives an installed app, not a build.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
// This check never holds the access value: the packaged app keeps it in memory (main.mjs:3202), so
// There is nothing to redact here. A redactor built with an empty key redacts every line, which is
// How the first run of this script reported `fREDACTEDRREDACTED...` instead of its own message.
const redact = (value) => String(value);
const carries = () => false;
const say = (line) => console.log(redact(line).slice(0, 400));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const app = spawn(application, [`--remote-debugging-port=${port}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
let exited;
app.on('exit', (code, signal) => (exited = { code, signal }));
const stderr = [];
app.stderr.on('data', (chunk) => {
  if (stderr.length < 200) stderr.push(String(chunk));
});

function fail(reason) {
  say(`failed: ${reason}`);
  if (stderr.length) say(`app stderr: ${stderr.join('').slice(0, 800)}`);
  try {
    app.kill('SIGKILL');
  } catch {
    // The app may have exited already.
  }
  process.exit(1);
}

async function debuggingPortAnswers() {
  const started = Date.now();
  let attempt = 0;
  while (Date.now() - started < startupDeadlineMs) {
    if (exited) return false;
    attempt += 1;
    let state = 'refused';
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) {
        say(`the debugging port answered on ${port} after ${Date.now() - started}ms`);
        return true;
      }
      state = `answered ${response.status}`;
    } catch {
      // The port opens once the app has created its window, and stays refused until then.
    }
    if (attempt % 15 === 0)
      say(`attempt ${attempt}: port ${port} ${state} after ${Date.now() - started}ms`);
    await wait(1000);
  }
  say(`the port ${port} never answered in ${startupDeadlineMs}ms, so it is closed in this build`);
  return false;
}

// The app writes every step it takes to its own log. Waiting on that file is the only signal the
// Check has: the setup window shows a percentage, but the page behind it is replaced when the
// Runtime is ready, and attaching before then loses the session.
async function runtimeReady() {
  const started = Date.now();
  let reported = 0;
  while (Date.now() - started < runtimeDeadlineMs) {
    if (exited) return { ready: false, why: `the app exited with code ${exited.code}` };
    let log = '';
    try {
      log = readFileSync(runtimeLog, 'utf8');
    } catch {
      // The log appears once the app has started writing it.
    }
    if (/Local runtime prepared\./.test(log)) return { ready: true };
    const failure = /Local runtime failed\..*|Mute needs .*runtime.*/i.exec(log);
    if (failure) return { ready: false, why: failure[0] };
    if (Date.now() - reported > 15_000) {
      reported = Date.now();
      say(
        `waiting for the runtime: ${Math.round((Date.now() - started) / 1000)}s of ${Math.round(
          runtimeDeadlineMs / 1000,
        )}s${runtimeBytes ? `, the pack is ${runtimeBytes} bytes` : ''}`,
      );
      const last = log.trim().split('\n').at(-1) ?? '';
      if (last) say(`app log: ${last.slice(0, 200)}`);
    }
    await wait(2000);
  }
  return {
    ready: false,
    why: `the runtime was not ready within ${runtimeDeadlineMs}ms, so the chat could not be walked`,
  };
}

const runtime = await runtimeReady();
if (!runtime.ready) fail(runtime.why);
say('the runtime is ready, so the app window can be walked');
// The window is replaced once the runtime is ready, so give the page it lands on a moment before
// Attaching: a session taken during the swap is the one that dies with "Session with given id not
// Found".
await wait(3000);

if (!(await debuggingPortAnswers())) {
  fail(
    exited
      ? `the app exited with code ${exited.code} and signal ${exited.signal} before opening a debugging port on ${port}`
      : `the app ran for ${startupDeadlineMs}ms without opening a debugging port on ${port}, so its window cannot be driven`,
  );
}
say(`the debugging port answered on ${port}`);

let browser;
try {
  browser = await openBrowser({ attachTo: port, outDir, redact, carries });
} catch (error) {
  fail(error.message);
}

try {
  // A fresh install opens onboarding before the thread, so the walk presses onward until the
  // Composer is on screen: the same journey the Linux check walks, on the app's own window.
  await browser.walkSteps({ until: () => browser.composer().then(Boolean), timeoutMs: 120_000 });
  if (!(await browser.composer())) fail('the composer never appeared, so no message could be sent');

  await browser.typeMessage(prompt);
  await browser.submitMessage();
  say('message sent from the window');

  const started = Date.now();
  let reply = '';
  while (Date.now() - started < replyDeadlineMs && !reply) {
    await wait(2000);
    reply = await browser.evaluate(
      "(() => { const bubbles = [...document.querySelectorAll('.message-assistant')]; const last = bubbles.at(-1); return last ? last.innerText.trim() : ''; })()",
    );
  }
  writeFileSync(path.join(outDir, 'reply.txt'), reply);
  if (!reply) fail(`no assistant reply appeared in the window within ${replyDeadlineMs}ms`);
  say(`reply: ${reply}`);
  if (/^\s*(error|failed|the reply failed)/i.test(reply))
    fail(`the first reply was a failure line: ${reply}`);
  say('first run verified: the installed app answered in its own window');
  await browser.close();
  app.kill();
} catch (error) {
  // Close() returns nothing, so awaiting .catch on it threw over the error this catch exists to
  // Report: run 50681811542 printed a TypeError from this line and never the walk's own message.
  try {
    browser.close();
  } catch {}
  fail(error.message);
}
