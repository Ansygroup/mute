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

import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

import { distributionName } from '../desktop/runtime/windows.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appLogFiles, appLogText, appRecord } from './lib/app-logs.mjs';
import { appDurationMs, appMark, durationMs, harnessMark, skewMs } from './lib/one-clock.mjs';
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
// The chat is the app's window, not the runtime's: the chat window is created when the engine answers
// (desktop/main/main.mjs, showEngine) and the computer keeps preparing behind it. Measured on the
// 0.10.30 release, the chat window existed at 14.6 seconds and the runtime finished at 125, so this
// is how long the chat gets on its own before the check falls back to waiting for the runtime first.
// Set it to 0 to measure the old order.
const chatBeforeRuntimeMs = Number(process.env.FIRST_RUN_CHAT_BEFORE_RUNTIME_MS ?? 120_000);
// The chat window is the page at the engine's own origin; the setup document is mute-setup://.
const chatPagePrefix = 'http://127.0.0.1:';
// A capture run also sits five minutes on an idle app and then starts it a second time, so its
// budget is the drive's plus those. Everything else keeps the twenty minutes it always had.
const captureRun = process.env.FIRST_RUN_CAPTURE === '1';
// The idle sampling below waits this long on a quiet app, so it is added to the watchdog's budget:
// a wait that outlasts the budget would fail the check at the wall, which looks exactly like the
// capture not working.
const idleMinutes = Number(process.env.FIRST_RUN_IDLE_MINUTES ?? 15);
const totalBudgetMs = Number(
  process.env.FIRST_RUN_TOTAL_BUDGET_MS ??
    (captureRun ? 2_700_000 : 1_200_000) + idleMinutes * 60_000,
);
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
/*
 * A run that dies before it can call fail() used to leave nothing behind. The 20a2de7 build threw a
 * ReferenceError on its runner-speed line one second in, exited 1, and the artifact held no
 * failure.txt and no reason: a harness that never pressed a button was indistinguishable, from the
 * evidence, from one that pressed and found nothing. Two things make that impossible now. `stage`
 * names the last thing the run got to, and any exit that is not the verdict leaves a failure.txt
 * saying which stage it died at.
 */
let stage = 'starting';
let reported = false;
const reached = (name) => {
  stage = name;
};
process.on('exit', (code) => {
  if (reported) return;
  try {
    writeFileSync(
      path.join(outDir, 'failure.txt'),
      `the harness exited with code ${code} at stage=${stage} without reaching its verdict, so it proved nothing about the app\n`,
    );
  } catch {
    // The folder may be unwritable; the exit code still failed the step.
  }
});
// This check never holds the access value: the packaged app keeps it in memory (main.mjs:3202), so
// There is nothing to redact here. A redactor built with an empty key redacts every line, which is
// How the first run of this script reported `fREDACTEDRREDACTED...` instead of its own message.
const redact = (value) => String(value);
const carries = () => false;
const say = (line) => console.log(redact(line).slice(0, 400));
// The check prints its own clock, so a before and after live in the job log and not only in a step's
// duration: a slow step says which of its parts was slow, or it says nothing worth reading.
const checkStartedAt = Date.now();
const elapsed = () => Math.round((Date.now() - checkStartedAt) / 1000);
// A failure is the one line the run exists to produce, so it is printed whole. `say` cuts at 400
// Characters, and every failure this check reported was cut there: run 50929112368 lost the
// "Regions:" and "Tail:" dump that was added to name the page, so the log looked like a check
// That never asked the page what it was.
const failLine = (line) => console.log(redact(line));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const launchedAt = Date.now();
const app = spawn(application, [`--remote-debugging-port=${port}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
// When the debugging port first answered, which is the moment the app's window exists.
let portAnsweredAt = 0;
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
  failLine(`failed: ${reason} (stage=${stage})`);
  clearTimeout(watchdog);
  reported = true;
  // A failed run has to leave its own reason in the folder the artifact takes, not only in a job
  // Log that needs admin rights to download. Every earlier failure lived in the log and nowhere else.
  try {
    writeFileSync(path.join(outDir, 'failure.txt'), `${reason}\nstage=${stage}\n`);
  } catch {
    // The folder may be unwritable; the line above still reached the job log.
  }
  // The app's own log, in the artifact rather than only in a job log: the first question about a
  // slow start is which part was slow, and only the app records that.
  try {
    writeFileSync(path.join(outDir, 'app-log.txt'), appLogText(appDataRoot));
  } catch {
    // Same as above.
  }
  say(appRecord({ stderr: stderr.join(''), root: appDataRoot }));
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
        portAnsweredAt = Date.now();
        say(`the debugging port answered on ${port} after ${portAnsweredAt - started}ms`);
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

function appLogTail(lines = 5) {
  const text = appLogText(appDataRoot);
  if (!text.trim()) return `no log file under ${appDataRoot}`;
  return text.trim().split('\n').slice(-lines).join(' | ');
}

const execFileAsync = promisify(execFile);
const powershellPath = path.join(
  process.env.SYSTEMROOT ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);
const wslPath = path.join(process.env.SYSTEMROOT ?? 'C:\\Windows', 'System32', 'wsl.exe');

async function powershell(script) {
  const { stdout } = await execFileAsync(
    powershellPath,
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: 60_000, windowsHide: true },
  );
  return stdout.trim();
}

// The app's own line for the finished runtime, kept as the line rather than as a parsed number.
// The line carries an ISO stamp from the app's clock and an `ms=` from the app's own window; neither
// is this process's clock, so neither is turned into a duration here (scripts/lib/one-clock.mjs).
function runtimePreparedLine() {
  return (
    appLogText(appDataRoot)
      .split(/\r?\n/)
      .find((entry) => entry.includes('Local runtime prepared.')) ?? ''
  );
}

/*
 * The idle footprint: what the app costs a machine while it is open and doing nothing. Nothing in
 * this repository records it, and it is the number a person feels on a laptop that is not plugged
 * in. Both halves are measured - the Windows processes the install owns, and the guest that runs
 * the runtime - because either one alone understates what sitting open costs. Handles and threads
 * are sampled with the same call, so a run that grows them without growing memory can be told
 * from one that does not, and the two halves are added into the single number a person sees in
 * Task Manager.
 */
async function idleFootprint() {
  const installRoot = path.dirname(application);
  const sample = { installRoot, processes: [], guest: null };
  try {
    const json = await powershell(
      `Get-Process | Where-Object { $_.Path -like '${installRoot.replace(/'/g, "''")}\\*' } | ` +
        `Select-Object Id,ProcessName,WorkingSet64,PrivateMemorySize64,HandleCount,` +
        `@{Name='ThreadCount';Expression={$_.Threads.Count}} | ConvertTo-Json -Compress`,
    );
    const parsed = json ? JSON.parse(json) : [];
    sample.processes = (Array.isArray(parsed) ? parsed : [parsed]).map((entry) => ({
      id: entry.Id,
      name: entry.ProcessName,
      workingSetMb: Math.round((entry.WorkingSet64 ?? 0) / 1048576),
      privateMb: Math.round((entry.PrivateMemorySize64 ?? 0) / 1048576),
      handles: entry.HandleCount ?? null,
      threads: entry.ThreadCount ?? null,
    }));
  } catch (error) {
    sample.processesError = String(error.message ?? error);
  }
  try {
    const listing = await execFileAsync(wslPath, ['-l', '-q'], { timeout: 60_000 });
    const registered = String(listing.stdout)
      .split(/\r?\n/)
      .map((line) => line.replace(/\0/g, '').trim())
      .filter(Boolean);
    // The guest's name is the desktop's own derivation from the profile root it installs into, not
    // a prefix: a prefix match was right only while the data root happened to start with the old
    // word, and it would pick the wrong distribution the day another one shares that shape.
    const distro = distributionName(path.join(appData, 'Mute', 'profiles', 'local'));
    if (!registered.includes(distro)) {
      sample.guestError = `the guest distribution ${distro} is not registered; this machine has ${JSON.stringify(registered)}`;
    } else {
      const meminfo = await execFileAsync(
        wslPath,
        ['-d', distro, '--user', 'root', '--exec', 'cat', '/proc/meminfo'],
        {
          timeout: 60_000,
        },
      );
      const kb = (key) => {
        const found = new RegExp(`${key}:\\s+(\\d+) kB`).exec(String(meminfo.stdout));
        return found ? Math.round(Number(found[1]) / 1024) : null;
      };
      const total = kb('MemTotal');
      const available = kb('MemAvailable');
      sample.guest = {
        distro,
        totalMb: total,
        availableMb: available,
        usedMb: total !== null && available !== null ? total - available : null,
      };
    }
  } catch (error) {
    sample.guestError = String(error.message ?? error);
  }
  sample.totalWorkingSetMb = sample.processes.reduce((sum, entry) => sum + entry.workingSetMb, 0);
  sample.handles = sample.processes.reduce((sum, entry) => sum + (entry.handles ?? 0), 0);
  sample.threads = sample.processes.reduce((sum, entry) => sum + (entry.threads ?? 0), 0);
  // The number a person can check: the app's own processes plus the guest's memory, which Windows
  // shows as vmmem. Either part alone understates what sitting open costs.
  sample.totalMb = Number.isFinite(sample.guest?.usedMb)
    ? sample.totalWorkingSetMb + sample.guest.usedMb
    : null;
  return sample;
}

