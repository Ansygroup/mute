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

  static async open(port, browserPath) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${browserPath}`);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('the browser socket refused')), {
        once: true,
      });
    });
    const cdp = new Cdp();
    cdp.#socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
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
        reject(new Error(`${method} timed out`));
      }, 30_000);
    });
  }

  close() {
    this.#socket.close();
  }
}

export async function openBrowser({ outDir, redact, carries, width = 1440, height = 900 }) {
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
  let chromeError = '';
  chrome.stderr.on('data', (chunk) => (chromeError += String(chunk)));
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port;
  let browserPath;
  for (let attempt = 0; attempt < 100; attempt++) {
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
  if (!port || !browserPath) {
    chrome.kill('SIGKILL');
    rmSync(profile, { recursive: true, force: true });
    throw new Error(`the browser never reported a debugging port: ${chromeError.slice(0, 400)}`);
  }

  const cdp = await Cdp.open(port, browserPath);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'evaluate failed');
    return result.result.value;
  }

  async function visibleText() {
    return evaluate('document.body ? document.body.innerText : ""');
  }

  return {
    async navigate(url) {
      await send('Page.navigate', { url });
      for (let attempt = 0; attempt < 150; attempt++) {
        if (await evaluate("document.readyState === 'complete'")) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`the page never finished loading: ${redact(url)}`);
    },
    evaluate,
    visibleText,
    async waitForText(needle, label) {
      for (let attempt = 0; attempt < 200; attempt++) {
        const text = await visibleText();
        if (text.includes(needle)) return text;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(
        `${label}: never saw "${needle}". Visible text: ${redact((await visibleText()).slice(0, 500))}`,
      );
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
      const text = await visibleText();
      if (carries(text))
        throw new Error(`${name}: the access key is on screen, refusing to capture`);
      const { data } = await send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'));
    },
    close() {
      cdp.close();
      chrome.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
