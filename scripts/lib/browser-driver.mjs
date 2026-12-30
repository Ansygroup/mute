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
 */
export function drivablePage(targetInfos = [], urlPrefix = undefined) {
  return targetInfos.find(
    (target) =>
      target.type === 'page' &&
      !String(target.url).startsWith('devtools://') &&
      (!urlPrefix || String(target.url).startsWith(urlPrefix)),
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
 * What the model step's wait should do next, from the app's own statement about its model rather
 * than from a clock. `connected` is a model already there with only the footer behind it,
 * `coming` is the app saying one is on its way, `terminal` is the app saying it will not arrive
 * (its own `message` is the sentence to report), and `unknown` is the app not saying - the one
 * case where the walk has nothing to go on but its own two minutes.
 *
 * The phases are `LocalModelPhase` in src/shared/models.ts: `waiting`, `downloading` and
 * `starting` are a first run setting itself up; `cannot-run` and `failed` are a machine that has
 * been told why. A free-tier connection carries `loading`, `connected` or `reconnect`.
 */
export function modelWaitVerdict(readiness) {
  if (!readiness || !readiness.answered) return 'unknown';
  if (readiness.freeTier === 'connected') return 'connected';
  if (readiness.freeTier === 'reconnect') return 'terminal';
  if (readiness.phase === 'cannot-run' || readiness.phase === 'failed') return 'terminal';
  if (readiness.phase === 'waiting' || readiness.phase === 'downloading') return 'coming';
  if (readiness.phase === 'starting') return 'coming';
  if (readiness.freeTier === 'loading' || readiness.freeTier === 'listed') return 'coming';
  return 'unknown';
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
      const engine = targetInfos.find(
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
      if (!attachTo || !replaced) throw error;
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
        // that is reported.
        throw error;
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
  async function describePage() {
    return evaluate(`(() => {
      const root = document.querySelector('.ob');
      const text = (document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 160);
      return {
        url: location.href,
        hasRoot: Boolean(root),
        readyState: document.readyState,
        marker:
          document.querySelector('[contenteditable="true"]') ? 'composer' :
          document.querySelector('textarea') ? 'textarea' :
          document.querySelector('.composer-circle') ? 'composer-circle' :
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
      // The app's own working panel. Every top-level screen that is not the onboarding flow and not
      // chat draws it: "Opening Mute..." while the session loads, "Updating Mute...", and
      // "Getting ready..." while onboarding finishes. None of them has an onboarding root, so a
      // reader looking for a step name sees nothing at all. It marks itself with role="status"
      // while working and role="alert" when it has an error to act on, which is the difference
      // between waiting and pressing.
      const panel = document.querySelector('.setup-progress');
      const status = panel?.querySelector('.setup-progress-status');
      const title = panel?.getAttribute('aria-label') ?? '';
      const failed = status?.getAttribute('role') === 'alert';
      // What the panel says when it has stopped trying. The status element's role says there is an
      // error and its text says what it is; only the text is worth a red, because a marker built
      // from the title names the screen rather than the problem.
      const said = (status?.textContent ?? '').replace(/\\s+/g, ' ').trim().slice(0, 200);
      const working = Boolean(panel) && !failed;
      const preparing = /Preparing your workspace and browser|will prepare in the background|Starting Mute/i.test(text);
      return {
        preparing: Boolean(busy || working || preparing),
        failed,
        message: said,
        marker: busy
          ? 'setup shell busy'
          : working
            ? 'setup progress: ' + title
            : failed
              ? 'setup progress error: ' + title
              : preparing
                ? 'preparation copy'
                : '',
      };
    })()`).catch(() => ({ preparing: false, failed: false, message: '', marker: '' }));
  }

  // The app's own statement about the model it is bringing up, read from the payload the onboarding
  // screen itself renders (`localModel` in src/shared/models.ts, served by the app's own models
  // route). The footer says only "Continue without a model", which is equally true of a free tier
  // thirty seconds away and one that will never arrive; this says which, and in the app's words.
  async function modelReadiness() {
    return evaluate(`fetch('/api/models', { credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!body) return { answered: false };
        const connections = Array.isArray(body.connections) ? body.connections : [];
        const free = connections.find((item) => item && item.id === 'free-tier');
        return {
          answered: true,
          phase: body.localModel ? body.localModel.phase ?? null : null,
          message: body.localModel ? body.localModel.message ?? null : null,
          freeTier: free ? free.status ?? 'listed' : null,
          connections: connections.length,
        };
      })
      .catch((error) => ({ answered: false, error: String((error && error.message) || error) }))`);
  }

  // The control that moves the flow on, measured on the real app on 2026-12-10 by pressing through
  // Every step and recording what each press produced: the footer's primary control, then the
  // Footer's other control (`Continue without email`, `Not now`), then the step's own secondary
  // Button (the notifications step draws `Not now` in the step and no footer at all), then the
  // Step's own primary button (the welcome step draws `Get started`). Ghost buttons are never
  // Pressed: `Back` is a ghost on every step, and pressing it walks the journey backwards, which is
  // How the walk looped welcome -> email -> welcome. A step that offers none of the four is
  // Reported as stuck with its controls rather than pressed at random.
  async function pressOnward() {
    return evaluate(`(() => {
      const pick = (selector) => document.querySelector(selector);
      const primary = pick('.ob-footer-end .ob-next');
      const control =
        pick('.ob-footer-end .ob-next:not([disabled])') ??
        pick('.ob-footer-end button:not(.ob-next):not([disabled])') ??
        pick('.ob .ob-step button.button-secondary:not([disabled])') ??
        pick('.ob button.button-primary:not([disabled])') ??
        // Two screens outside the onboarding flow ask for a press and carry no onboarding root: the
        // session's "Try again" and the completion panel's "Try again" / "Set up a model". Without
        // these the walk sat on them until a budget expired and called a page with a button on it
        // lost.
        pick('.setup-progress-actions button:not([disabled])') ??
        pick('.initial-loading button:not([disabled])');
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
  async function walkSteps({ until, timeoutMs = 60_000, maxPresses = 20, settling, modelState }) {
    const startedAt = Date.now();
    let deadline = Date.now() + timeoutMs;
    const steps = [];
    const presses = [];
    // What the app said about its model while the walk waited on it, one entry per change, and the
    // moment it reported a model connected. A red keeps the first and a green keeps the second:
    // "the free tier did not connect" and "it connected at 94 s" are the same wait seen from the
    // two sides, and only one of them says whether the wait was measuring the right thing.
    const modelStates = [];
    let modelConnectedAfterMs = null;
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
    // empty for a moment, so this waits before calling it gone; a page that is gone answers empty
    // for ever, and waiting the whole timeout for that is what made a two second finding take seven
    // and a half minutes. Thirty seconds rather than five because the page that most often has no
    // onboarding root is not a lost one: it is the chat page the app draws when onboarding is
    // finished, and the composer was there moments later (run 52820368383 on 2026-12-30 gave up five
    // seconds into exactly that page). Thirty seconds is still a lost walk, not a slow one.
    const landingBudgetMs = 30_000;
    let unnamedSince = 0;
    // The runtime import is the slow part of a first run and it is expected to take minutes on a
    // cold runner. Eight is generous on purpose; the number to tune is this one, and a failure
    // that expires here says so by name.
    const preparationBudgetMs = 8 * 60_000;
    let preparationDeadline = 0;
    // How long the model step may offer only the skip before the walk takes it. Two minutes: the
    // free tier connects within the same window the runtime does, and a tier that has not appeared
    // in two minutes is a queue this check should not be measuring - eight turned a busy provider
    // into a 1040-second composer number.
    const modelWaitBudgetMs = 2 * 60_000;
    let modelDeadline = 0;
    let modelComingDeadline = 0;
    let lastReadiness = null;
    let readinessAt = 0;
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
        // The panel says it has stopped trying. Waiting is the wrong answer to that, and expiring a
        // budget without its sentence is what made the last reds unreadable: the panel had already
        // written down what went wrong and the walk reported only that it could not reach chat.
        // `failed` is checked before `preparing` because a panel that has failed is not busy, and a
        // copy match on the page must not turn an error back into a wait.
        if (preparation.failed) {
          const page = await describePage();
          note(`the setup panel reported an error; what is on the page: ${JSON.stringify(page)}`);
          return {
            reached: false,
            steps,
            presses,
            attempts,
            frames,
            page,
            conclusion: `the app's setup panel reported an error: ${preparation.message || preparation.marker || 'no message'}`,
          };
        }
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
        if (Date.now() - unnamedSince > landingBudgetMs) {
          const page = await describePage();
          note(`the onboarding root is gone; what is on the page: ${JSON.stringify(page)}`);
          return {
            reached: false,
            steps,
            presses,
            attempts,
            frames,
            page,
            conclusion: `no onboarding root and no composer for ${Math.round(landingBudgetMs / 1000)}s`,
          };
        }
      }
      note('asking whether the page is where we want it');
      if (await until(step))
        return {
          reached: true,
          steps,
          presses,
          attempts,
          frames,
          modelStates,
          modelConnectedAfterMs,
        };
      if (presses.length >= maxPresses) break;
      note('pressing onward');
      const attempt = await pressOnward();
      attempts.push({ step, ...attempt });
      if (!attempt.pressed && !attempt.waitForModel) {
        note(
          `no onward control on step ${JSON.stringify(step)}; what the footer drew: ${JSON.stringify(attempt.seen ?? attempt)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      if (attempt.waitForModel) {
        /*
         * The step offers only the skip, so nothing is connected yet. Wait for a model rather than
         * recording a choice the person cannot undo - but wait on the app's own statement about its
         * model, not on a clock.
         *
         * "Continue without a model" is equally true of a free tier thirty seconds away and of one
         * that will never arrive, and a flat two minutes reported both as "the free tier did not
         * connect". Run 52830657896 on 2026-12-30 is what that costs: the app's own startup record
         * said the runtime was prepared (teardown read it as settled in 0.1 s) while the free tier
         * still had not appeared, so the walk expired on a budget that measured a different fact
         * and said nothing about the model. Preparation and readiness are two facts and only one of
         * them is what this wait needs.
         *
         * `localModel.phase` in the models payload the onboarding screen itself renders is that
         * fact (`LocalModelPhase`, src/shared/models.ts). `waiting`, `downloading` and `starting`
         * are the app saying a model is on its way; `cannot-run` and `failed` are it saying one will
         * not arrive, and its own `message` is the sentence to report; a `free-tier` connection that
         * is `connected` means the model is here and only the footer has not caught up. While the
         * app says a model is coming the two-minute budget restarts, and `preparationBudgetMs` is
         * the outer bound, so a model that never arrives still fails - naming the phase it was stuck
         * in rather than the walk's clock.
         *
         * The payload is the screen's own data source, so it is read at most every five seconds: a
         * wait that hammered it would be a second load on the app it is measuring.
         */
        modelDeadline ||= Date.now() + modelWaitBudgetMs;
        let readiness = lastReadiness;
        if (!readiness || Date.now() - readinessAt >= 5_000) {
          readiness = await (modelState ?? modelReadiness)().catch((error) => ({
            answered: false,
            error: String((error && error.message) || error),
          }));
          lastReadiness = readiness;
          readinessAt = Date.now();
          if (readiness && readiness.answered) {
            const seen = `${readiness.phase ?? 'no local model'}/${readiness.freeTier ?? 'no free tier'}`;
            if (modelStates.at(-1)?.seen !== seen)
              modelStates.push({
                at: Math.round((Date.now() - startedAt) / 1000),
                seen,
                ...(readiness.message ? { message: readiness.message } : {}),
              });
          }
        }
        const verdict = modelWaitVerdict(readiness);
        if (verdict === 'connected') {
          modelConnectedAfterMs ??= Date.now() - startedAt;
          note(
            `the app reports a model connected after ${Math.round(modelConnectedAfterMs / 1000)}s; pressing on`,
          );
          modelDeadline = 0;
          // The same beat every other path takes before it reads the page again. Without it this is
          // the one branch that polls as fast as two DOM reads allow.
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        if (verdict === 'terminal')
          return {
            reached: false,
            steps,
            presses,
            attempts,
            frames,
            modelStates,
            note: 'the app reported a model state that waiting cannot change',
            conclusion: `the app says its model cannot answer: ${readiness.message ?? readiness.phase ?? readiness.freeTier ?? 'no reason given'}`,
          };
        if (verdict === 'coming') {
          modelComingDeadline ||= Date.now() + preparationBudgetMs;
          if (Date.now() > modelComingDeadline)
            return {
              reached: false,
              steps,
              presses,
              attempts,
              frames,
              modelStates,
              timedOutWaitingForModelMs: preparationBudgetMs,
              note: 'the app was still bringing a model up when the model wait ran out',
              conclusion: `the app was still bringing its model up (${readiness.phase ?? readiness.freeTier}) after ${Math.round(preparationBudgetMs / 60_000)} minutes of model wait${readiness.message ? `: ${readiness.message}` : ''}`,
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
            modelStates,
            timedOutWaitingForModelMs: modelWaitBudgetMs,
            note:
              readiness && readiness.answered
                ? `the app reported ${readiness.phase ?? 'no local model'} and the free tier ${readiness.freeTier ?? 'absent'}`
                : 'the app did not answer for its models, so the wait ran on its own clock',
            conclusion: `the free tier did not connect within ${Math.round(modelWaitBudgetMs / 60_000)} minutes`,
          };
        note(
          `the model step offers only the skip (${JSON.stringify(attempt.skip ?? {})}; the primary was ${JSON.stringify(attempt.seen?.primary ?? {})}), so the walk waits up to ${Math.round(modelWaitBudgetMs / 1000)}s for the free tier to connect${
            verdict === 'coming'
              ? ` (the app reports ${readiness.phase ?? readiness.freeTier}, so that budget restarts while it does)`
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
    return { reached: false, steps, presses, attempts, frames, modelStates };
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
  async function openComposer(timeoutMs = 15_000) {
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
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await editable();
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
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
        const pills = [...document.querySelectorAll('body *')]
          .filter((node) => node.children.length === 0 && /reconnect|offline|disconnected/i.test(node.textContent ?? ''))
          .map(text);
        return {
          circle: circle ? { text: text(circle), box: boxOf(circle) } : null,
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
    throw new Error('the composer circle opened no editor to type into');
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