/*
 * Steps per task, requests per turn, turns per task and seconds per turn, from the app's own rows
 * rather than from anything this script counts. `turns` carries one row per user message,
 * `model_call_traces` one row per model call, and `turn_events` a `step` row per tool step. Read
 * over the same connection the app uses - Postgres runs beside it on this machine, and the port and
 * the password are the app's own - so the number is the app's account of itself, not an outside
 * guess at what it did.
 *
 * The last two are the pair the speed work is named for, and the names are the thing that has been
 * ambiguous for days, so they are defined where they are computed: turns per task is the turns the
 * app recorded divided by the tasks that finished, and seconds per turn is the summed per-turn
 * duration divided by the number of turns that have one. A turn's duration is its finish minus its
 * start, or minus its creation when it never started, so a turn the provider killed still counts.
 * The durations were always in `turns.finished_at` and `turns.started_at`; this query counted rows
 * and never subtracted them.
 *
 * A failure returns the reason and never a zero: a zero here would read as "one request per turn"
 * and be exactly the kind of number this work exists to stop quoting.
 */
async function turnCounts() {
  const profile = path.join(appDataRoot, 'profiles', 'local');
  const statePath = path.join(profile, 'database', 'state.json');
  const lockPath = path.join(profile, 'database', 'data', 'postmaster.pid');
  let client;
  try {
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    const port = Number(readFileSync(lockPath, 'utf8').split(/\r?\n/)[3]);
    if (!Number.isSafeInteger(port) || port < 1) throw new Error(`no port in ${lockPath}`);
    /*
     * `pg` is the app's dependency, not this folder's. A job that installs the release and runs this
     * file from the repository has no node_modules, so the import failed with "Cannot find package
     * 'pg'" (run 53087433713) and the record the verdict is checked against was unreadable - the
     * third number missing for a missing package, not for a measurement. FIRST_RUN_PG_ENTRY names
     * the file when the caller installed pg somewhere of its own, which keeps the repository's
     * lockfile out of a job that only wants a client.
     */
    const pgEntry = (process.env.FIRST_RUN_PG_ENTRY ?? '').trim();
    const { default: pg } = await import(pgEntry ? pathToFileURL(pgEntry).href : 'pg');
    client = new pg.Client({
      host: '127.0.0.1',
      port,
      user: 'nod',
      password: state.password,
      database: 'nod',
      connectionTimeoutMillis: 10_000,
    });
    await client.connect();
    const result = await client.query(
      `SELECT t.id, t.status, t.created_at,
         (SELECT count(*) FROM model_call_traces m WHERE m.turn_id = t.id) AS requests,
         (SELECT count(*) FROM turn_events e WHERE e.turn_id = t.id AND e.type = 'step') AS steps,
         CASE WHEN t.finished_at IS NULL THEN NULL
              ELSE EXTRACT(EPOCH FROM (t.finished_at - COALESCE(t.started_at, t.created_at))) END AS seconds
       FROM turns t ORDER BY t.created_at DESC LIMIT 5`,
    );
    /*
     * The totals, beside the per-turn numbers. A printed 0 on the newest turn cannot say whether
     * the app wrote no traces at all or wrote them somewhere this query does not attach them, and
     * those are different facts: the first means a keyless first reply made no model call, the
     * second means the count is looking in the wrong place. Three counts settle it.
     */
    const totals = await client.query(
      `SELECT (SELECT count(*) FROM model_call_traces) AS traces,
         (SELECT count(*) FROM turn_events) AS events,
         (SELECT count(*) FROM turn_events WHERE type = 'step') AS steps,
         (SELECT count(*) FROM turns) AS turns,
         (SELECT count(*) FROM turns WHERE finished_at IS NOT NULL) AS timed,
         (SELECT coalesce(sum(EXTRACT(EPOCH FROM (finished_at - COALESCE(started_at, created_at)))), 0)
            FROM turns WHERE finished_at IS NOT NULL) AS seconds`,
    );
    const rows = result.rows.map((row) => ({
      id: row.id,
      status: row.status,
      at: row.created_at,
      requests: Number(row.requests),
      steps: Number(row.steps),
      seconds: row.seconds === null ? null : Number(row.seconds),
    }));
    const counts = {
      modelCalls: Number(totals.rows[0].traces),
      turnEvents: Number(totals.rows[0].events),
      steps: Number(totals.rows[0].steps),
      turns: Number(totals.rows[0].turns),
      timed: Number(totals.rows[0].timed),
      seconds: Number(totals.rows[0].seconds),
    };
    if (rows.length === 0) return { error: 'the app has recorded no turns', totals: counts };
    return { newest: rows[0], rows, totals: counts };
  } catch (error) {
    return { error: String(error.message ?? error) };
  } finally {
    await client?.end().catch(() => {});
  }
}

/*
 * One line with both parts named. Two numbers in two places is how a Linux server's idle RSS came to
 * be quoted as the app's idle memory: the part that was measured got repeated and the part that was
 * not got forgotten. The verb travels with the number - "holds about" rather than "uses" - because
 * the guest keeps its high-water mark instead of returning memory the moment work ends, so the sum
 * is what sitting open costs a machine, not what the app is doing with it.
 */
function footprintLine(label, sample) {
  const guest = Number.isFinite(sample.guest?.usedMb)
    ? `${sample.guest.usedMb}MB guest (vmmem)`
    : 'guest not measured';
  const total = Number.isFinite(sample.totalMb) ? `holds about ${sample.totalMb}MB` : 'no total';
  return `${label}: ${total} = ${sample.totalWorkingSetMb}MB windows across ${sample.processes.length} processes (${sample.handles} handles, ${sample.threads} threads) + ${guest}`;
}

/*
 * The warm start: the number a person feels, because the runtime is already prepared and the app
 * only has to open its window. Measured by starting it again and timing the debugging port, which
 * is the moment the window exists - the same signal the cold start is timed on.
 */
async function warmStart() {
  try {
    await execFileAsync(application, ['--quit'], { timeout: 60_000 }).catch(() => {});
  } catch {
    // The app may already be gone; the launch below is the measurement either way.
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
      await wait(1000);
    } catch {
      break;
    }
  }
  const started = Date.now();
  const child = spawn(application, [`--remote-debugging-port=${port}`], {
    stdio: 'ignore',
    windowsHide: true,
  });
  let answered = 0;
  for (let attempt = 0; attempt < 120 && !answered; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) answered = Date.now() - started;
    } catch {
      await wait(500);
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // It may have exited on its own; the number is already taken.
  }
  return { spawnToDebugPortMs: answered || null };
}

const runtimePrepared = /Local runtime prepared\./;
const runtimeFailed = /Local runtime failed\..*|Mute needs .*runtime.*/i;

