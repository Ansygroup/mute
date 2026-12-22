#!/usr/bin/env node
// Does the installed Windows app answer a message, on the machine it was installed on?
//
// The Linux check drives a browser against the dev server, where the access value is printed in the
// Url. A packaged app never writes that value anywhere: desktop/main/main.mjs:3202 keeps it in
// Memory and hands it to the engine as MUTE_DESKTOP_AUTH_TOKEN. So the only honest way to prove the
// Installed app can answer is to drive its own window, which is what this does: it attaches to the
// Debugging port the app was started with and types into the composer the person would use.
//
// It proves the window, the engine behind it, the runtime download and one reply, together. It
// Proves nothing about a real provider's answer quality.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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
// Measured 2026-12-21 on GitHub's Windows runner: 215.4 seconds to prepare the runtime. Ten minutes
// Is double that and still bounded.
const prepareDeadlineMs = Number(process.env.FIRST_RUN_PREPARE_DEADLINE_MS ?? 600_000);
const totalBudgetMs = Number(process.env.FIRST_RUN_TOTAL_BUDGET_MS ?? 1_200_000);
let watchdog;
const appDataRoot = path.join(
  process.env.APPDATA ?? path.join(process.env.USERPROFILE ?? '', 'AppData/Roaming'),
  'Mute',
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
// A failure is the one line the run exists to produce, so it is printed whole. `say` cuts at 400
// Characters, and every failure this check reported was cut there: run 50929112368 lost the
// "Regions:" and "Tail:" dump that was added to name the page, so the log looked like a check
// That never asked the page what it was.
const failLine = (line) => console.log(redact(line));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const app = spawn(application, [`--remote-debugging-port=${port}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
// Which process is running, from where, and which driver bytes it loaded. Run 50929112368 printed
// A driver commit that matched the tag while its failure carried none of that driver's words, and
// The answer was the line printer, not the file: the failure is printed whole now, and this line
// Says what the process is before it does anything.
const driverUrl = new URL('./lib/browser-driver.mjs', import.meta.url);
const driverSha = createHash('sha256').update(readFileSync(driverUrl)).digest('hex').slice(0, 16);
say(`harness cwd ${process.cwd()}`);
say(`harness argv ${process.argv.join(' ')}`);
say(`harness file ${import.meta.url}`);
say(`driver file ${driverUrl.pathname} sha256 ${driverSha}`);
let exited;
app.on('exit', (code, signal) => (exited = { code, signal }));
const stderr = [];
app.stderr.on('data', (chunk) => {
  if (stderr.length < 200) stderr.push(String(chunk));
});

function fail(reason) {
  failLine(`failed: ${reason}`);
  clearTimeout(watchdog);
  // A failed run has to leave its own reason in the folder the artifact takes, not only in a job
  // Log that needs admin rights to download. Every earlier failure lived in the log and nowhere else.
  try {
    writeFileSync(path.join(outDir, 'failure.txt'), `${reason}\n`);
  } catch {
    // The folder may be unwritable; the line above still reached the job log.
  }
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

// Every line the app logged, joined. The app picks its own profile directory, so reading one fixed
// Path reported "no log file" while the engine's lines sat elsewhere; this reads every .log under
// The app data folder instead, whatever path the app chose.
function appLogText(limitBytes = 4_000_000) {
  const files = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.name.endsWith('.log')) files.push(full);
    }
  };
  walk(appDataRoot, 0);
  let text = '';
  for (const file of files) {
    try {
      if (statSync(file).size > limitBytes) continue;
      text += readFileSync(file, 'utf8');
    } catch {
      // A log that vanishes between the listing and the read is not evidence of anything.
    }
  }
  return text;
}

function appLogTail(lines = 5) {
  const text = appLogText();
  if (!text.trim()) return 'no log file';
  return text.trim().split('\n').slice(-lines).join(' | ');
}

const runtimePrepared = /Local runtime prepared\./;
const runtimeFailed = /Local runtime failed\..*|Mute needs .*runtime.*/i;

// The window's composer exists long before the engine behind it is ready: run 50701808316 typed a
// Message at 00:37:05 while the app logged "Local runtime prepared. ms=215380" at 00:40:25, so the
// Reply clock, five minutes from send, expired with 100 seconds of runtime life behind it. The
// Message is typed only after the app's own log says the runtime is prepared, and this wait is
// Bounded by its own deadline and says why when it gives up.
async function waitForRuntimePrepared() {
  const started = Date.now();
  let reported = 0;
  for (;;) {
    if (exited) return { ready: false, why: `the app exited with code ${exited.code}` };
    const log = appLogText();
    if (runtimePrepared.test(log)) return { ready: true };
    const failure = runtimeFailed.exec(log);
    if (failure) return { ready: false, why: failure[0] };
    if (Date.now() - started >= prepareDeadlineMs)
      return {
        ready: false,
        why: `the app never logged "Local runtime prepared." within ${prepareDeadlineMs}ms`,
      };
    if (Date.now() - reported > 15_000) {
      reported = Date.now();
      say(
        `waiting for the runtime: ${Math.round((Date.now() - started) / 1000)}s of ${Math.round(
          prepareDeadlineMs / 1000,
        )}s${runtimeBytes ? `, the pack is ${runtimeBytes} bytes` : ''}`,
      );
      const last = log.trim().split('\n').at(-1) ?? '';
      if (last) say(`app log: ${last.slice(0, 200)}`);
    }
    await wait(2000);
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

// The page is replaced when the runtime finishes, so attaching before then takes a session that
// Dies with the page it was opened on. Wait for the app's own word first, then attach.
const runtime = await waitForRuntimePrepared();
if (!runtime.ready) fail(`${runtime.why}; app log: ${appLogTail()}`);
say('the app says its runtime is prepared, so its window can be walked');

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

  // The first run, end to end, in one pass. #1039 made a key the only road that carries a turn, and
  // A key alone does not choose a model, so the walk is: the chat's key screen, Settings > Models,
  // The provider, the key, the model, and back to the chat. Every step is named, so a failure says
  // Which screen a person would have been on and what the app showed there.
  const key = (process.env.MUTE_VERIFY_KEY ?? '').trim();
  if (!key)
    fail(
      'no key was given to this check, so a fresh install cannot answer: set MUTE_VERIFY_KEY, which release-verify takes from secrets.GOOGLE_AI_STUDIO_API_KEY',
    );
  const origin = await browser.evaluate('location.origin');
  // The first 300 characters of the settings page are its sidebar and General, so a failure on
  // Another section printed everything except the section it was on: run 50956926157 reported the
  // Sidebar and General for a step that was on Models. The models section is named when there is one.
  const onScreen = async () => {
    const shape = await browser
      .evaluate(
        `(() => {
        const section = document.querySelector('section[aria-labelledby$="-models"]');
        const text = document.body ? document.body.innerText.replace(/\\s+/g, ' ').trim() : '';
        return {
          page: text.slice(0, 300),
          models: section ? section.innerText.replace(/\\s+/g, ' ').slice(0, 500) : '',
        };
      })()`,
      )
      .catch(() => ({ page: '', models: '' }));
    const page = shape.page || 'nothing';
    return shape.models ? `${page} | Models section: ${shape.models}` : page;
  };
  const step = async (name, run) => {
    try {
      return await run();
    } catch (error) {
      fail(`first run, step "${name}": ${error.message}; the page says: ${await onScreen()}`);
    }
  };

  // The screen is found by the control, not by its sentence: the copy on it changed once already and
  // The check then failed on wording rather than on behaviour. The test id is on the button that
  // Opens Settings > Models; the two labels stay as a fallback for a build that predates it.
  await step('the key screen opens Settings > Models', async () => {
    let openedFrom = '';
    try {
      await browser.clickSelector('[data-testid="model-setup-action"]');
      openedFrom = 'the model setup action';
    } catch {}
    for (const label of ['Add a key', 'Connect a key', 'Open Settings > Models']) {
      if (openedFrom) break;
      try {
        await browser.clickText(label);
        openedFrom = label;
        break;
      } catch {}
    }
    if (!openedFrom)
      throw new Error(
        'no control with data-testid="model-setup-action" and no control labelled "Add a key", "Connect a key" or "Open Settings > Models" on the screen',
      );
    say(`first run: opened Settings > Models from ${openedFrom}`);
  });

  await step('Settings > Models offers a connection', () =>
    browser.waitForText('Add connection', 'the models page opened'),
  );

  await step('the provider list offers Google Gemini', async () => {
    await browser.clickText('Add connection');
    await browser.waitForText('Google Gemini', 'the provider list opened');
  });

  await step('the key form takes the key', async () => {
    await browser.clickText('Google Gemini');
    await browser.fill('input[type="password"]', key);
    await browser.clickText('Connect');
  });

  await step('the app accepts the key', async () => {
    let closed = false;
    for (let attempt = 0; attempt < 120 && !closed; attempt++) {
      await wait(1000);
      closed = !(await browser.evaluate(
        `Boolean(document.querySelector('input[type="password"]'))`,
      ));
    }
    if (!closed) throw new Error('the key form never closed');
    say('first run: the app took the key');
  });

  await step('the app offers a model to choose', async () => {
    // Saving a key leaves the person on the settings page, and the models section is reached the way
    // A person reaches it: the "Models" item in the sidebar, which is a button with its own class -
    // Pressing anything else labelled "Models" does nothing (run 50867912542 stayed on General).
    // What that section shows once a key is saved is the connection and the model in use, with the
    // Picker that changes it. "Add connection" belongs to the empty state before any key exists
    // (src/web/components/models.tsx:693 sits inside `{!connections.length && (` at line 670), so
    // Run 50894249798 waited 21s for a label this screen cannot show once a key is saved, and the
    // Check failed on a screen that was right.
    const pressed = await browser.evaluate(`(() => {
      const button = [...document.querySelectorAll('button.settings-nav-item')].find(
        (node) => (node.textContent || '').trim() === 'Models',
      );
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!pressed) throw new Error('the settings sidebar offered no Models item');
    // A Google key is never selected for the person: Google's free tier trains on what it receives,
    // So the app asks them to choose, with the warning on the choice (tests/accounts.test.ts asserts
    // That a Google key leaves the selection empty). What the app owes them is the step: the picker
    // In the section itself, labelled "Choose a model", which src/web/components/models.tsx renders
    // Beside the section heading so it is on screen after the panel closes.
    // Waiting for the words was wrong once: run 50956926157 waited for "Choose a model" and passed
    // On the chat page's "Choose a model to start chatting" behind the settings dialog, then found
    // No picker at all. This waits for the element and then says what the element is labelled.
    let trigger = '';
    for (let attempt = 0; attempt < 60 && !trigger; attempt++) {
      trigger = await browser.evaluate(`(() => {
        const node = document.querySelector('.model-picker-trigger');
        return node ? (node.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) : '';
      })()`);
      if (!trigger) await wait(500);
    }
    if (!trigger) throw new Error('the models section offered no model picker after the key');
    if (!/Choose a model/.test(trigger))
      throw new Error(`the models section's picker says "${trigger}" instead of "Choose a model"`);
    const opened = await browser.evaluate(`(() => {
      const node = document.querySelector('.model-picker-trigger');
      if (!node) return '';
      node.click();
      return (node.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    })()`);
    if (!opened) throw new Error('the models section offered no model picker after the key');
    let offered = 0;
    for (let attempt = 0; attempt < 40 && !offered; attempt++) {
      offered = await browser.evaluate(`document.querySelectorAll('button.model-option').length`);
      if (!offered) await wait(500);
    }
    if (!offered) throw new Error('the model picker offered no model to choose');
    let chosen = '';
    for (let attempt = 0; attempt < 30 && !chosen; attempt++) {
      chosen = await browser.evaluate(`(() => {
        const options = [...document.querySelectorAll('button.model-option')].filter(
          (node) => !/No model available/i.test(node.textContent || ''),
        );
        const hit = options.find((node) => /gemini/i.test(node.textContent || '')) ?? options[0];
        if (!hit) return '';
        const name = (hit.querySelector('.model-option-heading strong')?.textContent ?? '').trim();
        hit.click();
        return JSON.stringify({
          text: (hit.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
          name,
        });
      })()`);
      if (!chosen) await wait(1000);
    }
    if (!chosen) throw new Error('no model option was offered after the key');
    const picked = JSON.parse(chosen);
    say(`first run: the picker offered ${offered} models and the app took "${picked.text}"`);
    // A Google key's free tier trains on what it receives, so the app asks before it saves the
    // Choice: src/web/components/models.tsx renders the consent with "Enable anyway", and nothing is
    // Saved until that is pressed. Run 50972210022 stopped here and the section still said "no model
    // Yet". This check makes that decision for the synthetic install, which types one fixed
    // Sentence and nothing else, and it says in the log that it did.
    let consented = false;
    for (let attempt = 0; attempt < 40 && !consented; attempt++) {
      consented = await browser.evaluate(`(() => {
        const panel = document.querySelector('.model-consent');
        if (!panel) return false;
        const button = [...panel.querySelectorAll('button')].find(
          (node) => (node.textContent || '').trim() === 'Enable anyway',
        );
        if (!button) return false;
        button.click();
        return true;
      })()`);
      if (!consented) await wait(250);
    }
    if (consented) say('first run: the app asked about the free tier, and the check enabled it');
    // What a person sees afterwards is the section's own sentence naming the model in use. The
    // "Current model:" label belongs to the connection card inside a panel that is closed here, so
    // This reads the section itself: it has to name the chosen model and stop saying "no model yet".
    let inUse = '';
    for (let attempt = 0; attempt < 60 && !inUse; attempt++) {
      inUse = await browser.evaluate(`(() => {
        const section = document.querySelector('section[aria-labelledby$="-models"]');
        const text = section ? section.innerText.replace(/\\s+/g, ' ').trim() : '';
        const named = ${JSON.stringify(picked.name)} ? text.includes(${JSON.stringify(picked.name)}) : true;
        return named && !/no model yet/i.test(text) ? text.slice(0, 240) : '';
      })()`);
      if (!inUse) await wait(500);
    }
    if (!inUse)
      throw new Error(`the models section never named "${picked.name}" as the model in use`);
    say(`first run: the models section names the model in use: ${inUse}`);
    await wait(3000);
  });

  await step('the chat comes back ready to answer', async () => {
    await browser.navigate(`${origin}/`);
    let back = false;
    for (let attempt = 0; attempt < 60 && !back; attempt++) {
      back = Boolean(await browser.composer());
      if (!back) await wait(1000);
    }
    if (!back) throw new Error('the composer never came back after the key and model were chosen');
    const stillAsking = await browser.evaluate(
      `String(document.body.innerText || '').includes('needs a key before it can answer')`,
    );
    if (stillAsking) throw new Error('the chat still asks for a key with a key and a model chosen');
    say('first run: the chat is ready, with a key and a model');
  });

  const composer = await browser.typeMessage(prompt);
  await browser.submitMessage();
  say(`message typed into ${composer} and sent from the window`);

  // What the page itself holds is the evidence a person would give: their message, the answer, or
  // Nothing at all. Reading it after the send is how a send that reached no engine stops looking
  // Like a slow reply.
  const pageState = () =>
    browser
      .evaluate(
        `(() => ({
        user: document.querySelectorAll('.message-user').length,
        assistant: document.querySelectorAll('.message-assistant').length,
        text: String(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 400),
      }))()`,
      )
      .catch(() => ({}));

  const sent = await pageState();
  say(`the page holds ${sent.user ?? '?'} of its own messages after the send`);

  const started = Date.now();
  let reply = '';
  while (Date.now() - started < replyDeadlineMs && !reply) {
    await wait(2000);
    reply = await browser.evaluate(
      "(() => { const bubbles = [...document.querySelectorAll('.message-assistant')]; const last = bubbles.at(-1); return last ? last.innerText.trim() : ''; })()",
    );
  }
  writeFileSync(path.join(outDir, 'reply.txt'), reply);
  if (!reply) {
    const now = await pageState();
    fail(
      `no assistant reply appeared in the window within ${replyDeadlineMs}ms: the page holds ${
        now.user ?? '?'
      } of its own messages and ${now.assistant ?? '?'} answers, and says "${now.text ?? 'nothing'}"`,
    );
  }
  say(`reply: ${reply}`);
  // The app's own words for a turn that did not answer are not an answer. They live in
  // `src/shared/failure-text.ts`: the unanswered note, the busy line, the tool-rejection line and the
  // Connection line, and the page prints the last one under the reply. Run 50713587216 was called
  // Verified with "I couldn't finish this. Every provider Mute can use is busy this minute." because
  // The check only rejected a reply that started with error or failed.
  const failureText =
    /The reply failed and your message was not answered|Every provider Mute can use is busy|Change the model or check its connection|The model tried to use a tool this request does not offer|The connection Mute used is not set up correctly|Mute cannot reach its model/i;
  if (failureText.test(reply))
    fail(`the first reply was the app's own failure text, not an answer: ${reply.slice(0, 300)}`);
  if (/^\s*(error|failed|the reply failed)/i.test(reply))
    fail(`the first reply was a failure line: ${reply}`);
  say('first run verified: the installed app answered in its own window');
  await browser.close();
  // Run 50713587216 printed that line at 02:25:36Z and the job still ended at 02:41:35Z with "the
  // Check ran past its 1200s budget": closing the browser and asking the app to stop leaves the
  // Socket and the child process in the event loop, so a check that had its answer never exited and
  // The watchdog reported a reason that never happened.
  app.kill('SIGKILL');
  clearTimeout(watchdog);
  process.exit(0);
} catch (error) {
  // Close() returns nothing, so awaiting .catch on it threw over the error this catch exists to
  // Report: run 50681811542 printed a TypeError from this line and never the walk's own message.
  try {
    browser.close();
  } catch {}
  fail(error.message);
}
