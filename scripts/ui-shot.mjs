/**
 * Drives the running app in headless Chrome and captures dictation in its states. Chrome runs with
 * a fake microphone and auto-accepted media permission, so the recording state is real UI state
 * with no hardware and no dialog.
 *
 * Every selector it needs goes through `mustFind`, because this script once read a class that had
 * been deleted with its component and screenshotted nothing for as long as that lasted.
 *
 * It picks its own debugging port and attaches over either loopback family: a fixed 9222 collides
 * with whatever else is running, and on some boxes Chrome binds the port on [::1] only, so probing
 * 127.0.0.1 alone waits on a browser that is running fine.
 *
 * Usage: node scripts/ui-shot.mjs --url http://127.0.0.1:4310/ --out /tmp/shots
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2)
  args.set(process.argv[index].replace(/^--/, ''), process.argv[index + 1]);

const url = args.get('url') ?? 'http://127.0.0.1:4310/';
const out = args.get('out') ?? 'shots';
/* 0 means the OS picks a free port, and that is the default: a fixed port can already be held by
 * another browser, and then the script attaches to a browser it did not open. */
const wantedPort = args.has('port') ? Number(args.get('port')) : 0;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function waitFor(check, label, timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = await check();
    if (value) return value;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

function chrome(extra) {
  const profile = `/tmp/chrome-${Math.random().toString(36).slice(2)}`;
  const child = spawn(
    process.env.CHROME_BIN ?? 'google-chrome',
    [
      '--headless=new',
      `--remote-debugging-port=${wantedPort}`,
      `--user-data-dir=${profile}`,
      '--no-sandbox',
      '--disable-gpu',
      '--no-first-run',
      '--disable-dev-shm-usage',
      '--window-size=1280,900',
      // A real recording needs something to hear: point this at a wav of speech.
      ...(process.env.CHROME_FAKE_AUDIO
        ? [`--use-file-for-fake-audio-capture=${process.env.CHROME_FAKE_AUDIO}`]
        : []),
      ...extra,
      'about:blank',
    ],
    // stderr is kept: when Chrome dies before it opens a port, its own words say why.
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  return { child, profile, said: () => stderr.trim() };
}

const LOOPBACK = ['127.0.0.1', '[::1]'];

/* A browser that died is not a browser that is slow: say so now instead of waiting two minutes. */
function died(handle) {
  if (handle.child.exitCode === null && handle.child.signalCode === null) return;
  throw new Error(
    `Chrome exited before the script could attach. It said: ${handle.said() || '(nothing)'}`,
  );
}

/* Chrome writes the port it chose into DevToolsActivePort in its own profile; that file is the
 * only reliable way to learn the port back when the OS picks it. */
async function chosenPort(handle) {
  if (wantedPort) return wantedPort;
  const file = join(handle.profile, 'DevToolsActivePort');
  return waitFor(async () => {
    died(handle);
    const text = await readFile(file, 'utf8').catch(() => '');
    const port = Number((text.split('\n')[0] ?? '').trim());
    return Number.isInteger(port) && port > 0 ? port : undefined;
  }, 'Chrome to write the port it chose');
}

async function target(handle) {
  const port = await chosenPort(handle);
  /* Both loopback families: a headless Chrome can bind the debugging port on [::1] only, and then
   * a probe of 127.0.0.1 alone waits on a browser that is running fine. */
  const found = await waitFor(async () => {
    died(handle);
    for (const host of LOOPBACK) {
      try {
        const response = await fetch(`http://${host}:${port}/json/list`);
        const pages = await response.json();
        const page = pages.find((candidate) => candidate.type === 'page');
        if (page?.webSocketDebuggerUrl) return { page, host, port };
      } catch {
        // Not open on this family yet, or not open at all yet.
      }
    }
    return undefined;
  }, 'the browser to open its debugging port');
  // The socket it reports names the host the browser prefers; dial the one that answered.
  const path = new URL(found.page.webSocketDebuggerUrl).pathname;
  return `ws://${found.host}:${found.port}${path}`;
}

function session(socket) {
  let next = 1;
  const waiting = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  });
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
}

async function open(extra) {
  const handle = chrome(extra);
  try {
    const ws = await target(handle);
    const socket = new WebSocket(ws);
    await new Promise((done, fail) => {
      socket.addEventListener('open', done, { once: true });
      socket.addEventListener('error', fail, { once: true });
    });
    const send = session(socket);
    await send('Page.enable');
    await send('Runtime.enable');
    return { browser: handle.child, socket, send };
  } catch (error) {
    handle.child.kill('SIGKILL');
    throw error;
  }
}

async function evaluate(send, expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

/*
 * A selector the script depends on. If it matches nothing the script stops rather than screenshots
 * an empty page: the push-to-talk class this script used to read went away with its component, and
 * for however long that lasted the shot was silently of nothing.
 */
async function mustFind(send, selector, what) {
  const count = await evaluate(
    send,
    `document.querySelectorAll(${JSON.stringify(selector)}).length`,
  );
  if (!count)
    throw new Error(
      `ui-shot needs ${what} (${selector}) and the page has none. The selector is stale, so any shot taken now would be a shot of nothing.`,
    );
  return count;
}

async function shot(send, path) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path, Buffer.from(data, 'base64'));
  console.log(`wrote ${path}`);
}

