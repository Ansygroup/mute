// A headless Chrome driven over the DevTools protocol, with no dependency of its own.
//
// Node's own WebSocket is enough for what these checks need: open a page, wait for text, click a
// Control by its label, read what is on screen, and take a screenshot. Nothing here knows about
// Mute; the checks that use it own what the screens are supposed to say.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const defaultChrome = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

/**
 * The elements that say the page is not connected, as the composer dump reports them.
 *
 * The first version filtered to leaf elements (`children.length === 0`) and matched
 * `/reconnect|offline|disconnected/i`. Both halves were too narrow. A notice with a dismiss button,
 * or a pill drawn with an icon beside its text, is not a leaf, so the state that was true in run 566
 * - `Reconnecting...` - could be on screen and invisible to the dump. And "Connection lost" or
 * "No connection" matched neither word.
 *
 * This reads each element's own text (its direct text nodes) instead of its subtree, so an element
 * with children is still matched when the words are its own, and the words are counted once, on the
 * element that carries them.
 */
export const PILL_MATCHER = String.raw`(() => {
  const own = (node) =>
    [...node.childNodes]
      .filter((child) => child.nodeType === 3)
      .map((child) => child.textContent ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  return [...document.querySelectorAll('body *')]
    .map((node) => ({ node, own: own(node) }))
    .filter(
      ({ own }) =>
        own.length > 0 &&
        /reconnect|offline|disconnect|connection (?:lost|dropped|failed)|no connection|not connected|can(?:no|')t reach/i.test(
          own,
        ),
    )
    .map(({ own }) => own.slice(0, 120));
})()`;
export function chromeBinary() {
  const found = process.env.CHROME_BIN ?? defaultChrome.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('no Chrome binary found; set CHROME_BIN');
  return found;
}

