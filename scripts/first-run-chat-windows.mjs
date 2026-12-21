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
// The first run downloads a 3.0 GB runtime before the chat is usable, so the walk has to be willing
// To wait for it: 219 to 269 seconds measured on GitHub's Windows runners. Fifteen minutes is
// Generous for 3 GB and still bounded.
const walkDeadlineMs = Number(process.env.FIRST_RUN_RUNTIME_DEADLINE_MS ?? 900_000);
const totalBudgetMs = Number(process.env.FIRST_RUN_TOTAL_BUDGET_MS ?? 1_200_000);
let watchdog;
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
  clearTimeout(watchdog);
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

// The app's own log is evidence, not a signal: the check cannot rely on a path that may differ per
// Runner, and waiting on one is what left run 50693366874 in a step for 34 minutes. The walk waits
// For the composer instead, and the log's last lines are printed with any failure.
function appLogTail(lines = 5) {
  try {
    return readFileSync(runtimeLog, 'utf8').trim().split('\n').slice(-lines).join(' | ');
  } catch {
    return 'no log file';
  }
}

// Nothing in this check may outlive its budget: a watchdog fails it with the app's own last lines,
// So a hung socket or a page that never settles ends the step instead of the runner's timeout.
watchdog = setTimeout(() => {
  fail(`the check ran past its ${Math.round(totalBudgetMs / 1000)}s budget: ${appLogTail()}`);
}, totalBudgetMs);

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
  await browser.walkSteps({
    until: () => browser.composer().then(Boolean),
    timeoutMs: walkDeadlineMs,
  });
  if (!(await browser.composer()))
    fail(`the composer never appeared, so no message could be sent; app log: ${appLogTail()}`);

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