/** Onboarding stands between a fresh install and the composer; clear it if it is there. */
async function reachComposer(send) {
  const composer = () => evaluate(send, `Boolean(document.querySelector('.composer-tools'))`);
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    if (await composer()) return;
    const moved = await evaluate(
      send,
      `(() => {
        const field = document.querySelector('input[type="text"], input:not([type]), textarea');
        if (field && !field.value) {
          field.focus();
          field.value = 'Screenshot';
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const labels = ['Continue','Next','Skip','Get started','Start','Done','Finish','Later','Not now','Save'];
        const nodes = [...document.querySelectorAll('button,[role="button"],a')];
        const hit = nodes.find((node) => labels.includes((node.textContent ?? '').trim()));
        if (!hit) return false;
        hit.click();
        return true;
      })()`,
    );
    await sleep(moved ? 1200 : 1500);
  }
  throw new Error('The composer never appeared; the page is not past onboarding.');
}

const onboarding = (send) =>
  evaluate(send, `Boolean(document.querySelector('form, [data-onboarding], .onboarding'))`);

const shots = join(out);
await mkdir(shots, { recursive: true });

// The first state: a session recording, the dot and the seconds visible.
const first = await open(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']);
try {
  await first.send('Page.navigate', { url });
  await reachComposer(first.send);
  await shot(first.send, join(shots, '01-composer.png'));
  const baseline = (
    await evaluate(first.send, `document.querySelector('.composer')?.innerText ?? ''`)
  ).length;
  await mustFind(first.send, '[aria-label="Hold to dictate"]', 'the dictate button');
  const pressed = await evaluate(
    first.send,
    `(() => {
      const button = document.querySelector('[aria-label="Hold to dictate"]');
      if (!button) return false;
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return true;
    })()`,
  );
  if (!pressed) throw new Error('The dictate button is not on the page.');
  // The recording state is the button itself: it is the only thing that says a session is open.
  await sleep(1200);
  await mustFind(first.send, '.record-button.is-recording', 'the recording state');
  const indicator = await evaluate(
    first.send,
    `document.querySelector('.record-button.is-recording')?.getAttribute('aria-label') ?? ''`,
  );
  await shot(first.send, join(shots, '02-recording.png'));
  // A chunk is a four second window, and the words only land in the draft once it is heard.
  await sleep(Number(process.env.SHOT_WAIT_MS ?? 4000));
  const after = await evaluate(
    first.send,
    `document.querySelector('.record-button.is-recording') ? 'still recording' : 'stopped'`,
  );
  await shot(first.send, join(shots, '04-dictated.png'));
  await mustFind(first.send, '.composer', 'the composer');
  const draft = await evaluate(first.send, `document.querySelector('.composer')?.innerText ?? ''`);
  /* The error is optional - its absence is a session that worked - so it is read, not required. */
  const failed = await evaluate(
    first.send,
    `document.querySelector('.record-button.has-error')?.getAttribute('title') ?? ''`,
  );
  // What the words added to the draft: everything past what the composer already showed.
  const heard = draft.slice(baseline).trim();
  console.log(`recording indicator: ${JSON.stringify(indicator)}`);
  console.log(`still recording after 5s: ${JSON.stringify(after)}`);
  console.log(`draft text length: ${draft.length} (before ${baseline})`);
  console.log(`push to talk error: ${JSON.stringify(failed)}`);
  await writeFile(
    join(shots, 'recording.json'),
    JSON.stringify(
      { indicator, after, draftGrew: draft.length > baseline, heard, failed, draft },
      null,
      2,
    ),
  );
  // A build with no transcription provider opens a session and fails on the first chunk.
  if (!indicator)
    console.log('no recording indicator: live transcription has no provider behind it here.');
} finally {
  first.browser.kill('SIGKILL');
  await sleep(1500);
}

// The second state: no auto-accepted permission, so the microphone is refused.
const second = await open([]);
try {
  await second.send('Page.navigate', { url });
  await reachComposer(second.send);
  await mustFind(second.send, '[aria-label="Hold to dictate"]', 'the dictate button');
  await evaluate(
    second.send,
    `(() => {
      const button = document.querySelector('[aria-label="Hold to dictate"]');
      if (!button) return false;
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      return true;
    })()`,
  );
  await sleep(2500);
  await shot(second.send, join(shots, '03-permission-denied.png'));
  /* What the page says when the microphone is refused: the button carries the failure. */
  const told = await evaluate(
    second.send,
    `document.querySelector('.record-button.has-error')?.getAttribute('title') ?? ''`,
  );
  console.log(`permission message: ${told}`);
  await writeFile(join(shots, 'permission.json'), JSON.stringify({ told }, null, 2));
} finally {
  second.browser.kill('SIGKILL');
}

const files = await Promise.all(
  ['01-composer.png', '02-recording.png', '03-permission-denied.png', '04-dictated.png'].map(
    async (name) => {
      const info = await readFile(join(shots, name)).catch(() => undefined);
      return { name, bytes: info?.length ?? 0 };
    },
  ),
);
console.log(JSON.stringify({ files }, null, 2));
if (files.some((file) => file.bytes < 1000))
  throw new Error('A screenshot is missing or empty; the job fails so the pull request shows it.');