// The access value reaches text in three shapes: the raw value, its encoded form, and any URL
// That carries it. All three are removed before anything is written or uploaded.
export function redactor(key) {
  // A check that holds no key must not redact. `split('')` splits between every character, so an
  // Empty key turned every line of a Windows first run into fREDACTEDRREDACTED... and the run's own
  // Failure was replaced by it. No key means there is nothing to guard.
  if (!key) return { encoded: '', redact: (text) => String(text), carries: () => false };
  const encoded = encodeURIComponent(key);
  return {
    encoded,
    redact: (text) =>
      text
        .split(key)
        .join('REDACTED')
        .split(encoded)
        .join('REDACTED')
        .replace(/([#?&])access=[^&\s"']*/g, '$1access=REDACTED'),
    carries: (text) => text.includes(key) || text.includes(encoded),
  };
}

export function accessKeyFrom(logPath) {
  if (process.env.FIRST_RUN_ACCESS_KEY) return process.env.FIRST_RUN_ACCESS_KEY.trim();
  const log = readFileSync(logPath, 'utf8');
  const match = /#access=([^\s]+)/.exec(log);
  if (!match) throw new Error(`no #access= line in ${logPath}, so this run cannot open the app`);
  return match[1];
}

class Cdp {
  #socket;
  #pending = new Map();
  #next = 1;
  listeners = new Map();

  on(method, handler) {
    const handlers = this.listeners.get(method) ?? [];
    handlers.push(handler);
    this.listeners.set(method, handlers);
  }

  static async open(port, browserPath, connectDeadlineMs = 30_000) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${browserPath}`);
    // A socket that neither opens nor errors is the one wait in this driver that had no deadline:
    // Release-verify run 50693366874 sat in a step for 34 minutes past every other budget.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`the browser socket did not open in ${connectDeadlineMs}ms`)),
        connectDeadlineMs,
      );
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('the browser socket refused'));
        },
        { once: true },
      );
    });
    const cdp = new Cdp();
    cdp.#socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id === undefined && message.method) {
        for (const handler of cdp.listeners.get(message.method) ?? []) handler(message.params);
        return;
      }
      const waiter = cdp.#pending.get(message.id);
      if (!waiter) return;
      cdp.#pending.delete(message.id);
      if (message.error) waiter.reject(new Error(`${message.error.message} (${waiter.method})`));
      else waiter.resolve(message.result);
    });
    return cdp;
  }

  send(method, params = {}, sessionId) {
    const id = this.#next++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.#socket.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, method });
      setTimeout(() => {
        if (!this.#pending.has(id)) return;
        this.#pending.delete(id);
        // Which route, not just which method: a run that hangs on /memory and a run that hangs on
        // /settings are different bugs, and the log used to say only "Page.navigate timed out".
        // The fragment and query are dropped because the app's access key travels in the fragment.
        const route = typeof params?.url === 'string' ? params.url.replace(/[?#].*$/, '') : '';
        reject(new Error(`${method} timed out${route ? ` for ${route}` : ''}`));
      }, 30_000);
    });
  }

  close() {
    this.#socket.close();
  }
}

/**
 * Remove a browser profile after the browser was killed.
 *
 * Chrome writes into its profile on the way out, so the directory can be refilled between the kill
 * and the removal and rmSync throws ENOTEMPTY: run 48689699611, job 149662487505 failed that way.
 * Five attempts fifty milliseconds apart settle it, and the attempt count is reported when more than
 * one was needed, so a cleanup that keeps needing retries is visible instead of silent.
 */
export function removeProfile(
  profile,
  {
    attempts = 5,
    waitMs = 50,
    remove = (target) => rmSync(target, { recursive: true, force: true }),
  } = {},
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      remove(profile);
      if (attempt > 1)
        console.warn(`[browser] profile removed on attempt ${attempt} of ${attempts}`);
      return attempt;
    } catch (error) {
      if (attempt === attempts) {
        console.warn(
          `[browser] profile left behind after ${attempts} attempts: ${error?.code ?? error?.message}`,
        );
        return attempt;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
  return attempts;
}

/**
 * The websocket path a browser that is already running publishes on its debugging port. Attaching
 * Left it undefined, so the address read `ws://127.0.0.1:9222undefined` and the first-run check died
 * With "TypeError: Invalid URL" one line after the port answered, having killed the app it started.
 */
export async function attachedSocketPath(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`);
  if (!response.ok)
    throw new Error(`the debugging port ${port} answered ${response.status}, not its version`);
  const { webSocketDebuggerUrl } = await response.json();
  const socket = new URL(webSocketDebuggerUrl);
  return `${socket.pathname}${socket.search}`;
}

/**
 * The page a check should drive: a page, not a devtools target. The app's own page is the setup
 * Page at mute-setup://app/index.html, and it stays that page after the runtime is prepared (run
 * 50691301557 found it there 24 seconds after "Local runtime prepared."), so it is the page to
 * Drive. It does reload when the engine comes up, which is why a session can vanish under a check.
 *
 * `urlPrefix` picks a page by its address instead of by being first. A first run has two windows -
 * the setup document and the chat - and the chat is the one at the engine's own origin, so a check
 * that wants the chat before the setup window closes has to ask for it by address.
 *
 * The address is the engine's, read from the file the app writes (`desktop/main/engine-origin.mjs`),
 * and not a guess from a page's shape. It used to be a guess: any loopback address counted as the
 * engine. That was survivable only while the setup document had a scheme of its own, and it stops
 * being survivable the moment both windows are loopback - a check would then drive the setup
 * document and report the app broken.
 */
export function drivablePage(targetInfos = [], urlPrefix = undefined) {
  return targetInfos.find(
    (target) =>
      target.type === 'page' &&
      !String(target.url).startsWith('devtools://') &&
      (!urlPrefix || String(target.url).startsWith(urlPrefix)),
  );
}

/** Every page the browser reports, in the words a failure can quote back. */
export function pageAddresses(targetInfos = []) {
  return targetInfos.filter((target) => target.type === 'page').map((target) => String(target.url));
}

/**
 * Why a check cannot tell its target from the other window, in the terms a person can act on.
 *
 * A driver that cannot identify its target refuses to drive rather than driving the first page it
 * finds: the first page is the setup document on a first run, so a fallback is a check that reports
 * the app broken while looking at the wrong window. The sentence names what was looked for and every
 * address that was there, because "not found" alone costs the next person an hour.
 */
export function unidentifiedPage({ wanted, engineOrigin, seen }) {
  const addresses = seen.length ? seen.join(', ') : 'no pages at all';
  return new Error(
    `this check cannot tell the ${wanted} window from the other one: it looked for the engine's address ${engineOrigin ?? '(none: the app wrote no engine-origin file)'} and the pages open were ${addresses}`,
  );
}

/** The name a step's frame is written under: its order, then the step the page named. The page
 * names no step once it is the chat window, which is the only unnamed step a walk ends on, so that
 * one is written as `chat`. Names are for a person reading them in a chat window, not for a
 * directory listing, so the order is in the name itself. */
export function frameFileName(index, step) {
  const slug = String(step ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${String(index).padStart(2, '0')}-${slug || 'chat'}.png`;
}

/**
 * The most the composer wait may ever be, however long the app's own startup was.
 *
 * Eight minutes, the same outer bound the walk gives a runtime that is still importing
 * (`preparationBudgetMs`). A number that is named is a number a reader can argue with; a bare
 * `15_000` inside a loop was a guess nobody could see.
 */
export const composerCapMs = 8 * 60_000;

/**
 * How long the editor gets after the composer's control was clicked.
 *
 * The app writes down how long its own runtime took to prepare (`Local runtime prepared. ms=`), and
 * a page that has just finished reconnecting to a three-minute runtime does not draw its editor in
 * the fifteen seconds a fast start needs. So the budget is that measured time, floored at the old
 * fifteen seconds and capped at `composerCapMs`.
 *
 * Run 566 is the measurement: `Local runtime prepared. ms=166655` (14:45:25.140Z), the walk's last
 * check at 14:45:25.866Z, the editor on the page by 14:45:44.785Z, and a fixed fifteen seconds that
 * had already run out - reported as "the composer circle opened no editor to type into" while the
 * artifact's own `fresh-composer.json` said `"open": true, "controlDisabled": true`.
 */
export function composerBudget({ timeoutMs = 15_000, runtimeMs = 0, capMs = composerCapMs } = {}) {
  const measured = Number.isFinite(runtimeMs) && runtimeMs > 0 ? runtimeMs : 0;
  return Math.min(capMs, Math.max(timeoutMs, measured));
}

/**
 * The wait after the composer's control was clicked, as a loop with no page in it.
 *
 * `editable` answers with the selector of a visible editor, or an empty string. `settling` answers
 * whether the app's own startup record still says it is preparing, and is absent when the caller has
 * no record to read.
 *
 * Time is charged to two buckets, and that split is the point: the budget is spent only while the
 * app says it is not preparing, so a long import cannot eat the editor's time, and the preparing
 * time has its own cap, so an app that prepares for ever still ends the wait. The two endings are
 * different findings and only `timeout` is about the product: `preparing` is the app still starting.
 */
export async function composerWait({
  editable,
  settling,
  budget,
  capMs = composerCapMs,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  tickMs = 250,
}) {
  let spentMs = 0;
  let preparingMs = 0;
  let lastPass = now();
  for (;;) {
    const selector = await editable();
    if (selector) return { reached: true, selector, spentMs, preparingMs };
    const at = now();
    const slice = at - lastPass;
    lastPass = at;
    if (settling && (await settling().catch(() => false))) {
      preparingMs += slice;
      if (preparingMs >= capMs)
        return { reached: false, reason: 'preparing', spentMs, preparingMs };
    } else {
      spentMs += slice;
      if (spentMs >= budget) return { reached: false, reason: 'timeout', spentMs, preparingMs };
    }
    await sleep(tickMs);
  }
}

export async function openBrowser({
  outDir,
  redact,
  carries,
  width = 1440,
  height = 900,
  // A runner under load can take longer than ten seconds to open the port, and a browser that is
  // Still running is worth waiting for rather than reporting as absent: run 48692434281 job
  // 149671274582 failed twice at ten seconds with the browser alive and an empty stderr.
  launchDeadlineMs = 20_000,
  launchAttempts = 3,
  // A packaged app is already running and owns the page, so there is nothing to launch: attach to
  // The debugging port it opened and drive the page it shows. Chrome is never started or killed.
  attachTo = undefined,
  // Which page to drive when the app has more than one. A first run has the setup document and the
  // Chat open together, so a caller that wants the chat names its address rather than taking the
  // First page it finds.
  pageUrlPrefix = undefined,
  // Where the engine answers, read from the file the app writes. Without it the driver falls back to
  // "any loopback address", which cannot tell the two windows apart once the document is loopback.
  engineOrigin = undefined,
}) {
  // One launch attempt. It reports why it failed in the same sentence that the caller throws, with
  // The browser's own exit code or signal, because an empty stderr on its own says nothing: a
  // Browser killed before it opens a port writes no line anywhere. Measured need: run 48653612083
  // Job 149535894730 failed with `the browser never reported a debugging port:` and nothing after
  // The colon, so the job could not say whether Chrome exited, crashed or was killed.
  async function launch() {
    const profile = mkdtempSync(path.join(tmpdir(), 'mute-browser-'));
    const chrome = spawn(
      chromeBinary(),
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--remote-debugging-port=0',
        '--remote-allow-origins=*',
        `--user-data-dir=${profile}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stderr = '';
    chrome.stderr.on('data', (chunk) => (stderr += String(chunk)));
    let ended;
    chrome.on('exit', (code, signal) => (ended = { code, signal }));
    chrome.on('error', (error) => (ended = { error: error.message }));
    const portFile = path.join(profile, 'DevToolsActivePort');
    const started = Date.now();
    let port;
    let browserPath;
    while (Date.now() - started < launchDeadlineMs && !ended) {
      try {
        const [first, second] = readFileSync(portFile, 'utf8').split('\n');
        port = Number(first);
        browserPath = second?.trim();
        if (port && browserPath) break;
      } catch {
        // The file appears once the browser is listening.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const waited = Date.now() - started;
    if (port && browserPath) return { ok: true, chrome, profile, port, browserPath };
    chrome.kill('SIGKILL');
    removeProfile(profile);
    const why = ended
      ? ended.error
        ? `the browser could not start: ${ended.error}`
        : `the browser exited with code ${ended.code} and signal ${ended.signal}`
      : `the browser was still running after ${waited}ms without opening a port`;
    return { ok: false, why, stderr: stderr.trim().slice(0, 400) };
  }

  const failures = [];
  const attemptsStartedAt = Date.now();
  let launched = attachTo
    ? {
        ok: true,
        chrome: undefined,
        profile: undefined,
        port: attachTo,
        browserPath: await attachedSocketPath(attachTo),
      }
    : undefined;
  for (let attempt = 1; attempt <= launchAttempts && !launched; attempt++) {
    const result = await launch();
    if (result.ok) launched = result;
    else {
      failures.push(
        `attempt ${attempt}: ${result.why}${result.stderr ? `; stderr: ${result.stderr}` : '; stderr was empty'}`,
      );
      if (attempt < launchAttempts) await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
  if (!launched) {
    const totalMs = Date.now() - attemptsStartedAt;
    throw new Error(
      `the browser never reported a debugging port: ${launchAttempts} attempts, ${launchDeadlineMs}ms deadline each, ${totalMs}ms in total (${failures.join(' | ')})`,
    );
  }
  const { chrome, profile, port, browserPath } = launched;

  const cdp = await Cdp.open(port, browserPath);

  // The page can go away under the session: run 50688172756 lost it five seconds after the runtime
  // Was ready. Wait for a page to exist, and let evaluate re-attach once if the session vanishes.
  const appPage = async () => {
    const deadline = Date.now() + 20_000;
    let seen = [];
    while (Date.now() < deadline) {
      const { targetInfos = [] } = await cdp.send('Target.getTargets', {});
      seen = targetInfos.map((target) => `${target.type} ${target.url}`);
      /*
       * The engine's own window, not the setup window. The app opens at mute-setup://app and the
       * engine is served at http://127.0.0.1:<port>; the setup window closes once the engine takes
       * over, and a driver still attached to it loses its session and reads as "the composer never
       * appeared" (release-verify #58, 18:00:13Z: "the onboarding root is gone" eight seconds after
       * the runtime was ready). Prefer the engine page whenever one is open.
       */
      /*
       * The engine page is the one at the address the app wrote down, not any loopback address: the
       * setup document is served from loopback too now, so "starts with 127.0.0.1" names both windows
       * and picks whichever came first.
       */
      const engine = engineOrigin
        ? targetInfos.find(
            (target) =>
              target.type === 'page' && String(target.url).startsWith(String(engineOrigin)),
          )
        : targetInfos.find(
            (target) =>
              target.type === 'page' && /^https?:\/\/127\.0\.0\.1[:/]/.test(String(target.url)),
          );
      // A caller that names the page it wants by address gets that page; everything else keeps the
      // engine-first preference above, so the setup window is never the first page to win.
      const page = pageUrlPrefix
        ? drivablePage(targetInfos, pageUrlPrefix)
        : (engine ?? drivablePage(targetInfos));
      if (page) return page.targetId;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    /*
     * A caller that named a page gets a refusal, not the first page it finds: on a first run the
     * first page is the setup document, and a check that drives it reports the app broken.
     */
    if (pageUrlPrefix)
      throw unidentifiedPage({
        wanted: 'chat',
        engineOrigin: pageUrlPrefix,
        seen: pageAddresses(targetInfos),
      });
    throw new Error(`the app opened no page to drive: ${seen.join(', ') || 'no targets'}`);
  };
  let targetId;
  if (attachTo) {
    targetId = await appPage();
  } else {
    ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' }));
  }
  let sessionId;
  const attach = async (target) => {
    /* The session follows the attach, and so must the id: a re-attach after a page swap reassigns
     * `sessionId` alone, so a failure on the retry would be reported against the target the first
     * call went to rather than the one that just failed - wrong exactly when the window was
     * recreated, which is the case the message exists for. */
    targetId = target;
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId: target, flatten: true }));
  };
  const send = (method, params) => cdp.send(method, params, sessionId);
  const enable = async () => {
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Log.enable');
    // A crashed renderer answers nothing, raises no dialog and logs nothing, which is
    // indistinguishable from a stalled navigation until the crash is recorded. Inspector.enable is
    // what makes the crash event fire at all; a target that refuses it still gets the rest.
    await send('Inspector.enable').catch(() => {});
  };
  await attach(targetId);
  await enable();

  // What the page said and asked for, so a screen that never appears reports why instead of only
  // That it did not. Every line is redacted as it is kept, and the report guard in each check
  // Refuses to write a report that still carries the access value.
  // A JavaScript dialog blocks the renderer, and a blocked renderer answers nothing: Page.navigate
  // and Runtime.evaluate both wait forever. The first-run-chat run on 2026-12-24 hung for 30 s at
  // /memory, twice in a row on every branch, with no line saying a dialog was up. Answer it, and
  // keep what it said, so a dialog is a recorded fact instead of a silent timeout.
  const dialogs = [];
  cdp.on('Page.javascriptDialogOpening', (params) => {
    dialogs.push({
      type: params.type,
      message: redact(String(params.message ?? '')).slice(0, 200),
    });
    void send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });
  const spoken = [];
  const requests = new Map();
  const say = (line) => {
    if (spoken.length < 200) spoken.push(redact(String(line)).slice(0, 300));
  };
  // Errors kept apart from the chatter. The console tail is the last 25 lines of everything, so a
  // 404, an exception or the app's own ResizeObserver warning is pushed out by ordinary logging
  // before a failing run is read. These never are, and each keeps the url the event carried: a 404
  // with no url names nothing.
  // A renderer that dies takes every other signal with it, so its own events are kept apart too.
  // A frame detached with reason `swap` is the ordinary cross-process navigation and is recorded
  // rather than judged: the reason is what separates it from a frame that was removed under a run.
  const crashes = [];
  const crash = (line) => {
    if (crashes.length < 20) crashes.push(redact(String(line)).slice(0, 300));
  };
  cdp.on('Inspector.targetCrashed', (params) =>
    crash(`renderer crashed: ${params?.reason ?? 'no reason given'}`),
  );
  cdp.on('Page.frameDetached', (params) =>
    crash(
      `frame detached: ${params?.frameId ?? 'unknown frame'} (${params?.reason ?? 'no reason given'})`,
    ),
  );
  const problems = [];
  const problem = (line) => {
    if (problems.length < 40) problems.push(redact(String(line)).slice(0, 400));
  };
  const where = (details) => {
    const url = details?.url || details?.stackTrace?.callFrames?.[0]?.url;
    if (!url) return '';
    const line = details?.lineNumber ?? details?.stackTrace?.callFrames?.[0]?.lineNumber;
    const column = details?.columnNumber ?? details?.stackTrace?.callFrames?.[0]?.columnNumber;
    return ` (${url}${Number.isFinite(line) ? `:${line + 1}` : ''}${
      Number.isFinite(column) ? `:${column + 1}` : ''
    })`;
  };
  cdp.on('Runtime.consoleAPICalled', (params) => {
    const line = `${params.type}: ${(params.args ?? [])
      .map((arg) => arg.value ?? arg.description ?? arg.type)
      .join(' ')}${where(params)}`;
    say(line);
    if (['error', 'assert', 'warning'].includes(params.type)) problem(line);
  });
  cdp.on('Runtime.exceptionThrown', (params) => {
    const line = `exception: ${
      params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? ''
    }${where(params.exceptionDetails)}`;
    say(line);
    problem(line);
  });
  cdp.on('Log.entryAdded', (params) => {
    const entry = params.entry ?? {};
    const line = `${entry.level}: ${entry.text ?? ''}${entry.url ? ` (${entry.url})` : ''}`;
    say(line);
    if (entry.level === 'error' || entry.level === 'warning') problem(line);
  });
  cdp.on('Network.requestWillBeSent', (params) =>
    requests.set(params.requestId, {
      method: params.request.method,
      url: params.request.url,
      status: undefined,
      failure: undefined,
    }),
  );
  cdp.on('Network.responseReceived', (params) => {
    const entry = requests.get(params.requestId);
    if (entry) entry.status = params.response.status;
  });
  cdp.on('Network.loadingFailed', (params) => {
    const entry = requests.get(params.requestId);
    if (entry) entry.failure = params.errorText;
  });
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  // The Page.navigate answer, kept rather than thrown away. `frameId` means the navigation left,
  // `errorText` means the browser refused it before it did, and no answer at all means the command
  // was issued and never came back. A thrown timeout renders those three identical, which is why a
  // run that hung on /memory could not say whether the navigation ever started.
  let lastNavigation;
  /*
   * The pages that exist right now, asked of the browser rather than of the page: a page that has
   * stopped answering cannot answer this either, and that is exactly the case worth naming.
   */
  const pageAddressesNow = async () =>
    cdp
      .send('Target.getTargets', {})
      .then(({ targetInfos = [] }) =>
        targetInfos
          .filter((target) => target.type === 'page')
          .map((target) => `${target.targetId} ${target.url}`),
      )
      .catch(() => []);
  const withTargets = (error, attachedTo, seen) =>
    new Error(
      `${String(error?.message)}; it was sent to ${attachedTo ?? 'no attached target'}, and the pages the browser reports now are ${seen.length ? seen.join(', ') : 'none at all'}`,
    );
  async function evaluate(expression) {
    const run = () =>
      send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    let result;
    try {
      result = await run();
    } catch (error) {
      /*
       * A page swap takes the session with it, and it takes the execution context with it in a second
       * way that does not look like the first: a navigation or re-render between the call and the
       * evaluate leaves the expression running against a context the page has already replaced, and
       * the reply never arrives - so the call times out instead of erroring. Measured 2026-12-26 in
       * live-turn, where Runtime.evaluate timed out on turn 2 with route "/" and url null.
       *
       * Both shapes are the same fault, and both are answered the same way: wait for the page that is
       * there now, re-attach to it, and run the expression once more. Raising the timeout does not
       * help a stale context - it waits longer for a reply that cannot come - which is why this is a
       * re-attach rather than a longer deadline.
       */
      const said = String(error?.message);
      const replaced = /Session with given id not found/.test(said) || /timed out/.test(said);
      /*
       * A timeout names neither the page it was talking to nor the pages that exist, so a renderer
       * that stopped answering and a call sent to the wrong target read the same - and on 2027-01-02
       * that cost a run on the Windows first-run check, where the walk went silent for two minutes
       * while the app's own main thread sat idle. `Target.getTargets` is answered by the browser, not
       * by the page, so it still answers when the page does not, which is the whole point.
       */
      const targets = /timed out/.test(said) ? await pageAddressesNow() : null;
      if (!attachTo || !replaced) throw targets ? withTargets(error, targetId, targets) : error;
      /*
       * One re-attach, one retry, and no loop: the retry is not wrapped in this recovery, so a second
       * failure ends the call. The 250 ms is a guess rather than a measurement - a short pause so the
       * page that replaced the context has one to attach to - and the retry against a fresh context is
       * what does the work, not the pause.
       */
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        await attach(await appPage());
        await enable();
        result = await run();
      } catch {
        // The first error describes the fault; the retry's is a symptom of it, so it is the first one
        // that is reported - with the pages the browser had at the time it failed.
        throw targets ? withTargets(error, targetId, targets) : error;
      }
    }
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'evaluate failed');
    return result.result.value;
  }

  async function visibleText() {
    return evaluate('document.body ? document.body.innerText : ""');
  }

  // One frame into the evidence folder. The access-key refusal lives here so a capture is refused
  // wherever it is taken, including from inside the walk.
  async function captureFrame(name) {
    const text = await visibleText();
    if (carries(text)) throw new Error(`${name}: the access key is on screen, refusing to capture`);
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false,
    });
    writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'));
  }

  // Which onboarding step is on screen, from the step the page marks itself with rather than from
  // Its words. Empty once onboarding is over.
  async function onboardingStep() {
    return (await evaluate("document.querySelector('.ob')?.dataset.step ?? ''")) || '';
  }

  // An empty step name is not a slow screen, it is a page this reader cannot name: the onboarding
  // root is gone, which is what happens when the app replaces the setup window with the chat
  // window. The walk used to read that state 1633 times over seven and a half minutes and then
  // give up without saying what it was looking at (run 07:37 on 2026-12-24). This says what is
  // there, so an empty name becomes a fact about the page instead of a silence.
  /*
   * The app's own failure page, named rather than left as "nothing recognisable". The chat route
   * draws `.initial-loading` with a Notice and a Try again button when /api/state could not be read,
   * and a reader that calls that page unrecognisable is reporting the wrong thing about the one
   * screen that is saying exactly what went wrong. `hasRoot` below is the onboarding root, so
   * `false` on a chat page is normal and is not evidence that the page failed to mount.
   */
  async function describePage() {
    return evaluate(`(() => {
      const root = document.querySelector('.ob');
      const errorButton = document.querySelector('.initial-loading button');
      const text = (document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 160);
      return {
        url: location.href,
        hasRoot: Boolean(root),
        readyState: document.readyState,
        marker:
          document.querySelector('[contenteditable="true"]') ? 'composer' :
          document.querySelector('textarea') ? 'textarea' :
          document.querySelector('.composer-circle') ? 'composer-circle' :
          errorButton ? 'error' :
          root ? 'onboarding' : 'nothing recognisable',
        text,
      };
    })()`).catch((error) => ({ error: String(error?.message || error) }));
  }

  // The setup window's own working screen, the one it shows while the runtime imports. It has no
  // onboarding root, so a reader looking for a step name sees nothing at all and used to spend its
  // whole timeout there (run 07:37 on 2026-12-24: 1633 empty reads, then a give-up that named
  // nothing). It is recognised by what it carries, not by what it is missing: the setup shell marks
  // itself busy while it works, and the copy says it is preparing. A screen the walk has never
  // seen still reads as unnamed rather than as this.
  async function preparationScreen() {
    return evaluate(`(() => {
      const shell = document.querySelector('.ob-screen');
      const text = (document.body?.innerText ?? '').replace(/\\s+/g, ' ');
      const busy = shell?.getAttribute('aria-busy') === 'true';
      const preparing = /Preparing your workspace and browser|will prepare in the background|Starting Mute/i.test(text);
      /*
       * The web app's own waiting screen, and the one 31 December sat on. After the last onboarding
       * step the page posts its completion, and that call runs the local setup in the main process:
       * it is the runtime import again, so it can take a minute or more. While it runs the page draws
       * SetupProgress - a main element carrying .setup-progress whose status reads "Getting ready…" -
       * and that is neither the setup shell nor any of the copy above, so the walk called it
       * "nothing recognisable" after five seconds and reported that the onboarding root was gone. It
       * is a preparation screen and has to be read as one: the preparation budget bounds it, not the
       * unnamed budget. The status role and not the alert role, because the same component draws the
       * failure, and a failure is not a screen to wait on.
       */
      const ready = document.querySelector('.setup-progress-status[role="status"]');
      return {
        preparing: Boolean(busy || preparing || ready),
        marker: busy
          ? 'setup shell busy'
          : preparing
            ? 'preparation copy'
            : ready
              ? 'getting ready screen'
              : '',
      };
    })()`).catch(() => ({ preparing: false, marker: '' }));
  }

  // The control that moves the flow on, measured on the real app on 2026-12-10 by pressing through
  // Every step and recording what each press produced: the footer's primary control, then the
  // Footer's other control (`Continue without email`, `Not now`), then the step's own secondary
  // Button (the notifications step draws `Not now` in the step and no footer at all), then the
  // Step's own primary button (the welcome step draws `Get started`). Ghost buttons are never
  // Pressed: `Back` is a ghost on every step, and pressing it walks the journey backwards, which is
  // How the walk looped welcome -> email -> welcome. A step that offers none of the four is
  // Reported as stuck with its controls rather than pressed at random.
  /*
   * The app's own retry, before anything onboarding-shaped.
   *
   * Every selector in here was scoped to the onboarding root, and a chat page has no onboarding
   * root at all. So on the page that says "The chat update did not finish within 15 seconds." with
   * a Try again button beside it, this returned `pressed: false` without ever considering that
   * button, and the walk spent its whole unnamed budget reporting that no onward control existed.
   * The control existed; it was not an onboarding control. Pressed as a press and flagged, so the
   * caller can tell a page that recovered from a step that moved on.
   */
  async function pressOnward() {
    return evaluate(`(() => {
      const pick = (selector) => document.querySelector(selector);
      const failure = pick('.initial-loading');
      const retry = failure
        ? [...failure.querySelectorAll('button')].find((node) =>
            /try again/i.test((node.textContent || '').trim()),
          )
        : undefined;
      const primary = pick('.ob-footer-end .ob-next');
      const control =
        pick('.ob-footer-end .ob-next:not([disabled])') ??
        pick('.ob-footer-end button:not(.ob-next):not([disabled])') ??
        pick('.ob .ob-step button.button-secondary:not([disabled])') ??
        pick('.ob button.button-primary:not([disabled])');
      /*
       * What was on the screen, pressed or not. A red that says "reached brain and stopped" cannot
       * tell a step whose only control was disabled from a step whose control was never drawn, and
       * those are different defects: the first is the product refusing to move, the second is the
       * walk looking at the wrong element. Every attempt carries this, so the job log answers it
       * without a second run.
       */
      const shape = (node) =>
        node
          ? {
              label: (node.textContent || '').trim().slice(0, 80),
              disabled: node.disabled === true || node.getAttribute('aria-disabled') === 'true',
              tag: node.tagName.toLowerCase(),
            }
          : undefined;
      const seen = { primary: shape(primary) };
      if (retry && retry.disabled !== true) {
        retry.click();
        return JSON.stringify({
          pressed: true,
          retry: true,
          label: 'Try again',
          seen: { primary: shape(retry) },
        });
      }
      if (!control) return JSON.stringify({ pressed: false, seen });
      const label = (control.textContent || '').trim();
      // A keyless install draws "Continue without a model" as the primary control until the free
      // tier connects, and pressing it records a choice that cannot be taken back: release-verify
      // #77 pressed it at 21s, the runtime was ready at 150s, and the app still answered "Connect a
      // service and choose a model". So the walk waits for the connected label instead of taking
      // the skip; the wait is the free tier arriving, which is what a person would wait for too.
      if (/without a model/i.test(label))
        return JSON.stringify({ pressed: false, waitForModel: true, seen, skip: shape(control) });
      control.click();
      return JSON.stringify({ pressed: true, label, seen, control: shape(control) });
    })()`).then((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        return { pressed: false, seen: {}, unreadable: String(raw).slice(0, 200) };
      }
    });
  }

  // Walk onboarding until the page satisfies the condition, keeping the steps it passed through.
  // Every read and every press is written to the job log as it happens, because a walk that hangs
  // inside one CDP call otherwise reports nothing at all: run 51378616849 spent forty seconds on
  // the welcome step and the log could not say whether it had pressed anything or where it stuck.
  // `settling` answers from the app's own record whether it is still starting, and it outranks
  // everything the page says: the setup screen's copy changed twice in one day ("Preparing your
  // workspace and browser", then "Starting Mute..."), and a walk that reads the words is a walk
  // that stops when the words change. The copy is the fallback for the seconds before the record
  // exists at all.
  async function walkSteps({ until, timeoutMs = 60_000, maxPresses = 20, settling }) {
    let deadline = Date.now() + timeoutMs;
    const steps = [];
    const presses = [];
    /*
     * Every attempt, including the ones that pressed nothing. This is what makes a red readable:
     * `presses` only ever holds the presses that happened, so a walk that stopped because the only
     * control on the step was the model skip looks exactly like a walk that found nothing at all.
     */
    const attempts = [];
    // The frames this walk took, in the order it took them. A run that fails still keeps the
    // screens it passed through, which is the evidence a red is read from.
    const frames = [];
    const note = (message) => console.log(`[walk ${new Date().toISOString()}] ${message}`);
    // How long the page has been unable to name its step. A page that has not mounted yet answers
    // empty for a moment, so this waits a few seconds before calling it gone; a page that is gone
    // answers empty for ever, and waiting the whole timeout for that is what made a two second
    // finding take seven and a half minutes.
    let unnamedSince = 0;
    // How many times this walk has pressed the app's own retry. One is enough: the read behind it
    // has a 15 s timeout, so a page that is going to recover does it inside the wait below.
    let retryPresses = 0;
    // The runtime import is the slow part of a first run and it is expected to take minutes on a
    // cold runner. Eight is generous on purpose; the number to tune is this one, and a failure
    // that expires here says so by name.
    const preparationBudgetMs = 8 * 60_000;
    // How long a page may show no step, no preparation screen and no composer before the walk
    // calls it. Five seconds was the whole budget, so on 31 December a run whose app had moved off
    // onboarding onto a "Getting ready" screen - no root to name, no composer yet - was reported as
    // "could not reach chat" while the app was still preparing. A minute, and the failure names the
    // state and the wait rather than only the fact.
    const unnamedBudgetMs = 60_000;
    let preparationDeadline = 0;
    // How long the model step may offer only the skip before the walk takes it. Two minutes: the
    // free tier connects within the same window the runtime does, and a tier that has not appeared
    // in two minutes is a queue this check should not be measuring - eight turned a busy provider
    // into a 1040-second composer number.
    const modelWaitBudgetMs = 2 * 60_000;
    let modelDeadline = 0;
    // The free tier comes from the local runtime, so a runtime that is still importing is not a
    // model that failed to appear. While the startup record says it is preparing, the model budget
    // restarts; this is the outer bound, so a runtime that never settles still fails, and fails
    // saying that rather than saying the walk could not reach chat.
    let modelSettlingDeadline = 0;
    while (Date.now() < deadline) {
      note('reading the step');
      const step = await onboardingStep();
      if (steps.at(-1) !== step) {
        steps.push(step);
        note(`step ${JSON.stringify(step)}`);
        // The moment a step is first named is the moment it is most likely to be half drawn, so
        // the frame waits for the page to stop moving. A capture that fails must not fail the
        // walk: this is evidence, not a check.
        await new Promise((resolve) => setTimeout(resolve, 350));
        const frame = frameFileName(frames.length + 1, step);
        try {
          await captureFrame(frame);
          frames.push(frame);
          note(`captured ${frame}`);
        } catch (error) {
          note(`could not capture ${frame}: ${error.message}`);
        }
      }
      if (step) unnamedSince = 0;
      else {
        // The preparation screen is expected to sit there while the runtime imports, so it gets its
        // own budget and the walk's clock does not run during it: a slow import has to read as a
        // slow import, not as a walk that could not find chat.
        const preparation = await preparationScreen();
        const stillSettling = settling ? await settling().catch(() => false) : false;
        if (preparation.preparing || stillSettling) {
          preparationDeadline ||= Date.now() + preparationBudgetMs;
          if (Date.now() > preparationDeadline)
            return {
              reached: false,
              steps,
              presses,
              attempts,
              frames,
              page: await describePage(),
              preparationTimedOutMs: preparationBudgetMs,
            };
          // The app is working, so the unnamed budget is not the thing to measure: it is there to
          // catch a walk that is lost, not an app that is preparing. It starts counting again the
          // moment the record says the runtime is settled and the page still cannot name a step.
          unnamedSince = 0;
          note(
            `the app is preparing its computer (${stillSettling ? 'its own startup record says so' : preparation.marker}); waiting`,
          );
          const waited = 1_000;
          await new Promise((resolve) => setTimeout(resolve, waited));
          deadline += waited;
          continue;
        }
        unnamedSince ||= Date.now();
        const unnamedForMs = Date.now() - unnamedSince;
        if (unnamedForMs > unnamedBudgetMs) {
          const page = await describePage();
          note(
            `no step, no preparation screen and no composer for ${(unnamedForMs / 1000).toFixed(0)} s; what is on the page: ${JSON.stringify(page)}`,
          );
          return { reached: false, steps, presses, attempts, frames, page, unnamedForMs };
        }
        // The page is between two screens, not out of time, so this does not spend the walk's
        // clock while it waits, and the loop still asks `until` on every pass: on the open phase
        // the composer can appear on a page with no onboarding root at all, and a branch that
        // waited without asking would miss it for a minute.
        deadline += 250;
      }
      note('asking whether the page is where we want it');
      if (await until(step)) return { reached: true, steps, presses, attempts, frames };
      if (presses.length >= maxPresses) break;
      note('pressing onward');
      const attempt = await pressOnward();
      attempts.push({ step, ...attempt });
      if (attempt.retry) {
        presses.push({ step, label: attempt.label ?? 'Try again', retry: true });
        retryPresses++;
        note(`pressed the app's own retry (${retryPresses}) on a page that could not name a step`);
        /*
         * The read behind that button is `/api/state` under a 15 s timeout, so a page that is going
         * to recover does it inside that window. A page that does not is returned here, naming the
         * sentence it showed, rather than pressing on: run 564 spent its whole 60 s unnamed budget
         * reporting "no onward control" on a page that had a control, and a person reading that red
         * could not tell a stuck app from a walk looking in the wrong place. It was the second.
         */
        const clearing = Date.now() + 20_000;
        let cleared = false;
        while (Date.now() < clearing) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          if ((await describePage()).marker !== 'error') {
            cleared = true;
            break;
          }
        }
        if (cleared) continue;
        const page = await describePage();
        note(
          `the app could not load within 20 s of its own retry being pressed; the page says: ${JSON.stringify(page)}`,
        );
        return { reached: false, steps, presses, attempts, frames, page, retryPresses };
      }
      if (!attempt.pressed && !attempt.waitForModel) {
        note(
          `no onward control on step ${JSON.stringify(step)}; what the footer drew: ${JSON.stringify(attempt.seen ?? attempt)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      if (attempt.waitForModel) {
        /*
         * The step offers only the skip, so the free tier has not connected yet. Wait for it rather
         * than recording a choice the person cannot undo. The wait is bounded like the runtime's,
         * and it extends the walk's deadline the way the preparation wait does, so a slow free tier
         * is not reported as a walk that ran out of time.
         *
         * The free tier comes from the local runtime, so it cannot arrive while that runtime is
         * still importing. A flat budget measured the wrong thing there: on a cold Windows runner
         * the import is allowed eight minutes (`preparationBudgetMs`) but this wait allowed two, so
         * the walk gave up on the model two minutes into an import it would have waited eight for
         * and reported "could not reach chat" (run 52807842039 on 2026-12-30 sat here from 18:26
         * onward, reading "the model step offers only the skip" every two seconds). While the app's
         * own startup record says it is preparing, the model budget restarts. The preparation budget
         * is the outer bound, so a runtime that never settles still fails, and names that instead.
         */
        modelDeadline ||= Date.now() + modelWaitBudgetMs;
        const stillSettling = settling ? await settling().catch(() => false) : false;
        if (stillSettling) {
          modelSettlingDeadline ||= Date.now() + preparationBudgetMs;
          if (Date.now() > modelSettlingDeadline)
            return {
              reached: false,
              steps,
              presses,
              frames,
              timedOutWaitingForModelMs: preparationBudgetMs,
              note: 'the runtime was still preparing when the model wait ran out',
            };
          modelDeadline = Date.now() + modelWaitBudgetMs;
        }
        if (Date.now() > modelDeadline)
          return {
            reached: false,
            steps,
            presses,
            attempts,
            frames,
            timedOutWaitingForModelMs: modelWaitBudgetMs,
            note: 'the free tier did not appear in time, so the walk fell back to the old order',
          };
        note(
          `the model step offers only the skip (${JSON.stringify(attempt.skip ?? {})}; the primary was ${JSON.stringify(attempt.seen?.primary ?? {})}), so the walk waits up to ${Math.round(modelWaitBudgetMs / 1000)}s for the free tier to connect${
            stillSettling
              ? ' (the runtime is still preparing, so that budget restarts while it does)'
              : ''
          }`,
        );
        const waited = 2_000;
        await new Promise((resolve) => setTimeout(resolve, waited));
        deadline += waited;
        continue;
      }
      presses.push({ step, label: attempt.label });
      note(`pressed ${JSON.stringify(attempt.label)} on step ${JSON.stringify(step)}`);
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    note(`gave up after ${presses.length} presses on steps ${JSON.stringify(steps)}`);
    return { reached: false, steps, presses, attempts, frames };
  }

  // The composer, measured on the real app on 2026-12-10: the chat page draws a contenteditable
  // Element and no textarea, so a check that waits for a textarea waits forever on a page that is
  // Ready. Both shapes are accepted, the contenteditable first.
  async function composer() {
    return evaluate(`(() => {
      if (document.querySelector('[contenteditable="true"]')) return '[contenteditable="true"]';
      if (document.querySelector('textarea')) return 'textarea';
      // The composer's resting state is one circle, and the bar is the expanded state: a page whose
      // Composer is resting has reached the thread just as surely as one showing the text bar.
      if (document.querySelector('.composer-circle')) return '.composer-circle';
      return '';
    })()`);
  }

  // A thread draws a resting circle until someone asks to talk, and only then mounts the editor
  // (`src/web/pages/chat.tsx:2995`: `composerOpen` false renders `.composer-circle`). Typing into
  // That circle types into a button, which takes no text at all, so a check that stopped at
  // `composer()` said "message sent" while nothing had been sent (measured 2026-12-21).
  async function openComposer(timeoutMs = 15_000, options = {}) {
    const { settling, runtimeMs = 0, capMs = composerCapMs } = options;
    /*
     * Presence is not readiness: the editor stays mounted at zero size behind the resting circle, so
     * after a reply the page still holds a `[contenteditable="true"]` that cannot be typed into.
     * This asked only whether one existed, took that for an open composer, and typed into a
     * collapsed node - measured 2026-12-24, `1 matches, 0 visible, connected true` on a page that was
     * visible and focused with a 1440x900 viewport. The box is the same test the visibility filter
     * below already makes; it belongs here too, so a collapsed editor falls through to the circle.
     */
    const editable = () =>
      evaluate(`(() => {
        const boxed = (node) => {
          const box = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return node.isConnected && box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const editors = [...document.querySelectorAll('[contenteditable="true"]')];
        if (editors.some(boxed)) return '[contenteditable="true"]';
        const areas = [...document.querySelectorAll('textarea')];
        if (areas.some(boxed)) return 'textarea';
        return '';
      })()`);
    const present = await editable();
    if (present) return present;
    /*
     * A circle that is in the DOM but has no box is a composer on a route that is not on screen: the
     * chat stays mounted behind /settings, /tasks and /memory, so `.composer-circle` exists at zero
     * size on every one of them. Clicking it opens nothing and the failure reads as a broken composer
     * on the page being tested, which cost a morning on 2026-12-24. Refusing here, with the box and
     * the route in the message, is the difference between "no composer on this page" and "a hidden
     * composer on another route".
     */
    const readCircle = () =>
      evaluate(`(() => {
      const node = document.querySelector('.composer-circle');
      if (!node) return null;
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return {
        width: Math.round(box.width),
        height: Math.round(box.height),
        connected: node.isConnected,
        hidden: style.visibility === 'hidden' || style.display === 'none',
        route: (location.hash || location.pathname || '').slice(0, 80),
      };
    })()`);
    /*
     * The circle is not in the DOM the instant the chat route paints. Measured on 2026-12-27 in the
     * docker first run: the walk pressed "Get started" on the card, reached the chat, captured the
     * screen, and this lookup threw while the page had not drawn the circle yet. The same step passed
     * on four consecutive commits and failed on one whose only change was a test file the job does
     * not run, which is what a paint race looks like from the outside. Waiting here keeps the check
     * as it was - a composer still has to appear, and this still fails when none does - and stops the
     * race from deciding the verdict.
     */
    const circleDeadline = Date.now() + timeoutMs;
    let circle = await readCircle();
    while (!circle && Date.now() < circleDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      circle = await readCircle();
    }
    if (!circle) throw new Error('no composer on screen');
    if (!circle.connected || circle.hidden || circle.width === 0 || circle.height === 0)
      throw new Error(
        `the composer circle is on ${circle.route} at ${circle.width}x${circle.height}, so there is no composer to open on this page: a route that is not on screen still holds one at zero size`,
      );
    await evaluate(`(() => {
      const circle = document.querySelector('.composer-circle');
      if (!circle) return false;
      circle.click();
      return true;
    })()`);
    const budget = composerBudget({ timeoutMs, runtimeMs, capMs });
    const waited = await composerWait({ editable, settling, budget, capMs });
    if (waited.reached) return waited.selector;
    /*
     * This failure has two very different causes and the message cannot tell them apart: the composer
     * is not open, or the page is in a state where a composer cannot open. Measured 2026-12-24: this
     * throw fired 65.5s after a reply was painted, with the composer plainly open in the screenshot,
     * the circle reading "Working. Hold the circle to stop it." and the pill reading "Reconnecting...".
     * Dump what separates them before throwing, so the next run answers it instead of repeating it.
     */
    let state;
    try {
      state = await evaluate(`(() => {
        const boxOf = (node) => {
          const box = node.getBoundingClientRect();
          return [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)];
        };
        const text = (node) => (node?.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 120);
        const editors = [...document.querySelectorAll('[contenteditable="true"]')];
        const areas = [...document.querySelectorAll('textarea')];
        const circle = document.querySelector('.composer-circle');
        const pills = ${PILL_MATCHER};
        return {
          circle: circle ? { text: text(circle), box: boxOf(circle), disabled: Boolean(circle.disabled), ariaDisabled: circle.getAttribute('aria-disabled'), ariaLabel: circle.getAttribute('aria-label') } : null,
          editors: editors.map((node) => ({ box: boxOf(node), ariaDisabled: node.getAttribute('aria-disabled'), editable: node.isContentEditable })),
          areas: areas.map((node) => ({ box: boxOf(node), disabled: node.disabled, readOnly: node.readOnly })),
          pills,
          working: /working|stop it/i.test(document.body.innerText ?? ''),
          active: document.activeElement ? document.activeElement.tagName + '.' + String(document.activeElement.className ?? '') : null,
        };
      })()`);
    } catch (error) {
      state = { error: String(error && error.message ? error.message : error) };
    }
    console.log(JSON.stringify({ step: 'composer-unopened', ...state }));
    /*
     * Which of the three this was, said in the sentence.
     *
     * Run 566's artifact carries `fresh-composer.json` with `"open": true` and
     * `"controlDisabled": true` - the composer was open and the record button was there and
     * disabled - while the outcome line said "the composer circle opened no editor to type into",
     * a sentence that describes both of those as missing. A control that is present and disabled
     * while the app starts is the app behaving; a page that drew no control at all is a page that
     * did not draw. Those are different findings and only the second is about the product.
     */
    const appPreparing = settling ? await settling().catch(() => null) : null;
    const control = state?.circle ?? null;
    const record =
      appPreparing === null
        ? ''
        : `, with the app's own startup record saying its runtime is ${appPreparing ? 'still preparing' : 'ready'}`;
    const pills = Array.isArray(state?.pills) ? state.pills.filter(Boolean) : [];
    const reconnecting = pills.length
      ? ` and the page showing ${JSON.stringify(pills.join(' '))}`
      : '';
    const editor = Array.isArray(state?.editors)
      ? state.editors[0]
      : Array.isArray(state?.areas)
        ? state.areas[0]
        : null;
    /*
     * Every message below ends with a full stop, because the caller appends the cause clause to this
     * sentence. Run 566 printed `the composer circle opened no editor to type into the app's main
     * thread was idle for 35.6s ...` with no stop between them, so the cause read as part of the
     * finding. 0048 fixed that seam for a classified sentence and left this path alone.
     */
    if (waited.reason === 'preparing')
      throw new Error(
        `The app was still preparing its computer after ${Math.round(waited.preparingMs / 1000)} s, which is this wait's own cap (${Math.round(capMs / 1000)} s), so the composer was never asked for: the app was still starting, which is not a composer that failed to open.`,
      );
    if (control && (control.disabled || control.ariaDisabled === 'true'))
      throw new Error(
        `The composer control is present and disabled (${JSON.stringify(control.ariaLabel ?? control.text ?? '')}${record}), so it was waiting rather than missing: a disabled control on a page that drew is not the composer failing to open.`,
      );
    /*
     * The editor was on the page when this looked, and it was not there while the wait ran.
     *
     * Run 566's dump is `"circle": null, "editors": [{"box":[50,643,134,44],"editable":true}],
     * "pills": ["Reconnecting…"]`, and the sentence it produced was "the composer circle opened no
     * editor to type into" - a sentence that contradicts the payload printed above it. What that
     * payload says is that the composer opened and the app was reconnecting to a runtime that had
     * just come up, so the editor arrived after the wait and not before it. That is a different
     * finding from a page that never drew one, and the sentence has to be the payload's.
     */
    if (editor)
      throw new Error(
        `The composer opened after this wait ran out: an editor is on the page now at box ${JSON.stringify(editor.box)}${reconnecting}${record}, so the page was still arriving rather than missing its composer.`,
      );
    if (!control)
      throw new Error(
        `No composer control and no editor on the page after ${Math.round(budget / 1000)} s${reconnecting}${record}, so the page drew neither.`,
      );
    throw new Error(
      `The composer circle opened no editor to type into${record}: the control is on the page and enabled, and no editor was drawn behind it.`,
    );
  }

  // Typing goes in through the browser's own text input after focusing the composer, so the page
  // Sees the same input events a person produces. Setting `innerText` from a script leaves a React
  // Editor with an empty model behind a full-looking box, and the text is read back afterwards so
  // A send that never had any text in it cannot be reported as sent.
  async function typeMessage(text) {
    const selector = await openComposer();
    const attempt = async () =>
      evaluate(`(() => {
        const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})];
        const visible = nodes.filter((candidate) => {
          const box = candidate.getBoundingClientRect();
          const style = getComputedStyle(candidate);
          return candidate.isConnected && box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        });
        const node = visible[0] ?? nodes[0];
        if (!node) return { focused: false, count: nodes.length, visible: visible.length, connected: false };
        node.focus();
        return { focused: document.activeElement === node, count: nodes.length, visible: visible.length, connected: node.isConnected };
      })()`);
    let state = await attempt();
    const deadline = Date.now() + 5000;
    while (!state.focused && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      state = await attempt();
    }
    if (!state.focused) {
      /*
       * "Would not take focus" has three causes and the counts above cannot tell them apart: the page
       * lost the foreground, the rig's viewport is zero, or the page is fine and the editor really
       * will not focus. The five values below separate them in one shot, and they cost nothing on a
       * run that passes because this only runs on the failure path.
       */
      const environment = await evaluate(`(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        const box = node?.getBoundingClientRect();
        return {
          visibilityState: document.visibilityState,
          hidden: document.hidden,
          viewport: [window.innerWidth, window.innerHeight],
          hasFocus: document.hasFocus(),
          composerBox: box ? [box.x, box.y, box.width, box.height] : null,
        };
      })()`).catch((error) => ({ error: String(error?.message || error) }));
      throw new Error(
        `the composer would not take focus (${selector}: ${state.count} matches, ${state.visible} visible, connected ${state.connected}; ${JSON.stringify(environment)})`,
      );
    }
    await send('Input.insertText', { text });
    const held = await evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return '';
      return String(node.innerText ?? node.value ?? '').trim();
    })()`);
    if (!held.includes(text.trim().slice(0, 24)))
      throw new Error(
        `the composer did not take the text (${selector} holds "${held.slice(0, 80)}")`,
      );
    return selector;
  }

  // Enter is what the composer listens for; the key events are the browser's own, not a scripted
  // Click on a button whose label can change.
  async function submitMessage() {
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      key: 'Enter',
      code: 'Enter',
      text: '\r',
      unmodifiedText: '\r',
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      key: 'Enter',
      code: 'Enter',
    });
    return 'enter';
  }

  // What the page can say about itself when a screen does not appear: what the browser printed,
  // Which requests came back and with what status, and the markup that is actually on screen.
  async function diagnostics() {
    const ask = (expression) => evaluate(expression).catch(() => undefined);
    return {
      readyState: await ask('document.readyState'),
      rootChildren: await ask("document.getElementById('root')?.children.length ?? -1"),
      step: await ask("document.querySelector('.ob')?.dataset.step ?? ''"),
      html: redact(String((await ask('document.body?.innerHTML ?? ""')) ?? '')).slice(0, 1200),
      console: spoken.slice(-25),
      problems: problems.slice(-20),
      crashes: crashes.slice(-10),
      dialogs: dialogs.slice(-10),
      network: [...requests.values()].slice(-25).map((entry) => ({
        method: entry.method,
        url: redact(entry.url).slice(0, 200),
        status: entry.status,
        failure: entry.failure,
      })),
    };
  }

  return {
    // What the browser said on its own, without asking the page. A page that is not answering
    // cannot be asked: every evaluate() in diagnostics() would wait its own 30 s first.
    met: () => ({
      navigation: lastNavigation,
      crashes: crashes.slice(-10),
      dialogs: dialogs.slice(-10),
      problems: problems.slice(-20),
      console: spoken.slice(-25),
    }),
    async navigate(url) {
      const target = new URL(url);
      const startedAt = await evaluate('location.pathname').catch(() => '');
      // A lost answer is not a failed navigation. The app swaps the frame under a run, and the
      // session that asked dies with it: Page.navigate then answers nothing while the page it asked
      // for is up and healthy. The first-run-chat run on 2026-12-24 hung on exactly that: the
      // renderer answered five seconds before, no crash, no dialog, and the answer never came.
      // So the command is issued, its answer kept if it arrives, and the page itself decides.
      lastNavigation = { url: redact(url), answered: false };
      await send('Page.navigate', { url })
        .then((answer) => {
          lastNavigation = {
            url: redact(url),
            answered: true,
            frameId: answer?.frameId,
            loaderId: answer?.loaderId,
            errorText: answer?.errorText || '',
          };
        })
        .catch((error) => {
          lastNavigation = { ...lastNavigation, error: String(error?.message ?? error) };
        });
      for (let attempt = 0; attempt < 150; attempt++) {
        const landed = await evaluate(
          '({ readyState: document.readyState, path: location.pathname })',
        ).catch(() => undefined);
        // A path that changed is the navigation, including the app's own redirect from /memory to
        // /settings/memory. A path that stayed the same after the wait is a navigation that did not
        // happen, and saying so is the point.
        if (
          landed?.readyState === 'complete' &&
          (landed.path === target.pathname || landed.path !== startedAt)
        )
          return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(
        `the page never finished loading: ${redact(url)} (navigation ${JSON.stringify(lastNavigation)})`,
      );
    },
    evaluate,
    /* Take the app's own page again: the setup window closes when the engine takes over. */
    async reattach() {
      await attach(await appPage());
      await enable();
    },
    // The account is one PATCH away, which is the same write the free-endpoint button makes. A run
    // That reaches a screen without that button can still exercise the free tier instead of
    // Measuring a screen with no provider, and it records which road it took.
    async patchAccount(change) {
      return Boolean(
        await evaluate(`(async () => {
          const res = await fetch('/api/account', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: ${JSON.stringify(JSON.stringify(change))},
          });
          return res.ok;
        })()`),
      );
    },
    async reload() {
      await send('Page.reload', { ignoreCache: true });
      await new Promise((resolve) => setTimeout(resolve, 2000));
    },
    visibleText,
    onboardingStep,
    pressOnward,
    walkSteps,
    composer,
    openComposer,
    typeMessage,
    submitMessage,
    diagnostics,
    async waitForText(needle, label) {
      for (let attempt = 0; attempt < 200; attempt++) {
        const text = await visibleText();
        if (text.includes(needle)) return text;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // The first 500 characters of a settings page are its sidebar and General, so a check that
      // Waited for something in another section printed everything except the section it was
      // Waiting on (run 50900223734). Asking for the models root printed nothing at all, because
      // That root exists only once the store has data (run 50917654735), and asking for the root,
      // The section and the settings body still printed nothing while the page showed the settings
      // Sidebar (run 50921328473). This dump names the regions that are there and the end of the
      // Page, so a failure says what the page is instead of what it is not.
      const shape = await evaluate(`(() => {
        const classes = [...document.querySelectorAll('[class*="settings"]')]
          .map((node) => String(node.className))
          .slice(0, 24);
        const section = document.querySelector('section[aria-labelledby$="-models"]');
        const models = section ? section.innerText.replace(/\\s+/g, ' ').slice(0, 500) : '';
        const text = document.body ? document.body.innerText.replace(/\\s+/g, ' ') : '';
        return { classes, models, tail: text.slice(Math.max(0, text.length - 700)) };
      })()`).catch((error) => ({ classes: [], models: '', tail: `dump failed: ${error.message}` }));
      throw new Error(
        `${label}: never saw "${needle}". Visible text: ${redact((await visibleText()).slice(0, 500))} Models: ${redact(shape.models)} Regions: ${redact(shape.classes.join(' | '))} Tail: ${redact(shape.tail)}`,
      );
    },
    async clickSelector(selector) {
      const clicked = await evaluate(`(() => {
        const hit = document.querySelector(${JSON.stringify(selector)});
        if (!hit) return false;
        hit.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`no control matching ${selector} on screen`);
    },
    async clickText(label) {
      const clicked = await evaluate(`(() => {
        const wanted = ${JSON.stringify(label)};
        const nodes = [...document.querySelectorAll('button, a, [role="button"], [role="tab"], li')];
        const hit = nodes.find((node) => (node.innerText || '').trim() === wanted)
          ?? nodes.find((node) => (node.innerText || '').includes(wanted));
        if (!hit) return false;
        hit.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`no control labelled "${label}" on screen`);
    },
    async fill(selector, value) {
      const filled = await evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(selector)});
        if (!field) return false;
        const setter = Object.getOwnPropertyDescriptor(
          field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          'value',
        ).set;
        setter.call(field, ${JSON.stringify(value)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!filled) throw new Error(`no field matching ${selector} on screen`);
    },
    async shot(name) {
      await captureFrame(name);
    },
    close() {
      cdp.close();
      if (!attachTo) {
        chrome.kill('SIGKILL');
        removeProfile(profile);
      }
    },
  };
}