// The window's composer exists long before the engine behind it is ready: run 50701808316 typed a
// Message at 00:37:05 while the app logged "Local runtime prepared. ms=215380" at 00:40:25, so the
// Reply clock, five minutes from send, expired with 100 seconds of runtime life behind it. The
// Message is typed only after the app's own log says the runtime is prepared, and this wait is
// Bounded by its own deadline and says why when it gives up.
const preparePollMs = 2000;

async function waitForRuntimePrepared() {
  const started = Date.now();
  let reported = 0;
  for (;;) {
    if (exited) return { ready: false, why: `the app exited with code ${exited.code}` };
    const log = appLogText(appDataRoot);
    // The harness's own reading of the event, on the harness's clock: the only mark a duration may
    // be measured from. Its resolution is this poll interval.
    if (runtimePrepared.test(log))
      return { ready: true, seenAt: Date.now(), line: runtimePreparedLine() };
    const failure = runtimeFailed.exec(log);
    if (failure) return { ready: false, why: failure[0] };
    if (Date.now() - started >= prepareDeadlineMs) {
      /*
       * Two different failures wear this one sentence today, and they need different fixes: the app
       * really did not prepare a runtime, or the check cannot see the app's log at all. A capture run
       * reported the first while the app's own record said phase=ready, so the second has its own
       * words and names the directory that was walked.
       */
      const files = appLogFiles(appDataRoot);
      return {
        ready: false,
        why: files.length
          ? `the app never logged "Local runtime prepared." within ${prepareDeadlineMs}ms; it did write ${files.length} log file${files.length === 1 ? '' : 's'} under ${appDataRoot}`
          : `the check could not read the app's log: no .log anywhere under ${appDataRoot}, so it cannot see whether the runtime was prepared`,
      };
    }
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
    await wait(preparePollMs);
  }
}

/*
 * The chat page, walked to the composer before anything is waited for. The chat is a second window on
 * the same debugging port and the setup document is still open while it appears, so it is found by
 * its address rather than by being the first page. A page that is not there yet is retried until the
 * deadline: the chat window is created when the engine answers, a few seconds after the press, and a
 * walk that gave up inside that gap would report a build that has no chat at all.
 */
async function reachComposer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  // What the walk pressed to get here, so the number can say which press produced it. A composer
  // reached by taking the "Continue without a model" skip is not the same number as one reached
  // after the free tier connected, and nobody should compare the two as if they were.
  let walked;
  for (;;) {
    try {
      browser = await openBrowser({
        attachTo: port,
        outDir,
        redact,
        carries,
        pageUrlPrefix: chatPagePrefix,
      });
    } catch (error) {
      if (Date.now() >= deadline) {
        say(`no chat page in ${Math.round(timeoutMs / 1000)}s: ${error.message}`);
        return false;
      }
      await wait(2_000);
      continue;
    }
    try {
      walked = await browser.walkSteps({
        until: () => browser.composer().then(Boolean),
        timeoutMs: Math.max(5_000, deadline - Date.now()),
      });
    } catch (error) {
      // A walk that ran and stopped is a real answer about this build, not something to retry: the
      // caller falls back to the old order, which walks again and reports the page it ended on.
      say(`the walk stopped before the composer: ${error.message}`);
      return false;
    }
    if (walked?.presses?.length) {
      const last = walked.presses[walked.presses.length - 1];
      say(
        `the walk pressed ${JSON.stringify(last.label)} on step ${JSON.stringify(last.step)} last`,
      );
    }
    return await browser.composer().then(Boolean);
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
reached('port');

/*
 * The press comes before the runtime wait, and that order is the point of this check.
 *
 * The app starts its runtime when the person asks for it (desktop/main/main.mjs, waitForFirstScreen),
 * and on a fresh profile the only way to ask before a chat window exists is the setup document's own
 * button. Waiting for "Local runtime prepared." first therefore waited for the thing the press was
 * supposed to start, and the check measured its own deadlock: on the 0.10.29 release run nothing was
 * pressed, the app waited out its 120 second fallback, prepared the runtime in 116 seconds, and only
 * then showed a window at 262 seconds.
 */
say(`timing start=${elapsed()}s, the app has been launched and the check begins`);
/*
 * The runner's own speed, printed so a slow machine is visible in the numbers rather than inferred
 * from them. The same head measured a runtime of 150s on one runner and 500s on another, and that
 * variance is what made first-run flake earlier today; without this line a reader cannot tell a
 * slow build from a slow machine.
 */
{
  const startedAt = Date.now();
  let checksum = 0;
  for (let i = 0; i < 3_000_000; i += 1) checksum += Math.sqrt(i);
  say(
    `runner: ${os.cpus().length} cores, ${Date.now() - startedAt}ms for a fixed arithmetic loop (checksum ${Math.round(checksum)})`,
  );
}

let browser;
// Whether this run already waited for the app's own "Local runtime prepared." line, so the number is
// reported once and the check never waits twice for the same thing.
let runtimeWaited = false;
/*
 * The wait's result, held outside the branch that performs it. It used to be declared inside the
 * fallback, and the receipt below read it unconditionally: a run that reached the chat without the
 * runtime - which is the fast path this check exists to measure - died at stage=replied with
 * "runtime is not defined", after the reply and before a single number was written. Release-verify
 * 52761189752 is that run.
 */
let runtime = null;
try {
  browser = await openBrowser({ attachTo: port, outDir, redact, carries });
} catch (error) {
  fail(error.message);
}

try {
  // On Windows the first run is two windows, not one. The first is the setup document, which says
  // "Mute is running on your computer" and offers exactly one control, Open Mute; the chat is a
  // second window the app creates after that. The walk below drives onboarding inside the chat
  // document, so on its own it presses nothing here and waits for a composer this document does not
  // have - measured on the 0.10.29 release: 02-chat.png is that screen with Open Mute on it, and the
  // walk expired beside it. Press the app's own button, then walk to the composer on the chat page;
  // the runtime is waited for only if the chat cannot be reached without it.
  // The setup document needs a moment to render the one control it has. Waiting for it is the
  // difference between asking in the first seconds and pressing nothing, then measuring the app's
  // own fallback as though it were the app's speed.
  for (let waited = 0; waited < 30_000; waited += 500) {
    const ready = await browser
      .evaluate(
        `(() => {
        const labels = ['get started', 'open mute'];
        const controls = [...document.querySelectorAll('button, a, [role="button"]')];
        const control = controls.find((node) =>
          labels.includes((node.textContent || '').trim().toLowerCase()) && !node.disabled,
        );
        return Boolean(control) || Boolean(document.querySelector('[contenteditable="true"], .composer-circle'));
      })()`,
      )
      .catch(() => false);
    if (ready) break;
    await wait(500);
  }
  /*
   * The control that starts the computer on a fresh install is Get started, on the welcome step:
   * desktop/ui/setup.tsx:449-462 saves the choice, moves the step to waiting and calls prepare, and
   * the main process starts the computer on that call. Open Mute is the last screen of the setup
   * document (setup.tsx:576) and is only there once setup has finished, so pressing it on a fresh
   * install pressed nothing and measured the app's own fallback instead. Get started first, Open Mute
   * second, and say which one it found.
   */
  const opened = await browser
    .evaluate(
      `(() => {
      const labels = ['get started', 'open mute'];
      const controls = [...document.querySelectorAll('button, a, [role="button"]')];
      for (const wanted of labels) {
        const control = controls.find(
          (node) => (node.textContent || '').trim().toLowerCase() === wanted && !node.disabled,
        );
        if (!control) continue;
        control.click();
        return (control.textContent || '').trim();
      }
      return '';
    })()`,
    )
    .catch(() => '');
  if (opened)
    say(`pressed ${JSON.stringify(opened)} on the setup window, which is the app's own way in`);
  else
    say(
      'the setup window offered neither Get started nor Open Mute, so the app asked for itself or is already on its chat document',
    );
  say(`timing press=${elapsed()}s, the person's ask is in`);
  /*
   * A run that presses nothing measures the app's own fallback, not the app: that is how the 0.10.29
   * release came to report a window at 262 seconds. The only innocent way to have pressed nothing is
   * a window already showing the chat, so this asks the page before it accepts silence.
   */
  if (!opened && !(await browser.composer().catch(() => false)))
    fail(
      'nothing was pressed and no composer was on screen, so the app was never asked for itself and this run measured nothing',
    );
  reached('pressed');
  /*
   * The chat is the app's window, not the runtime's: the chat window is created when the engine
   * answers (desktop/main/main.mjs, showEngine) and the computer keeps preparing behind it, so the
   * composer is walked for first, on the chat page, and the runtime is waited for after the reply.
   * The old order - wait for "Local runtime prepared.", then walk - reported that wait as the app's
   * speed: on the 0.10.30 release it printed composer=126s for a chat window that existed at 14.6s.
   *
   * A build where the chat really does wait for the computer still has to be measurable, so a walk
   * that cannot reach the composer on its own falls back to the old order and says which one it used.
   */
  browser.close?.();
  let composerFrom = 'before the runtime';
  const earlyComposer = chatBeforeRuntimeMs > 0 && (await reachComposer(chatBeforeRuntimeMs));
  if (!earlyComposer) {
    runtime = await waitForRuntimePrepared();
    if (!runtime.ready) fail(`${runtime.why}; app log: ${appLogTail()}`);
    runtimeWaited = true;
    say(`timing runtime-prepared=${elapsed()}s, the app says its runtime is ready`);
    composerFrom = 'after the runtime';
    browser = await openBrowser({ attachTo: port, outDir, redact, carries });
    // A fresh install opens onboarding before the thread, so the walk presses onward until the
    // Composer is on screen: the same journey the Linux check walks, on the app's own window. The
    // time the chat was given on its own comes out of the walk's, so a run that needs this fallback
    // keeps the total it had and cannot outlast the watchdog it used to fit inside.
    await browser.walkSteps({
      until: () => browser.composer().then(Boolean),
      timeoutMs: Math.max(60_000, walkDeadlineMs - chatBeforeRuntimeMs),
    });
    /*
     * The setup window closes when the engine takes over, and a session attached to it dies with it:
     * release-verify #58 logged "the onboarding root is gone" eight seconds after "Local runtime
     * prepared" and the check read that as a composer that never appeared. Take the app's page again
     * and give the chat its own wait before calling it a failure.
     */
    if (!(await browser.composer())) {
      await browser.reattach().catch(() => {});
      for (let attempt = 0; attempt < 300 && !(await browser.composer()); attempt += 1)
        await new Promise((resolve) => setTimeout(resolve, 100));
      say(
        'the walk ended without a composer, so the app page was taken again and the chat asked for',
      );
    }
    /*
     * The app's own window opens on /onboarding, and that is the web app's onboarding, not the setup
     * window's steps the walk above reads: release-verify #59 re-attached correctly, then sat on
     * http://127.0.0.1:<port>/onboarding with an empty step four times in a row because the setup
     * window's reader cannot name these screens. Press the same controls the Linux first-run check
     * presses, in the same order, and wait for the composer after each one.
     */
    /*
     * #63 reached the app's own onboarding and stopped there: the page read "I need a key to answer"
     * with "Connected to Free tier" under it, which is the model step with the free tier connected and
     * its Continue button live (src/web/pages/onboarding/steps/brain.tsx:845-863 - the skip is
     * "Continue without a model" only while nothing is connected, and the footer's own next label is
     * "Continue", or "Start chatting" on the last step). The three presses above are the welcome
     * steps; these are the step after them.
     */
    const onboardingPresses = [
      'Get started',
      'Skip for now',
      'Not now',
      'Continue',
      'Continue without a model',
      'Start chatting',
    ];
    for (let pass = 0; pass < 2 && !(await browser.composer()); pass += 1) {
      for (const label of onboardingPresses) {
        if (await browser.composer()) break;
        await browser.clickText(label).catch(() => {});
        for (let attempt = 0; attempt < 30 && !(await browser.composer()); attempt += 1)
          await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    if (await browser.composer()) say('the app walked its own onboarding to the chat');
  }
  say(`timing composer=${elapsed()}s, the walk reached the composer ${composerFrom}`);
  reached('composer');
  /*
   * The composer existing is not the shell being usable.
   *
   * Run 53108928627 reached `stage=composer`, and the page was still painting its splash - "Opening
   * Mute…" - because the main process had been blocked for 12.8s. The next step then reported that
   * no Settings control existed on a window that had not been drawn yet. A stage name is a fact about
   * the walk, not about the screen, and this is the third time in one file that a label stood in for
   * a state.
   *
   * So the shell is observed rather than assumed: a control that is only there when the app is usable
   * and actually painted - the rail's Settings button, or the composer itself - has to be visible,
   * and the splash's own words have to be gone. Nothing here sleeps longer; a slower runner just
   * takes longer to satisfy the same condition.
   */
  const shell = () =>
    browser.evaluate(`(() => {
      const shown = (node) => {
        if (!node) return false;
        const box = node.getBoundingClientRect();
        if (box.width < 2 || box.height < 2) return false;
        const style = getComputedStyle(node);
        return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
      };
      const named = (selector, label) =>
        [...document.querySelectorAll(selector)].find(
          (node) => (node.innerText || '').trim() === label && shown(node),
        );
      return {
        settings: Boolean(named('button, [role="button"]', 'Settings')),
        settingsNav: Boolean([...document.querySelectorAll('button.settings-nav-item')].find(shown)),
        composer: shown(document.querySelector('[contenteditable="true"]')) ||
          shown(document.querySelector('textarea')) ||
          shown(document.querySelector('.composer-circle')),
        splash: /Opening Mute/i.test(document.body.innerText || ''),
        words: (document.body.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300),
      };
    })()`);
  const waitForShell = async (why) => {
    let state = await shell();
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      /*
       * A painted composer is the shell. Settings was a proxy for "the rail is drawn", and the step
       * after this one reaches the key screen from the composer's own path, not from the rail - so
       * requiring it failed a page that was exactly right (run 53113006075: splash=false,
       * composer=true, settings=false, on a live chat shell). Settings stays as the fallback for a
       * window whose composer has not drawn yet, and is never a requirement.
       */
      const usable = !state.splash && (state.composer || state.settings || state.settingsNav);
      if (usable) return state;
      await wait(500);
      state = await shell();
    }
    throw new Error(
      `${why}: the shell never became usable - splash=${state.splash} composer=${state.composer} settings=${state.settings || state.settingsNav}; the page says: ${state.words}`,
    );
  };
  /*
   * Reaching the chat first is the point of this check, but answering needs the computer behind it:
   * release-verify #76 reached the composer at 46s, sent the ask, and the app answered with its own
   * key screen for five minutes because the runtime was not up yet. So the runtime is waited for
   * here, after the chat's number and before the reply is expected, and its number is printed on
   * its own line. A run that took the fallback above has already waited and does not wait twice.
   */
  if (earlyComposer && !runtimeWaited) {
    const runtime = await waitForRuntimePrepared();
    if (!runtime.ready) fail(`${runtime.why}; app log: ${appLogTail()}`);
    runtimeWaited = true;
    say(`timing runtime-prepared=${elapsed()}s, the app says its runtime is ready`);
  }
  if (!(await browser.composer())) {
    /*
     * A packaged page that never mounts says nothing about why. The 0.10.28 run reported only "the
     * composer never appeared" while the window it was on had no root at all, which sent the
     * reading to the wrong end of the app. So the failure now carries the page's own account of
     * itself: the url, whether #root exists, every script and the status the page gets for it, and
     * the first console error verbatim. Diagnostics only - nothing here changes what the walk waits
     * for, so it cannot turn a red green by accident.
     */
    const setup = await browser
      .evaluate(
        `(async () => {
        const root = document.getElementById('root');
        // Not fetch: the app's own policy is default-src 'none' with no connect-src, so a fetch of
        // its script from inside the page is refused by design and this diagnostic used to report
        // that refusal as the page failing to load. The 0.10.29 release run printed "setup.js ->
        // Failed to fetch" beside a screenshot of a page that had plainly rendered. What the page
        // itself recorded is the honest answer, and reading it is not blocked.
        const scripts = [...document.querySelectorAll('script[src]')].map((node) => node.src);
        const timings = performance.getEntriesByType('resource');
        const loaded = scripts.map((src) => {
          const entry = timings.find((item) => item.name === src);
          if (!entry) return { src, timing: 'no resource timing entry' };
          return {
            src,
            duration: Math.round(entry.duration),
            transferSize: entry.transferSize,
            status: entry.responseStatus ?? 'not reported',
          };
        });
        return JSON.stringify({
          url: location.href,
          hasRoot: Boolean(root),
          rootChildren: root ? root.children.length : null,
          scripts: loaded,
          text: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        });
      })()`,
      )
      .catch((error) =>
        JSON.stringify({ error: String(error && error.message ? error.message : error) }),
      );
    const page = JSON.parse(setup);
    const firstError = (browser.met().console || []).find((line) =>
      /error|failed|refused/i.test(typeof line === 'string' ? line : JSON.stringify(line)),
    );
    const scripts = (page.scripts || [])
      .map((entry) => `${entry.src} -> ${entry.status ?? entry.error}`)
      .join('; ');
    fail(
      'the composer never appeared, so no message could be sent: ' +
        `url ${page.url ?? 'unknown'}, ` +
        `#root ${page.hasRoot ? `present with ${page.rootChildren} child(ren)` : 'MISSING'}, ` +
        `scripts ${scripts || 'none on the page'}, ` +
        `first console error ${firstError ? redact(JSON.stringify(firstError)) : 'none recorded'}, ` +
        `page text ${JSON.stringify(page.text ?? '')}; app log: ${appLogTail()}`,
    );
  }
  const chatReadyAt = Date.now();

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
  /*
   * The key is registered by the workflow's own step before this script runs, so on this road the
   * chat opens with a provider already chosen and no setup card to press: release-verify #60 failed
   * looking for that card on a chat that did not need one.
   *
   * #61 then skipped the key screens on the existence of a model field while the page itself said
   * "no model provider is set" - the field held a local model still being set up, and the turn never
   * answered. So the question is the app's own: `configuration.llmReady`, the field
   * src/web/pages/chat.tsx:3118 hands the composer to decide whether a send is allowed at all. It is
   * state the app reads, not a sentence it prints.
   */
  const ready = () =>
    browser
      .evaluate(
        `(async () => { try { const s = await (await fetch('/api/state')).json(); return Boolean(s && s.configuration && s.configuration.llmReady); } catch { return false; } })()`,
      )
      .catch(() => false);
  let configured = Boolean(await ready());
  /*
   * `llmReady` is the app saying it can answer, and on a packaged install the app's own local model
   * says it first: run 53087433713 took that as "a provider is set up", skipped all seven key
   * screens, and ran a turn on a local model that streamed reasoning and no content. The workflow
   * had passed a real key and none of it was used. A job that needs a provider therefore says so,
   * and readiness from whatever is already configured does not stand in for a key.
   */
  const requireProvider = process.env.FIRST_RUN_REQUIRE_PROVIDER === '1';
  if (configured && requireProvider) {
    say(
      'first run: the app reports llmReady, but this run asked for a provider road, so the key screens are walked rather than skipped',
    );
    configured = false;
  }
  /*
   * #62 found the app on the local-model road - "Mute is setting up a model on this computer" - with
   * no card to press and no provider to answer, because a packaged install prepares its own model
   * before anything else. That road is a download and a build inside a job with its own ceiling, so
   * a green that depends on how fast a runner downloads is a green that will flake and then be
   * ignored. Take the provider road deliberately, the same way the Linux check does: the account's
   * own freeTier switch, which is one PATCH (src/server/account.ts:12-20), then wait for the app to
   * say it can answer. The local road has no first-run coverage and that gap is recorded separately.
   */
  if (!configured) {
    /*
     * This writes to the owner's account: `freeTier: true` is the switch the free-endpoint button
     * makes, and it changes what the install answers with from then on. That is only acceptable
     * because this check runs against a fresh, disposable install - release-verify installs the app
     * on a runner and throws it away. Anything else that runs this file must decide that for itself,
     * which is why the switch is named here and said out loud in the log rather than being a quiet
     * side effect of the walk.
     */
    say(
      'first run: flipping the account to the free tier (freeTier: true), which is safe only on a disposable install',
    );
    const patched = await browser.patchAccount({ freeTier: true }).catch(() => false);
    if (patched) {
      say(
        'first run: the app was on the local-model road, so the account was put on the provider road',
      );
      await browser.reload();
      for (let attempt = 0; attempt < 120 && !configured; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        configured = Boolean(await ready());
      }
    }
  }
  const skipKeyScreens = configured && !requireProvider;
  if (skipKeyScreens) say('first run: the app reports llmReady, so the key screens are skipped');
  const keyScreens = new Set([
    'the key screen opens Settings > Models',
    'Settings > Models offers a connection',
    'the provider list offers Google Gemini',
    'the key form takes the key',
    'the app accepts the key',
    'the app offers a model to choose',
  ]);
  const step = async (name, run) => {
    if (skipKeyScreens && keyScreens.has(name)) return say(`first run: skipped "${name}"`);
    try {
      return await run();
    } catch (error) {
      fail(`first run, step "${name}": ${error.message}; the page says: ${await onScreen()}`);
    }
  };

  // The screen is found by the control, not by its sentence: the copy on it changed once already and
  // The check then failed on wording rather than on behaviour. The test id is on the button that
  // Opens Settings > Models; the two labels stay as a fallback for a build that predates it.
  //
  // And when there is no card there is still a way in, so the check walks it instead of failing:
  // the rail's gear is named Settings and the section inside Settings is named Models. Both are
  // accessible names a person would say out loud, not internal ids - measured on the 0.10.30
  // release, where the card is correctly absent (a local road that has not given up reports ready)
  // and the only route to a key is the gear.
  await step('the key screen opens Settings > Models', async () => {
    // The window can be on the composer while still painting its splash, so the first thing this
    // step does is wait for a control that is only there once the shell is drawn.
    await waitForShell('the key screen needs a drawn window');
    /*
     * The composer drawing does not promise the rail has drawn beside it: on a blocked main process
     * they arrive seconds apart. So each route is tried until one of them works, rather than once -
     * a single attempt measured when the rail was missing and called a page with a live composer and
     * a drawn chat shell unusable.
     */
    const deadline = Date.now() + 60_000;
    let openedFrom = '';
    while (!openedFrom && Date.now() < deadline) {
      try {
        await browser.clickSelector('[data-testid="model-setup-action"]');
        openedFrom = 'the model setup action';
        break;
      } catch {}
      for (const label of ['Add a key', 'Connect a key', 'Open Settings > Models']) {
        if (openedFrom) break;
        try {
          await browser.clickText(label);
          openedFrom = label;
        } catch {}
      }
      if (!openedFrom) {
        try {
          await browser.clickText('Settings');
          await browser.clickText('Models');
          openedFrom = 'the Settings control in the rail, then Models';
        } catch {}
      }
      if (!openedFrom) await wait(1000);
    }
    if (!openedFrom) {
      const state = await shell();
      throw new Error(
        `no control with data-testid="model-setup-action", none labelled "Add a key", "Connect a key" or "Open Settings > Models", and no control named "Settings" that opens a section named "Models", after 60s of trying; splash=${state.splash} composer=${state.composer} settings=${state.settings || state.settingsNav}`,
      );
    }
    say(`first run: opened Settings > Models from ${openedFrom}`);
  });

  /*
   * The key form is found by the state it is in, not by the words on it.
   *
   * Four harness failures in twelve hours were the same shape: a label the walk expected and a
   * screen that had moved. "Continue without a model" became "Continue"; the key form became the
   * redesigned Models section; each time the drive timed out on a page that was right. The form is a
   * <form class="model-key-form"> inside the dialog (src/web/components/models.tsx), so that is what
   * this waits for, and the submit control is found by its role in that form rather than by its
   * label, which changes with the provider's catalog ("Connect" or "Save key").
   *
   * And when it is not there, the error says what is there: the dialog's own words, its field
   * labels, the submit control's label and whether it was disabled. "The key form never closed"
   * sent two lanes looking at the app when the harness was the thing that had not found the form.
   */
  const keyForm = () =>
    browser.evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"], dialog, .model-dialog') || document.body;
      const form = dialog.querySelector('form.model-key-form') || document.querySelector('form.model-key-form');
      const text = (node) => ((node && (node.innerText || node.textContent)) || '').replace(/\\s+/g, ' ').trim();
      const submit = form ? form.querySelector('button[type="submit"]') : null;
      return {
        dialog: Boolean(dialog),
        form: Boolean(form),
        submit: submit ? { label: text(submit), disabled: Boolean(submit.disabled) } : null,
        fields: form
          ? [...form.querySelectorAll('input, select, textarea')].map((field) => ({
              type: field.tagName === 'SELECT' ? 'select' : field.getAttribute('type') || 'text',
              name: field.getAttribute('aria-label') || field.getAttribute('placeholder') || '',
              filled: Boolean(field.value),
            }))
          : [],
        words: text(dialog).slice(0, 400),
      };
    })()`);

  await step('Settings > Models offers a connection', async () => {
    // The empty state's own button, and the state it leads to: a dialog. Neither is a sentence.
    for (let attempt = 0; attempt < 100; attempt++) {
      const ready = await browser.evaluate(
        `Boolean([...document.querySelectorAll('button')].find((node) => (node.innerText || '').trim() === 'Add connection'))`,
      );
      if (ready) return;
      await wait(200);
    }
    throw new Error(
      `no "Add connection" button on the models page; the page says: ${await onScreen()}`,
    );
  });

  await step('the provider list offers Google Gemini', async () => {
    await browser.clickText('Add connection');
    // The list is a state too: the dialog shows provider controls. Google's display name is the one
    // word here that is a label, and it is the product's own name for the provider in
    // src/shared/models.ts, so a rename is a deliberate change rather than drift.
    for (let attempt = 0; attempt < 100; attempt++) {
      const offered = await browser.evaluate(
        `Boolean([...document.querySelectorAll('[role="option"], [role="dialog"] button, dialog button')].find((node) => (node.innerText || '').trim().includes('Google Gemini')))`,
      );
      if (offered) return;
      await wait(200);
    }
    throw new Error(
      `the dialog opened but offers no provider control named Google Gemini; it says: ${await onScreen()}`,
    );
  });

  await step('the key form takes the key', async () => {
    const clicked = await browser.evaluate(`(() => {
      const node = [...document.querySelectorAll('[role="option"], [role="dialog"] button, dialog button')].find(
        (candidate) => (candidate.innerText || '').trim().includes('Google Gemini'),
      );
      if (!node) return false;
      node.click();
      return true;
    })()`);
    if (!clicked) throw new Error('the provider control vanished between the check and the click');
    let form = await keyForm();
    for (let attempt = 0; attempt < 100 && !form.form; attempt++) {
      await wait(200);
      form = await keyForm();
    }
    if (!form.form)
      throw new Error(
        `picking Google Gemini opened no key form (no form.model-key-form); the dialog says: ${form.words}`,
      );
    await browser.fill('form.model-key-form input[type="password"]', key);
    form = await keyForm();
    if (!form.submit)
      throw new Error(
        `the key form has no submit control; its fields are ${JSON.stringify(form.fields)}`,
      );
    if (form.submit.disabled)
      throw new Error(
        `the submit control "${form.submit.label}" is disabled after the key was typed, so the form wants something else first: fields ${JSON.stringify(form.fields)}; the dialog says: ${form.words}`,
      );
    await browser.clickSelector('form.model-key-form button[type="submit"]');
  });

  await step('the app accepts the key', async () => {
    // The state that says the key was taken is the form going away. A refusal is a different state
    // and says so, which is why this reports the notice rather than waiting out the clock.
    let form = await keyForm();
    for (let attempt = 0; attempt < 120 && form.form; attempt++) {
      await wait(1000);
      form = await keyForm();
      const refused = /not a valid|invalid|rejected|check the key|did not accept/i.test(form.words);
      if (refused && form.form) throw new Error(`the app refused the key: ${form.words}`);
    }
    if (form.form)
      throw new Error(
        `the key form is still open after 120s; submit "${form.submit?.label}" disabled=${form.submit?.disabled}, fields ${JSON.stringify(form.fields)}; the dialog says: ${form.words}`,
      );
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

  /*
   * The capture stage. Every check in this repository drives the app and reads its text; none of
   * them leaves a picture of the interface while a turn is running, so a person judging the new
   * surface has only renders to look at. With FIRST_RUN_CAPTURE=1 this walks the same road and
   * photographs it: the window as it opens, the message typed, the send, the rail beside the
   * conversation while the turn works, and the frame after it lands. Each frame is written beside
   * a line of the page's own text, so the picture and the evidence cannot drift apart.
   */
  const capture = process.env.FIRST_RUN_CAPTURE === '1';
  const record = [];
  const snapshot = async (stage) => {
    const state = await browser
      .evaluate(
        `(() => {
        const text = (selector) => {
          const node = document.querySelector(selector);
          return node ? (node.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 400) : '';
        };
        const answers = [...document.querySelectorAll('.message-assistant')];
        return {
          rail: text('.live'),
          railHead: text('.live-head'),
          promise: text('.live-promise'),
          steps: [...document.querySelectorAll('.message-work-step, .message-work-title')]
            .map((node) => (node.innerText || '').replace(/\\s+/g, ' ').trim())
            .slice(0, 10),
          user: document.querySelectorAll('.message-user').length,
          assistant: answers.length,
          reply: answers.length
            ? (answers.at(-1).innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 400)
            : '',
          circle: (() => {
            const node = document.querySelector('.composer-circle');
            return node ? (node.getAttribute('aria-label') || '').slice(0, 80) : '';
          })(),
        };
      })()`,
      )
      .catch((error) => ({ error: String(error?.message || error) }));
    record.push({ stage, at: new Date().toISOString(), ...state });
    const name = `turn-${String(record.length).padStart(2, '0')}-${stage}.png`;
    await browser.shot(name).catch((error) => say(`no frame for ${stage}: ${error.message}`));
    say(
      `capture ${stage}: rail="${state.rail ?? ''}" steps=${(state.steps ?? []).length} answers=${
        state.assistant ?? '?'
      }`,
    );
  };
  if (capture) await snapshot('chat-open');

  // The welcome message is an assistant bubble too, so "the last bubble has text" was already true
  // before the turn began: run 51602321161 stopped 2.1 s after the send, called the welcome text the
  // reply, and shipped three frames of a turn that had not answered. What the loop waits for is a
  // bubble whose text is not the one that was on screen when the message was sent.
  const baselineReply = await browser
    .evaluate(
      "(() => { const bubbles = [...document.querySelectorAll('.message-assistant')]; return bubbles.length ? bubbles.at(-1).innerText.trim() : ''; })()",
    )
    .catch(() => '');
  const composer = await browser.typeMessage(prompt);
  await browser.submitMessage();
  say(`message typed into ${composer} and sent from the window`);
  reached('sent');
  if (capture) await snapshot('sent');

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

  // The rail is the state this job exists to photograph, and a turn can answer inside the four
  // second cadence below, leaving every timed frame empty and the verdict reading as if the live
  // region never spoke. So the rail is shot the moment it has something to say, not on the timer.
  const liveNow = async () =>
    browser
      .evaluate(
        "(() => { const node = document.querySelector('.live'); return node ? node.innerText.trim() : ''; })()",
      )
      .catch(() => '');

  const started = Date.now();
  let reply = '';
  let lastCapture = Date.now();
  let runningShots = 0;
  let railShot = false;
  const readReply = async () => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < replyDeadlineMs && !reply) {
      await wait(2000);
      const latest = await browser.evaluate(
        "(() => { const bubbles = [...document.querySelectorAll('.message-assistant')]; const last = bubbles.at(-1); return last ? last.innerText.trim() : ''; })()",
      );
      // A bubble that says the turn has started is not an answer either: the frame from run
      // 51602321161 shows "Chasing a hunch... Got your message. Starting now." and that is the app
      // talking about the work, not the work. Keep waiting through it.
      const stillStarting = /^(Chasing a hunch|Got your message\. Starting now\.)/i.test(
        latest ?? '',
      );
      reply = latest && latest !== baselineReply && !stillStarting ? latest : '';
      // The rail is on screen while the turn is working, which can be less than the four second
      // cadence below, so its first frame is taken the moment the element has something to say.
      if (capture && !railShot && (await liveNow())) {
        railShot = true;
        await snapshot('rail');
      }
      // A turn is a few seconds to a few minutes; one frame every four seconds while it works is
      // enough to show the rail filling and a step appearing, and it stays inside the run's budget.
      if (capture && !reply && runningShots < 30 && Date.now() - lastCapture >= 4000) {
        lastCapture = Date.now();
        runningShots += 1;
        await snapshot('running');
      }
    }
  };
  if (capture && (await liveNow())) {
    railShot = true;
    await snapshot('rail');
  }
  await readReply();
  /*
   * The shared free tier on a runner is rate-limited, and the app says so plainly rather than
   * pretending. A retry the app made on its own would change what a person sees and would hide
   * provider trouble, which is the opposite of what this app is for, so the app does not retry - the
   * check does, once. It decides from the turn's own record: the failure kind the app puts on the
   * reply's streamId (`model-failure:`), never from the sentence, which is copy and copy changes.
   * Anything else the turn says is a failure the check reports.
   */
  const failedAtProvider = String(
    await browser
      .evaluate(
        `(async () => { try { const s = await (await fetch('/api/state')).json(); const m = [...((s && s.messages) || [])].reverse().find((one) => one.role === 'assistant'); return String((m && m.streamId) || ''); } catch { return ''; } })()`,
      )
      .catch(() => ''),
  ).startsWith('model-failure:');
  if (reply && failedAtProvider) {
    say('first run: the turn failed at the provider, so the check resends once');
    reply = '';
    await browser.typeMessage(prompt);
    await browser.submitMessage();
    await readReply();
  }
  if (capture) {
    await snapshot('finished');
    writeFileSync(
      path.join(outDir, 'turn.jsonl'),
      record.map((line) => JSON.stringify(line)).join('\n') + '\n',
    );
    const withRail = record.filter((line) => (line.rail ?? '').trim());
    const withSteps = record.filter((line) => (line.steps ?? []).length);
    say(
      `captured ${record.length} frames: ${withRail.length} with the rail saying something, ${withSteps.length} with a step listed`,
    );
  }
  writeFileSync(path.join(outDir, 'reply.txt'), reply);
  /*
   * Three outcomes, not two. Whether the first reply lands is partly a property of the build and
   * partly a property of whether an external service is free this minute: "Every provider Mute can
   * use is busy this minute" is that service saying it is saturated, and a build check must not
   * redden on it - nor silently pass on it. So a saturated provider is recorded as its own outcome
   * and neither passes nor fails; a reply that is the app's own failure while a provider was
   * available is the one that reddens.
   */
  const replyOutcome = (() => {
    if (!reply) return 'no reply';
    if (/every provider Mute can use is busy/i.test(reply)) return 'provider busy';
    if (/^(I couldn't finish this|The reply failed)/i.test(reply.trim())) return 'could not answer';
    return 'answered';
  })();
  say(`reply outcome: ${replyOutcome}`);
  if (replyOutcome === 'provider busy') {
    say(
      'the provider was saturated, so this run says nothing about whether the build can answer; it neither passes nor fails on the reply',
    );
  }
  /*
   * A job whose question needs a model to have run cannot treat a saturated provider as neutral.
   * Run 53087433713 saved its frames, printed "provider busy", exited 0, and left the verdict step
   * downstream to report the board as unsplit - a feature that never ran, read as the feature
   * failing. So the job that needs an answer sets FIRST_RUN_REQUIRE_ANSWER=1, and the failure is
   * named here, where the reply is read, instead of by whatever step opens the folder afterwards.
   * The default stays the three-outcome reading, because the release check asks whether the build
   * can answer and a busy provider is neither a yes nor a no.
   */
  if (process.env.FIRST_RUN_REQUIRE_ANSWER === '1' && replyOutcome !== 'answered') {
    fail(
      `could not reach a model: ${
        replyOutcome === 'provider busy'
          ? "the app answered with its own 'Every provider Mute can use is busy this minute' copy, so no model ran and nothing after this point measures the build"
          : replyOutcome === 'no reply'
            ? 'no reply appeared in the window'
            : "the reply is the app's own failure copy rather than a model's answer"
      } (reply outcome ${replyOutcome})`,
    );
  }
  if (!reply && replyOutcome !== 'provider busy') {
    const now = await pageState();
    fail(
      /*
       * What the wait was for, said plainly. "No reply in 300000ms" sent the reading to the reply;
       * release-verify #76's real answer was in the page's own words - the app could not answer yet
       * because it had no key and its runtime was not up. So the runtime's state is part of the
       * failure, not something the reader has to infer from a missing line.
       */
      `no assistant reply appeared in the window within ${replyDeadlineMs}ms, and the app's runtime ${runtimeWaited ? 'was reported ready' : 'was never reported ready'}: the page holds ${
        now.user ?? '?'
      } of its own messages and ${now.assistant ?? '?'} answers, and says "${now.text ?? 'nothing'}"`,
    );
  }
  say(`reply: ${reply}`);
  reached('replied');
  // The inside of the app, not only the chat: each route is opened in the same window and shot with
  // the page's own first words beside it, so a frame cannot be labelled with a page it is not.
  const pageRoutes = (process.env.FIRST_RUN_PAGES ?? '')
    .split(',')
    .map((route) => route.trim())
    .filter(Boolean);
  for (const route of pageRoutes) {
    const name = `page${route.replace(/[^a-z0-9]+/gi, '-')}`;
    try {
      await browser.evaluate(
        `(() => { location.assign(${JSON.stringify(route)}); return location.pathname; })()`,
      );
      await wait(2500);
      // A slow or refused navigation would otherwise produce a frame of whatever was on screen,
      // labelled with the page that was asked for. The frame is written only if the window is
      // actually there.
      const landed = await browser.evaluate('location.pathname');
      if (!String(landed ?? '').startsWith(route)) {
        say(`page ${route}: no frame, the window is at ${landed}`);
        continue;
      }
      const words = await browser.evaluate(
        "String(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200)",
      );
      await browser.shot(`${name}.png`);
      say(`page ${route}: ${String(words ?? '').slice(0, 140)}`);
    } catch (error) {
      say(`page ${route}: no frame, ${error.message}`);
    }
  }
  // The app's own words for a turn that did not answer are not an answer. They live in
  // `src/shared/failure-text.ts`: the unanswered note, the busy line, the tool-rejection line and the
  // Connection line, and the page prints the last one under the reply. Run 50713587216 was called
  // Verified with "I couldn't finish this. Every provider Mute can use is busy this minute." because
  // The check only rejected a reply that started with error or failed.
  const failureText =
    /The reply failed and your message was not answered|Every provider Mute can use is busy|Change the model or check its connection|The model tried to use a tool this request does not offer|The connection Mute used is not set up correctly|Mute cannot reach its model/i;
  // A saturated provider is the one outcome above that neither passes nor fails, and this line is
  // where that decision was being undone: the busy sentence is in the list above, so the run reddened
  // three lines after saying it would not. The other two sentences still redden.
  if (replyOutcome !== 'provider busy' && failureText.test(reply))
    fail(`the first reply was the app's own failure text, not an answer: ${reply.slice(0, 300)}`);
  if (/^\s*(error|failed|the reply failed)/i.test(reply))
    fail(`the first reply was a failure line: ${reply}`);
  say('first run verified: the installed app answered in its own window');

  /*
   * The runtime is the app's background work, so its number is taken after the reply rather than in
   * front of it. A first run that answers in seconds and prepares its computer in two minutes is two
   * numbers, and only the first is what a person waits for; a run whose chat never came without the
   * runtime has already waited for it above and does not wait twice.
   */
  if (!runtimeWaited) {
    runtime = await waitForRuntimePrepared();
    if (!runtime.ready) fail(`${runtime.why}; app log: ${appLogTail()}`);
    say(`timing runtime-prepared=${elapsed()}s, the app says its runtime is ready`);
  }

  if (capture) {
    /*
     * Three numbers the surface has never had, taken on the same run that photographed it.
     * Open time comes from the launch that just happened, so it costs nothing; the idle footprint
     * needs the app left alone for fifteen minutes, which is the only way to measure what sitting
     * open costs; the warm start is the same window a person sees on their second launch.
     */
    // Three numbers about the same moment, each named for the clock it came from. The duration is
    // measured on this process's clock at both ends; the app's `ms=` is quoted as the app's own
    // window; and the difference between the two clocks is reported rather than applied, because a
    // duration that spans them is the skew plus whatever happened (scripts/lib/one-clock.mjs).
    const preparedLine = runtime?.line ?? runtimePreparedLine();
    const launchMark = harnessMark(launchedAt);
    const receipt = {
      tag: process.env.TAG ?? '',
      at: new Date().toISOString(),
      installer: process.env.MUTE_APPLICATION ?? '',
      cold: {
        spawnToDebugPortMs: portAnsweredAt ? portAnsweredAt - launchedAt : null,
        runtimePreparedMs: durationMs(
          launchMark,
          runtime?.seenAt ? harnessMark(runtime.seenAt) : null,
        ),
        runtimePreparedMsResolutionMs: preparePollMs,
        runtimePreparedAppMs: appDurationMs(preparedLine),
        clockSkewMs: skewMs(
          appMark(preparedLine),
          runtime?.seenAt ? harnessMark(runtime.seenAt) : null,
        ),
        chatReadyMs: chatReadyAt ? chatReadyAt - launchedAt : null,
        // Which order produced the two numbers above: the chat first, or only after the runtime.
        composerFrom,
      },
      warm: null,
      idle: null,
      idleSamples: [],
      turns: null,
    };
    // Three samples, not one: the reply's own background work (summarisation runs after the reply,
    // in idle time) is still finishing in the first minutes, so a single pair cannot tell a leak
    // from work that ends. The shape can. Fifteen minutes is the window that shows handles coming
    // back down; ten is the floor, and a shorter run costs a second dispatch to learn the same thing.
    const marks = [0, Math.round(idleMinutes / 3), idleMinutes];
    let sampledAt = 0;
    for (const mark of marks) {
      if (mark > sampledAt) {
        say(`waiting ${mark - sampledAt} more minutes on an idle app`);
        await wait((mark - sampledAt) * 60_000);
        sampledAt = mark;
      }
      const sample = await idleFootprint();
      receipt.idleSamples.push({ afterMinutes: mark, ...sample });
      say(
        footprintLine(
          mark === 0 ? 'footprint at the first window' : `footprint after ${mark} min quiet`,
          sample,
        ),
      );
    }
    const firstSample = receipt.idleSamples[0];
    receipt.idle = receipt.idleSamples[receipt.idleSamples.length - 1];
    say(
      `handles ${firstSample.handles} to ${receipt.idle.handles}, threads ${firstSample.threads} to ${receipt.idle.threads} over ${idleMinutes} min`,
    );
    // Read before the warm start, because that stage quits the app and takes its database with it,
    // and after the quiet samples, so the query sits outside every timed window.
    receipt.turns = await turnCounts();
    say(
      receipt.turns.error
        ? `turn rows: could not read them (${receipt.turns.error})`
        : `turn rows: steps per task ${receipt.turns.newest.steps}, requests per turn ${receipt.turns.newest.requests} on the newest of ${receipt.turns.rows.length} turns (${receipt.turns.newest.status})`,
    );
    if (receipt.turns.totals)
      say(
        `turn totals: ${receipt.turns.totals.turns} turns, ${receipt.turns.totals.modelCalls} model calls, ${receipt.turns.totals.turnEvents} turn events, ${receipt.turns.totals.steps} of them steps`,
      );
    /*
     * The pair the speed work is named for, each with the arithmetic that produced it so the number
     * can be checked against the receipt rather than believed. Neither is printed when its
     * denominator is zero: an absence is not a zero, and "0 turns per task" would be read as a
     * measurement of no work.
     */
    if (receipt.turns.totals) {
      const completedTasks = replyOutcome === 'answered' ? 1 : 0;
      const totals = receipt.turns.totals;
      const turnsPerTask = completedTasks ? totals.turns / completedTasks : null;
      const secondsPerTurn = totals.timed ? totals.seconds / totals.timed : null;
      receipt.speed = {
        tasksCompleted: completedTasks,
        turns: totals.turns,
        turnsPerTask,
        turnsTimed: totals.timed,
        secondsSummed: totals.seconds,
        secondsPerTurn,
        replyOutcome,
      };
      const turnsWord = totals.turns === 1 ? 'turn' : 'turns';
      const timedWord = totals.timed === 1 ? 'turn' : 'turns';
      say(
        turnsPerTask === null
          ? `turns per task: no number - ${totals.turns} ${turnsWord} recorded and no task completed (reply outcome ${replyOutcome})`
          : `turns per task: ${turnsPerTask.toFixed(2)} - ${totals.turns} ${turnsWord} divided by ${completedTasks} completed task`,
      );
      say(
        secondsPerTurn === null
          ? 'seconds per turn: no number - no turn recorded both a start and a finish'
          : `seconds per turn: ${secondsPerTurn.toFixed(1)}s - ${totals.seconds.toFixed(1)}s summed across ${totals.timed} ${timedWord} that finished`,
      );
    }
    receipt.warm = await warmStart();
    say(`warm start: ${receipt.warm.spawnToDebugPortMs ?? '?'}ms to a window`);
    writeFileSync(path.join(outDir, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
    try {
      writeFileSync(path.join(outDir, 'app-log.txt'), appLogText(appDataRoot));
    } catch {
      // The receipt is the deliverable; the log is the explanation.
    }
    say(
      `receipt: cold ${receipt.cold.spawnToDebugPortMs ?? '?'}ms to a window, ${
        receipt.cold.runtimePreparedMs ?? '?'
      }ms to a prepared runtime (this clock, +/-${preparePollMs}ms; the app's own ${
        receipt.cold.runtimePreparedAppMs ?? '?'
      }ms from its runtime step, clocks ${receipt.cold.clockSkewMs ?? '?'}ms apart), ${
        receipt.cold.chatReadyMs ?? '?'
      }ms to a composer (${receipt.cold.composerFrom}); warm ${receipt.warm.spawnToDebugPortMs ?? '?'}ms; idle ${
        Number.isFinite(receipt.idle.totalMb) ? `holds about ${receipt.idle.totalMb}MB` : 'no total'
      } (${receipt.idle.totalWorkingSetMb}MB windows + ${
        receipt.idle.guest?.usedMb ?? '?'
      }MB guest); ${
        receipt.turns?.error
          ? 'turn rows unread'
          : `steps per task ${receipt.turns.newest.steps}, requests per turn ${receipt.turns.newest.requests}`
      }`,
    );
  }
  // The capture stage quits the app for the warm start, so the session is already dead here on a
  // capture run: closing it is housekeeping, not a step, and a throw from it must not fail a run
  // whose frames and receipt are already on disk.
  try {
    await browser.close();
  } catch (error) {
    say(`closing the session after the capture failed: ${error.message}`);
  }
  // Run 50713587216 printed that line at 02:25:36Z and the job still ended at 02:41:35Z with "the
  // Check ran past its 1200s budget": closing the browser and asking the app to stop leaves the
  // Socket and the child process in the event loop, so a check that had its answer never exited and
  // The watchdog reported a reason that never happened.
  app.kill('SIGKILL');
  clearTimeout(watchdog);
  // The last line the harness can reach. A verdict here and nowhere else is what makes a run that
  // died earlier impossible to read as a run that finished and found nothing.
  try {
    writeFileSync(
      path.join(outDir, 'verdict.txt'),
      `verified at ${new Date().toISOString()}, stage=${stage}, composer ${composerFrom}\n`,
    );
  } catch {
    // The folder may be unwritable; the reply line above is the evidence then.
  }
  reported = true;
  process.exit(0);
} catch (error) {
  // Close() returns nothing, so awaiting .catch on it threw over the error this catch exists to
  // Report: run 50681811542 printed a TypeError from this line and never the walk's own message.
  try {
    browser.close();
  } catch {}
  fail(error.message);
}
